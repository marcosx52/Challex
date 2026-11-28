import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';
import { expireUnmatchedChallenges } from '../server/challenge-refunds.mjs';
import { postStarsTransaction } from '../server/stars-ledger.mjs';

const runId = randomUUID().slice(0, 8);
const fixture = {
  email: 't008-stake-refunds@integration.test',
  displayName: 'T008 Stake Refunds',
  password: 'test-only-password-2026',
};
const opponentFixture = {
  email: 't008-stake-refunds-opponent@integration.test',
  displayName: 'T008 Stake Refund Opponent',
  password: 'test-only-password-2026',
};
let server;
let baseUrl;
let owner;
let opponent;

async function releaseFixtureReservations(userId) {
  const { rows } = await pool.query(`
    SELECT challenge.id, challenge.stake_stars, challenge.accepted_by
    FROM challenges challenge
    JOIN stars_ledger_transactions reservation
      ON reservation.challenge_id = challenge.id AND reservation.event_type = 'stake_reservation'
    WHERE challenge.created_by = $1 AND challenge.title LIKE 'T008-%'
      AND NOT EXISTS (
        SELECT 1 FROM stars_ledger_transactions release
        WHERE release.challenge_id = challenge.id AND release.event_type = 'stake_release'
      )
  `, [userId]);
  for (const challenge of rows) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await postStarsTransaction(client, {
        eventKey: `test-cleanup:challenge:${challenge.id}`,
        eventType: 'stake_release',
        subjectUserId: userId,
        challengeId: challenge.id,
        postings: [
          { accountKey: `challenge-escrow:${challenge.id}`, walletUserId: userId, direction: 'debit', amount: challenge.stake_stars },
          { accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: challenge.stake_stars },
          ...(challenge.accepted_by ? [
            { accountKey: `challenge-escrow:${challenge.id}`, walletUserId: challenge.accepted_by, direction: 'debit', amount: challenge.stake_stars },
            { accountKey: `user-available:${challenge.accepted_by}`, walletUserId: challenge.accepted_by, direction: 'credit', amount: challenge.stake_stars },
          ] : []),
        ],
      });
      await client.query("UPDATE challenges SET status = 'cancelled' WHERE id = $1 AND status = 'open'", [challenge.id]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

async function publish(token, kind, stakeStars = 50) {
  const response = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      title: `T008-${runId}-${kind}`,
      description: 'Reto de integración para probar la devolución de Stars.',
      category: 'fitness',
      stakeStars,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  assert.equal(response.status, 201);
  return response.json();
}

async function cancel(token, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/cancel`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  });
}

async function accept(token, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/accept`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
  });
}

async function walletState() {
  const { rows } = await pool.query(`
    SELECT available_stars::text AS available, reserved_stars::text AS reserved
    FROM stars_wallets WHERE user_id = $1
  `, [owner.user.id]);
  return rows[0];
}

async function refundCount(challengeId) {
  const { rows } = await pool.query(`
    SELECT count(*)::int AS count FROM stars_ledger_transactions
    WHERE challenge_id = $1 AND event_type = 'stake_release'
  `, [challengeId]);
  return rows[0].count;
}

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const existing = await pool.query('SELECT id FROM users WHERE email = $1', [fixture.email]);
  let auth;
  if (existing.rowCount === 0) {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fixture),
    });
    assert.equal(response.status, 201);
    auth = await response.json();
  } else {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fixture.email, password: fixture.password }),
    });
    assert.equal(response.status, 200);
    auth = await response.json();
  }
  owner = auth;
  const existingOpponent = await pool.query('SELECT id FROM users WHERE email = $1', [opponentFixture.email]);
  const opponentResponse = await fetch(`${baseUrl}/api/auth/${existingOpponent.rowCount ? 'login' : 'register'}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(existingOpponent.rowCount
      ? { email: opponentFixture.email, password: opponentFixture.password }
      : opponentFixture),
  });
  assert.equal(opponentResponse.status, existingOpponent.rowCount ? 200 : 201);
  opponent = await opponentResponse.json();
  await releaseFixtureReservations(owner.user.id);
});

after(async () => {
  if (owner?.user?.id) await releaseFixtureReservations(owner.user.id);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('cancellation and unmatched expiry return a stake once, including competing and failing paths', async () => {
  const cancelled = await publish(owner.token, 'double-cancel');
  const duplicateCancels = await Promise.all([
    cancel(owner.token, cancelled.id),
    cancel(owner.token, cancelled.id),
  ]);
  assert.deepEqual(duplicateCancels.map((response) => response.status).sort(), [200, 409]);
  assert.equal((await walletState()).available, '500');
  assert.equal((await walletState()).reserved, '0');
  assert.equal(await refundCount(cancelled.id), 1);

  const expired = await publish(owner.token, 'expiry', 100);
  const cutoff = new Date(Date.now() + 48 * 60 * 60 * 1000);
  const firstSweep = await expireUnmatchedChallenges(pool, { now: cutoff, challengeIds: [expired.id] });
  assert.deepEqual(firstSweep, [{ id: expired.id, status: 'expired', refundedStars: 100 }]);
  assert.deepEqual(await expireUnmatchedChallenges(pool, { now: cutoff, challengeIds: [expired.id] }), []);
  assert.equal(await refundCount(expired.id), 1);
  assert.deepEqual(await walletState(), { available: '500', reserved: '0' });
  const afterExpiryCancel = await cancel(owner.token, expired.id);
  assert.equal(afterExpiryCancel.status, 409);

  const raced = await publish(owner.token, 'cancel-expiry-race', 100);
  const [racedCancel, racedSweep] = await Promise.all([
    cancel(owner.token, raced.id),
    expireUnmatchedChallenges(pool, { now: new Date(Date.now() + 48 * 60 * 60 * 1000), challengeIds: [raced.id] }),
  ]);
  assert.ok([200, 409].includes(racedCancel.status));
  assert.ok(racedSweep.length === 0 || racedSweep.some((item) => item.id === raced.id));
  const racedChallenge = await pool.query('SELECT status FROM challenges WHERE id = $1', [raced.id]);
  assert.ok(['cancelled', 'expired'].includes(racedChallenge.rows[0].status));
  assert.equal(await refundCount(raced.id), 1);
  assert.deepEqual(await walletState(), { available: '500', reserved: '0' });

  const matched = await publish(owner.token, 'matched-no-refund');
  assert.equal((await accept(opponent.token, matched.id)).status, 201);
  const unauthenticated = await fetch(`${baseUrl}/api/challenges/${matched.id}/cancel`, { method: 'POST' });
  assert.equal(unauthenticated.status, 401);
  assert.equal((await cancel(owner.token, matched.id)).status, 409);
  assert.equal((await expireUnmatchedChallenges(pool, {
    now: new Date(Date.now() + 48 * 60 * 60 * 1000), challengeIds: [matched.id],
  })).some((item) => item.id === matched.id), false);
  assert.equal(await refundCount(matched.id), 0);
  assert.deepEqual(await walletState(), { available: '450', reserved: '50' });

  const failure = await publish(owner.token, 'forced-refund-failure');
  await pool.query(`
    CREATE OR REPLACE FUNCTION test_t008_reject_terminal_transition() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.id = '${failure.id}'::uuid AND NEW.status IN ('cancelled', 'expired') THEN
        RAISE EXCEPTION 'T008 forced refund failure' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER test_t008_reject_terminal_transition
    BEFORE UPDATE ON challenges FOR EACH ROW EXECUTE FUNCTION test_t008_reject_terminal_transition();
  `);
  const originalConsoleError = console.error;
  try {
    console.error = () => {};
    assert.equal((await cancel(owner.token, failure.id)).status, 500);
    assert.equal(await refundCount(failure.id), 0);
    const status = await pool.query('SELECT status FROM challenges WHERE id = $1', [failure.id]);
    assert.equal(status.rows[0].status, 'open');
    assert.deepEqual(await walletState(), { available: '400', reserved: '100' });
  } finally {
    console.error = originalConsoleError;
    await pool.query('DROP TRIGGER IF EXISTS test_t008_reject_terminal_transition ON challenges');
    await pool.query('DROP FUNCTION IF EXISTS test_t008_reject_terminal_transition()');
  }
});
