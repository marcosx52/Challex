import { postStarsTransaction } from './stars-ledger.mjs';
import { DUEL_PHASE, communityDecision, duelPhase, duelWindows } from './duel-phases.mjs';

/** A duel the votes could not separate. Both stakes go back: nobody wins by luck. */
export const TIE_BASIS = 'tie';

/** Stars granted by a duel. Earned, never staked: losing costs nothing. */
export const DUEL_REWARD_STARS = Object.freeze({ win: 30, loss: 10, tie: 20 });

/**
 * Who earns what from a finished duel. Pure, so the rule is easy to read and test.
 * Nobody played (no evidence) earns nothing, and neither does a rival who never
 * uploaded; showing up always earns something.
 */
export function duelRewards({ basis, winnerUserId, participantIds }) {
  if (basis === 'no_evidence') return [];
  // The rival who never uploaded did not play, so only the winner earns.
  if (basis === 'opponent_absent') return [{ userId: winnerUserId, stars: DUEL_REWARD_STARS.win }];
  if (winnerUserId) {
    return participantIds.map((userId) => ({
      userId,
      stars: userId === winnerUserId ? DUEL_REWARD_STARS.win : DUEL_REWARD_STARS.loss,
    }));
  }
  if (basis === TIE_BASIS) return participantIds.map((userId) => ({ userId, stars: DUEL_REWARD_STARS.tie }));
  return [];
}

/**
 * How a duel is decided.
 *
 * Judging is optional, and that is a product decision, not a shortcut: a duel
 * has to close even when nobody votes, because on a small app nobody ever will.
 * So the outcome is decided in this order:
 *
 *   1. Nobody showed up with evidence -> refund. There is nothing to judge and
 *      nobody did anything, so nobody wins.
 *   2. Only one side showed up -> that side wins. This is the absence rule, and
 *      it deliberately needs no votes: otherwise a rival who simply never
 *      uploads a proof walks away with your stake refunded, and showing up is
 *      worth nothing.
 *   3. Both showed up -> the votes decide, and both players can cast one. Only a
 *      strict majority validates a proof.
 *   4. Still level after the community round -> a tie, and both stakes are
 *      refunded. The pot is never handed to a random winner: a staked outcome
 *      decided by chance reads as gambling, and the product vision says a tie
 *      gives the Stars back.
 */
function proofOutcome(proofs) {
  if (proofs.length === 0) return { winnerUserId: null, basis: 'no_evidence' };

  if (proofs.length === 1) {
    return { winnerUserId: proofs[0].participantUserId, basis: 'opponent_absent' };
  }

  const voted = proofs.filter((proof) => proof.voteCount > 0);
  const validated = voted.filter((proof) => proof.validCount > proof.voteCount / 2);
  if (validated.length === 1) return { winnerUserId: validated[0].participantUserId, basis: 'judged' };

  // The votes did not separate them. The caller asks the community first, and if
  // the community does not decide either, it is a tie and both stakes go back.
  return { winnerUserId: null, basis: TIE_BASIS };
}

export async function settleChallenge(client, challengeId, { requesterUserId = null } = {}) {
  const { rows } = await client.query(`
    SELECT id, created_by, accepted_by, stake_stars, status, winner_user_id,
           settled_at, settlement_event_key, ends_at, group_id,
           clock_timestamp() AS current_time
    FROM challenges WHERE id = $1 FOR UPDATE
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge) return { outcome: 'not_found' };
  const participantIds = [challenge.created_by, challenge.accepted_by].filter(Boolean);
  if (requesterUserId && !participantIds.includes(requesterUserId)) return { outcome: 'ineligible' };
  if (challenge.status === 'settled' || challenge.status === 'refunded') {
    return {
      outcome: 'already_settled',
      status: challenge.status,
      winnerUserId: challenge.winner_user_id,
      settlementEventKey: challenge.settlement_event_key,
      settledAt: challenge.settled_at,
      participantIds,
    };
  }
  if (challenge.status !== 'matched') return { outcome: 'not_ready' };
  const now = new Date(challenge.current_time).getTime();
  // A group duel is judged by its group alone and is final when the group's
  // 24 hours close: no community round, so a level result there is a tie.
  const group = challenge.group_id !== null;
  const windows = duelWindows(challenge.ends_at, { group });
  const phase = duelPhase(challenge.ends_at, now, { group });
  if (phase === DUEL_PHASE.running || phase === DUEL_PHASE.voting) return { outcome: 'not_ready' };

  // The tally carries three numbers per proof: everything cast, and separately
  // what was cast inside the community tiebreak. The second pair is the only
  // thing that can settle a duel in its tiebreak window.
  const { rows: proofRows } = await client.query(`
    SELECT evidence.participant_user_id,
           count(vote.id)::int AS vote_count,
           count(vote.id) FILTER (WHERE vote.is_valid)::int AS valid_count,
           count(vote.id) FILTER (WHERE vote.created_at >= $2)::int AS tiebreak_votes,
           count(vote.id) FILTER (WHERE vote.created_at >= $2 AND vote.is_valid)::int AS tiebreak_valid
    FROM challenge_evidence evidence
    LEFT JOIN challenge_evidence_votes vote ON vote.evidence_id = evidence.id
    WHERE evidence.challenge_id = $1
    GROUP BY evidence.id, evidence.participant_user_id
    ORDER BY evidence.participant_user_id
  `, [challenge.id, new Date(windows.tiebreakOpensAt).toISOString()]);

  const camel = proofRows.map((row) => ({
    participantUserId: row.participant_user_id,
    voteCount: row.vote_count,
    validCount: row.valid_count,
    tiebreakVotes: row.tiebreak_votes,
    tiebreakValid: row.tiebreak_valid,
  }));

  // Votes belong to the window they were cast in, and each window decides only
  // with its own. Without that split a single vote thrown during the community
  // round would sail through the ordinary majority rule and settle the duel
  // before the tiebreak rules ever got a say.
  const inDuel = camel.map((entry) => ({
    participantUserId: entry.participantUserId,
    voteCount: entry.voteCount - entry.tiebreakVotes,
    validCount: entry.validCount - entry.tiebreakValid,
    tiebreakVotes: entry.tiebreakVotes,
    tiebreakValid: entry.tiebreakValid,
  }));
  const totalCast = inDuel.reduce((sum, entry) => sum + entry.tiebreakVotes, 0);

  let { winnerUserId, basis } = proofOutcome(inDuel);
  let community = null;

  if (basis === TIE_BASIS) {
    community = communityDecision(inDuel, {
      tiebreakOpensAt: windows.tiebreakOpensAt,
      now,
      totalCast,
    });
    if (community) {
      winnerUserId = community.winnerUserId;
      basis = 'community';
    } else if (phase === DUEL_PHASE.tiebreak) {
      // The community still has its window. Settling now would hand the duel to
      // a tie nobody has been given the chance to break.
      return { outcome: 'tiebreak_open', closesAt: new Date(windows.tiebreakClosesAt).toISOString() };
    }
  }

  const status = winnerUserId ? 'settled' : 'refunded';
  const stake = Number(challenge.stake_stars);
  if (!Number.isSafeInteger(stake) || stake < 0) throw new Error(`Challenge ${challenge.id} has an invalid stake.`);

  const wallets = await client.query(`
    SELECT user_id FROM stars_wallets
    WHERE user_id = ANY($1::uuid[])
    ORDER BY user_id
    FOR UPDATE
  `, [participantIds]);
  if (wallets.rowCount !== participantIds.length) throw new Error(`Challenge ${challenge.id} is missing a participant wallet.`);

  // A duel published before Stars stopped being staked still holds both stakes
  // in escrow. Each player gets their own back, whoever won: there is no pot.
  if (stake > 0) {
    await postStarsTransaction(client, {
      eventKey: `challenge-settlement-refund:${challenge.id}`,
      eventType: 'stake_release',
      subjectUserId: challenge.created_by,
      challengeId: challenge.id,
      postings: participantIds.flatMap((userId) => [
        { accountKey: `challenge-escrow:${challenge.id}`, walletUserId: userId, direction: 'debit', amount: stake },
        { accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: stake },
      ]),
    });
  }

  // Stars are reputation: the platform grants them for playing, more for
  // winning, and nobody loses any. A duel nobody played grants nothing.
  const rewards = duelRewards({ basis, winnerUserId, participantIds });
  if (rewards.length > 0) {
    await postStarsTransaction(client, {
      eventKey: `duel-reward:${challenge.id}`,
      eventType: 'duel_reward',
      subjectUserId: winnerUserId ?? challenge.created_by,
      challengeId: challenge.id,
      postings: [
        {
          accountKey: 'platform:issuance',
          direction: 'debit',
          amount: rewards.reduce((sum, reward) => sum + reward.stars, 0),
        },
        ...rewards.map((reward) => ({
          accountKey: `user-available:${reward.userId}`,
          walletUserId: reward.userId,
          direction: 'credit',
          amount: reward.stars,
        })),
      ],
    });
  }
  // The settlement points at the ledger event it caused, if it caused one.
  const eventKey = rewards.length > 0
    ? `duel-reward:${challenge.id}`
    : stake > 0 ? `challenge-settlement-refund:${challenge.id}` : null;
  const updated = await client.query(`
    UPDATE challenges
    SET status = $2, winner_user_id = $3, settled_at = clock_timestamp(), settlement_event_key = $4
    WHERE id = $1 AND status = 'matched'
    RETURNING id, status, winner_user_id, settled_at, settlement_event_key
  `, [challenge.id, status, winnerUserId, eventKey]);
  if (updated.rowCount !== 1) throw new Error(`Challenge ${challenge.id} lost its matched-state lock.`);
  return {
    outcome: 'settled',
    ...updated.rows[0],
    winnerUserId: updated.rows[0].winner_user_id,
    // Why the duel ended the way it did, so a support question can be answered
    // without guessing and the client can say something true.
    basis,
    // The Stars each player earned from this duel.
    rewards,
    // Present only when the community settled it, so the screen can say how
    // many people decided rather than implying the votes were unanimous.
    community,
    alreadySettled: false,
    participantIds,
  };
}

export async function settleDueChallenges(database, { limit = 50, challengeIds } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError('Settlement batch must be between 1 and 500.');
  if (challengeIds !== undefined && (!Array.isArray(challengeIds)
      || challengeIds.some((id) => typeof id !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)))) {
    throw new TypeError('Challenge IDs must be UUIDs.');
  }
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const scope = challengeIds === undefined ? '' : 'AND id = ANY($2::uuid[])';
    const parameters = challengeIds === undefined ? [limit] : [limit, challengeIds];
    const { rows } = await client.query(`
      SELECT id FROM challenges
      WHERE status = 'matched' AND ends_at + interval '24 hours' <= clock_timestamp()
        AND timing_preset IS NOT NULL
        -- A duel with no stake is always due. One published before Stars stopped
        -- being staked is due only while both stakes are still in escrow.
        AND (
          stake_stars = 0
          OR (
            EXISTS (
              SELECT 1 FROM stars_ledger_transactions reservation
              WHERE reservation.event_key = 'challenge-opponent-reservation:' || challenges.id::text
            )
            AND NOT EXISTS (
              SELECT 1 FROM stars_ledger_transactions release
              WHERE release.challenge_id = challenges.id AND release.event_type = 'stake_release'
            )
          )
        )
        ${scope}
      ORDER BY ends_at, id
      LIMIT $1 FOR UPDATE SKIP LOCKED
    `, parameters);
    const results = [];
    for (const { id } of rows) results.push(await settleChallenge(client, id));
    await client.query('COMMIT');
    return results;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function startChallengeSettlementWorker(database, {
  intervalMs = 60_000, batchSize = 50, logger = console,
} = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const settled = await settleDueChallenges(database, { limit: batchSize });
      if (settled.length) logger.info(`Settled ${settled.length} challenge(s).`);
    } catch (error) {
      logger.error('Challenge settlement sweep failed:', error);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
