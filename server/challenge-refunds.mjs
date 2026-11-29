import { postStarsTransaction } from './stars-ledger.mjs';

async function releaseLockedChallenge(client, challenge, status) {
  const stakeStars = Number(challenge.stake_stars);
  if (!Number.isSafeInteger(stakeStars) || stakeStars < 0) {
    throw new Error(`Challenge ${challenge.id} has an invalid stake.`);
  }

  // Only duels published before Stars stopped being staked have escrow to release.
  if (stakeStars > 0) await postStarsTransaction(client, {
    eventKey: `challenge-refund:${challenge.id}`,
    eventType: 'stake_release',
    subjectUserId: challenge.created_by,
    challengeId: challenge.id,
    postings: [
      {
        accountKey: `challenge-escrow:${challenge.id}`,
        walletUserId: challenge.created_by,
        direction: 'debit',
        amount: stakeStars,
      },
      {
        accountKey: `user-available:${challenge.created_by}`,
        walletUserId: challenge.created_by,
        direction: 'credit',
        amount: stakeStars,
      },
    ],
  });

  const updated = await client.query(
    "UPDATE challenges SET status = $2 WHERE id = $1 AND status = 'open'",
    [challenge.id, status],
  );
  if (updated.rowCount !== 1) throw new Error(`Challenge ${challenge.id} lost its open-state lock.`);
  return { id: challenge.id, status, refundedStars: stakeStars };
}

export async function cancelOpenStakedChallenge(client, { challengeId, ownerUserId }) {
  const { rows } = await client.query(`
    SELECT id, created_by, stake_stars, status, timing_preset,
           acceptance_expires_at <= clock_timestamp() AS acceptance_expired
    FROM challenges
    WHERE id = $1
    FOR UPDATE
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge || challenge.created_by !== ownerUserId) return { outcome: 'not_found' };
  if (challenge.status !== 'open') return { outcome: 'already_terminal', status: challenge.status };
  if (!challenge.timing_preset) return { outcome: 'not_staked' };

  const status = challenge.acceptance_expired ? 'expired' : 'cancelled';
  return { outcome: 'refunded', ...await releaseLockedChallenge(client, challenge, status) };
}

export async function expireUnmatchedChallenges(database, {
  now = new Date(),
  limit = 50,
  challengeIds,
} = {}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError('A valid sweep time is required.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError('Sweep limit must be between 1 and 500.');
  if (challengeIds !== undefined && (!Array.isArray(challengeIds)
      || challengeIds.some((id) => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)))) {
    throw new TypeError('Challenge IDs must be UUIDs.');
  }

  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const scope = challengeIds === undefined ? '' : 'AND id = ANY($3::uuid[])';
    const parameters = challengeIds === undefined ? [now, limit] : [now, limit, challengeIds];
    const { rows } = await client.query(`
      SELECT id, created_by, stake_stars, status
      FROM challenges
      WHERE status = 'open'
        AND timing_preset IS NOT NULL
        AND acceptance_expires_at <= $1
        ${scope}
      ORDER BY acceptance_expires_at, id
      LIMIT $2
      FOR UPDATE SKIP LOCKED
    `, parameters);

    const expired = [];
    for (const challenge of rows) {
      expired.push(await releaseLockedChallenge(client, challenge, 'expired'));
    }
    await client.query('COMMIT');
    return expired;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function startChallengeExpiryWorker(database, {
  intervalMs = 60_000,
  batchSize = 50,
  logger = console,
} = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const expired = await expireUnmatchedChallenges(database, { now: new Date(), limit: batchSize });
      if (expired.length > 0) logger.info(`Expired ${expired.length} unmatched challenge(s).`);
    } catch (error) {
      logger.error('Challenge expiry sweep failed:', error);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
