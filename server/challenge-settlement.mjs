import { postStarsTransaction } from './stars-ledger.mjs';
import { DRAW_BASIS, DRAW_DISCLOSURE, verifyDraw, winnerFromSeed } from './duel-draw.mjs';
import { DUEL_PHASE, communityDecision, duelPhase, duelWindows } from './duel-phases.mjs';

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
 *   4. Still level -> the draw. Both showed up, so somebody did the work, and
 *      leaving the pot unclaimed would make showing up pointless again. It goes
 *      to a verifiable random winner rather than to a refund, and it is labelled
 *      as a draw everywhere so nobody reads it as a judgement.
 */
function proofOutcome(proofs) {
  if (proofs.length === 0) return { winnerUserId: null, basis: 'no_evidence' };

  if (proofs.length === 1) {
    return { winnerUserId: proofs[0].participantUserId, basis: 'opponent_absent' };
  }

  const voted = proofs.filter((proof) => proof.voteCount > 0);
  const validated = voted.filter((proof) => proof.validCount > proof.voteCount / 2);
  if (validated.length === 1) return { winnerUserId: validated[0].participantUserId, basis: 'judged' };

  // The votes did not separate them. Not "refund": both players did the work, so
  // the caller asks the community, and the draw is the last resort.
  return { winnerUserId: null, basis: DRAW_BASIS };
}

export async function settleChallenge(client, challengeId, { requesterUserId = null } = {}) {
  const { rows } = await client.query(`
    SELECT id, created_by, accepted_by, stake_stars, status, winner_user_id,
           settled_at, settlement_event_key, ends_at,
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
  const windows = duelWindows(challenge.ends_at);
  const phase = duelPhase(challenge.ends_at, now);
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

  if (basis === DRAW_BASIS) {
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
      // a draw nobody has been given the chance to avoid.
      return { outcome: 'tiebreak_open', closesAt: new Date(windows.tiebreakClosesAt).toISOString() };
    }
  }

  // The duel is level, so the pot goes to a committed random winner. The seed
  // was fixed when the duel was matched, before anybody knew this would be
  // needed, and it is revealed here so the result can be checked afterwards.
  let draw = null;
  if (basis === DRAW_BASIS) {
    const { rows: drawRows } = await client.query(
      'SELECT draw_seed, draw_commitment FROM challenges WHERE id=$1',
      [challenge.id],
    );
    if (!verifyDraw(drawRows[0]?.draw_seed, drawRows[0]?.draw_commitment)) {
      // Without a seed that matches its own commitment there is no draw to run,
      // and inventing one at settlement time is exactly what the commitment
      // exists to prevent.
      throw new Error(`Challenge ${challenge.id} has no verifiable draw seed.`);
    }
    const result = winnerFromSeed(challenge.id, drawRows[0].draw_seed, participantIds);
    winnerUserId = result.winnerUserId;
    draw = { ...result, seed: drawRows[0].draw_seed, commitment: drawRows[0].draw_commitment };
    await client.query(
      'UPDATE challenges SET draw_used_at = clock_timestamp() WHERE id=$1',
      [challenge.id],
    );
  }
  const status = winnerUserId ? 'settled' : 'refunded';
  const eventKey = winnerUserId
    ? `challenge-settlement-payout:${challenge.id}`
    : `challenge-settlement-refund:${challenge.id}`;
  const stake = Number(challenge.stake_stars);
  if (!Number.isSafeInteger(stake) || stake <= 0) throw new Error(`Challenge ${challenge.id} has an invalid stake.`);

  const wallets = await client.query(`
    SELECT user_id FROM stars_wallets
    WHERE user_id = ANY($1::uuid[])
    ORDER BY user_id
    FOR UPDATE
  `, [participantIds]);
  if (wallets.rowCount !== participantIds.length) throw new Error(`Challenge ${challenge.id} is missing a participant wallet.`);

  const postings = participantIds.map((userId) => ({
    accountKey: `challenge-escrow:${challenge.id}`,
    walletUserId: userId,
    direction: 'debit',
    amount: stake,
  }));
  if (winnerUserId) {
    postings.push({
      accountKey: `user-available:${winnerUserId}`,
      walletUserId: winnerUserId,
      direction: 'credit',
      amount: stake * 2,
    });
  } else {
    for (const userId of participantIds) {
      postings.push({
        accountKey: `user-available:${userId}`,
        walletUserId: userId,
        direction: 'credit',
        amount: stake,
      });
    }
  }

  await postStarsTransaction(client, {
    eventKey,
    eventType: winnerUserId ? 'duel_payout' : 'stake_release',
    subjectUserId: winnerUserId ?? challenge.created_by,
    challengeId: challenge.id,
    postings,
  });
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
    // Why the pot moved the way it did, so a support question can be answered
    // without guessing and the client can say something true.
    basis,
    // Present only when the community settled it, so the screen can say how
    // many people decided rather than implying the votes were unanimous.
    community,
    // Present only when the draw was actually used, with the seed revealed so
    // anyone can confirm it was not swapped.
    draw: draw ? { ...draw, ...DRAW_DISCLOSURE } : null,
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
        AND EXISTS (
          SELECT 1 FROM stars_ledger_transactions reservation
          WHERE reservation.event_key = 'challenge-opponent-reservation:' || challenges.id::text
        )
        AND NOT EXISTS (
          SELECT 1 FROM stars_ledger_transactions release
          WHERE release.challenge_id = challenges.id AND release.event_type = 'stake_release'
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
