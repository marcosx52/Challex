import { postStarsTransaction } from './stars-ledger.mjs';
import { CHALLENGE_TIMING_PRESETS } from './challenge-timing.mjs';
import { createDrawCommitment } from './duel-draw.mjs';

export async function acceptOpenStakedChallenge(client, { challengeId, opponentUserId }) {
  const { rows } = await client.query(`
    SELECT id, created_by, stake_stars, status, accepted_by, matched_at,
           timing_preset, evidence_starts_at, acceptance_expires_at,
           acceptance_expires_at <= clock_timestamp() AS acceptance_expired,
           clock_timestamp() AS current_time
    FROM challenges
    WHERE id = $1
    FOR UPDATE
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge) return { outcome: 'not_found' };

  if (challenge.status === 'matched') {
    if (challenge.accepted_by === opponentUserId) {
      return { outcome: 'accepted', alreadyAccepted: true, id: challenge.id, matchedAt: challenge.matched_at };
    }
    return { outcome: 'already_matched' };
  }
  if (challenge.status !== 'open') return { outcome: 'already_terminal' };
  if (Number(challenge.stake_stars) <= 0) return { outcome: 'not_staked' };
  if (challenge.created_by === opponentUserId) return { outcome: 'self_accept' };
  if (challenge.acceptance_expired) return { outcome: 'expired' };

  const wallet = await client.query(`
    SELECT available_stars
    FROM stars_wallets
    WHERE user_id = $1
    FOR UPDATE
  `, [opponentUserId]);
  if (!wallet.rows[0] || BigInt(wallet.rows[0].available_stars) < BigInt(challenge.stake_stars)) {
    return { outcome: 'insufficient_stars' };
  }

  const { rows: clockRows } = await client.query('SELECT clock_timestamp() AS current_time');
  const startsAt = challenge.timing_preset === 'next_hour'
    ? new Date(challenge.evidence_starts_at)
    : new Date(clockRows[0].current_time);
  const endsAt = new Date(startsAt.getTime() + CHALLENGE_TIMING_PRESETS[challenge.timing_preset].evidenceDurationMs);
  // Committed here, in the same transaction that matches the duel: before either
  // player can know whether a draw will be needed, and long before they know
  // whether they are about to lose money to it.
  const draw = createDrawCommitment(challenge.id);
  const matchedAt = await client.query(`
    UPDATE challenges
    SET status = 'matched', accepted_by = $2, matched_at = clock_timestamp(),
        starts_at = $3, ends_at = $4,
        draw_seed = $5, draw_commitment = $6
    WHERE id = $1 AND status = 'open'
    RETURNING id, matched_at, starts_at, ends_at
  `, [challenge.id, opponentUserId, startsAt, endsAt, draw.seed, draw.commitment]);
  if (matchedAt.rowCount !== 1) throw new Error(`Challenge ${challenge.id} lost its open-state lock.`);

  await postStarsTransaction(client, {
    eventKey: `challenge-opponent-reservation:${challenge.id}`,
    eventType: 'stake_reservation',
    subjectUserId: opponentUserId,
    challengeId: challenge.id,
    postings: [
      {
        accountKey: `user-available:${opponentUserId}`,
        walletUserId: opponentUserId,
        direction: 'debit',
        amount: challenge.stake_stars,
      },
      {
        accountKey: `challenge-escrow:${challenge.id}`,
        walletUserId: opponentUserId,
        direction: 'credit',
        amount: challenge.stake_stars,
      },
    ],
  });

  return {
    outcome: 'accepted',
    alreadyAccepted: false,
    id: challenge.id,
    matchedAt: matchedAt.rows[0].matched_at,
    startsAt: matchedAt.rows[0].starts_at,
    endsAt: matchedAt.rows[0].ends_at,
    stakeStars: challenge.stake_stars,
  };
}
