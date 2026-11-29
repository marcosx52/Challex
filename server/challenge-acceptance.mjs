import { postStarsTransaction } from './stars-ledger.mjs';
import { CHALLENGE_TIMING_PRESETS } from './challenge-timing.mjs';
import { isGroupMember } from './groups.mjs';

export async function acceptOpenStakedChallenge(client, { challengeId, opponentUserId }) {
  const { rows } = await client.query(`
    SELECT id, created_by, stake_stars, status, accepted_by, matched_at, group_id,
           timing_preset, evidence_starts_at, acceptance_expires_at,
           acceptance_expires_at <= clock_timestamp() AS acceptance_expired,
           clock_timestamp() AS current_time
    FROM challenges
    WHERE id = $1
    FOR UPDATE
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge) return { outcome: 'not_found' };
  // A group duel is accepted only from inside the group; to anyone else it does not exist.
  if (challenge.group_id && !await isGroupMember(client, challenge.group_id, opponentUserId)) {
    return { outcome: 'not_found' };
  }

  if (challenge.status === 'matched') {
    if (challenge.accepted_by === opponentUserId) {
      return { outcome: 'accepted', alreadyAccepted: true, id: challenge.id, matchedAt: challenge.matched_at };
    }
    return { outcome: 'already_matched' };
  }
  if (challenge.status !== 'open') return { outcome: 'already_terminal' };
  // Only duels can be accepted. A duel is defined by its timing, not by a stake.
  if (!challenge.timing_preset) return { outcome: 'not_duel' };
  if (challenge.created_by === opponentUserId) return { outcome: 'self_accept' };
  if (challenge.acceptance_expired) return { outcome: 'expired' };

  // Duels published before Stars stopped being staked still carry one, and the
  // opponent matches it so the escrow can release both when the duel closes.
  const legacyStake = Number(challenge.stake_stars) > 0;
  if (legacyStake) {
    const wallet = await client.query(`
      SELECT available_stars
      FROM stars_wallets
      WHERE user_id = $1
      FOR UPDATE
    `, [opponentUserId]);
    if (!wallet.rows[0] || BigInt(wallet.rows[0].available_stars) < BigInt(challenge.stake_stars)) {
      return { outcome: 'insufficient_stars' };
    }
  }

  const { rows: clockRows } = await client.query('SELECT clock_timestamp() AS current_time');
  const startsAt = challenge.timing_preset === 'next_hour'
    ? new Date(challenge.evidence_starts_at)
    : new Date(clockRows[0].current_time);
  const endsAt = new Date(startsAt.getTime() + CHALLENGE_TIMING_PRESETS[challenge.timing_preset].evidenceDurationMs);
  const matchedAt = await client.query(`
    UPDATE challenges
    SET status = 'matched', accepted_by = $2, matched_at = clock_timestamp(),
        starts_at = $3, ends_at = $4
    WHERE id = $1 AND status = 'open'
    RETURNING id, matched_at, starts_at, ends_at
  `, [challenge.id, opponentUserId, startsAt, endsAt]);
  if (matchedAt.rowCount !== 1) throw new Error(`Challenge ${challenge.id} lost its open-state lock.`);

  if (legacyStake) await postStarsTransaction(client, {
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
