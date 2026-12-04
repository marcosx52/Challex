import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';
import { postStarsTransaction } from '../server/stars-ledger.mjs';

const runId = randomUUID().slice(0, 8);
const fixture = {
  email: 't007-staked-publishing@integration.test',
  displayName: 'T007 Staked Publishing',
  password: 'test-only-password-2026',
  adultConfirmed: true,
};
let server;
let baseUrl;
let creator;

async function releaseFixtureReservations(userId) {
  const { rows } = await pool.query(`
    SELECT challenge.id, challenge.stake_stars
    FROM challenges challenge
    JOIN stars_ledger_transactions reservation
      ON reservation.challenge_id = challenge.id AND reservation.event_type = 'stake_reservation'
    WHERE challenge.created_by = $1
      AND challenge.title LIKE 'T007%'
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
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fixture),
    });
    assert.equal(response.status, 201);
    auth = await response.json();
  } else {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fixture.email, password: fixture.password }),
    });
    assert.equal(response.status, 200);
    auth = await response.json();
  }
  creator = { token: auth.token, user: auth.user };
  const interruptedRuns = await pool.query(`
    SELECT id FROM users
    WHERE display_name IN ('T007 creator', 'T007 rollback', 'T007 validation')
  `);
  for (const user of interruptedRuns.rows) {
    await releaseFixtureReservations(user.id);
    await pool.query(`
      UPDATE challenges SET status = 'cancelled'
      WHERE created_by = $1 AND status = 'open' AND stake_stars = 0 AND title LIKE 'T007%'
    `, [user.id]);
  }
  await releaseFixtureReservations(creator.user.id);
});

after(async () => {
  if (creator?.user?.id) await releaseFixtureReservations(creator.user.id);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function publish(token, details = {}) {
  return fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      title: `T007-${runId}-challenge-${randomUUID().slice(0, 8)}`,
      description: 'Reto de integración para publicar un duelo.',
      category: 'fitness',
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
      ...details,
    }),
  });
}

async function walletOf(userId) {
  const { rows } = await pool.query(`
    SELECT available_stars::text AS available, reserved_stars::text AS reserved
    FROM stars_wallets WHERE user_id = $1
  `, [userId]);
  return rows[0];
}

test('publishing a duel takes no stake, enforces timing, and rolls back DB failures', async () => {
  const before = await walletOf(creator.user.id);

  // A client that still sends a stake gets a duel without one: Stars are never bet.
  const first = await publish(creator.token, { stakeStars: 50 });
  assert.equal(first.status, 201);
  const created = await first.json();
  assert.equal(created.stakeStars, 0);
  assert.equal(created.timingPreset, 'immediate');
  assert.equal(created.creatorTimezone, 'America/Argentina/Buenos_Aires');
  assert.ok(created.acceptanceExpiresAt);
  const details = await fetch(`${baseUrl}/api/challenges/${created.id}`);
  assert.equal(details.status, 200);
  assert.equal((await details.json()).stakeStars, 0);
  const { rows: events } = await pool.query(
    'SELECT count(*)::int AS count FROM stars_ledger_transactions WHERE challenge_id = $1',
    [created.id],
  );
  assert.equal(events[0].count, 0, 'publishing writes nothing to the ledger');
  assert.deepEqual(await walletOf(creator.user.id), before, 'and moves no Stars');

  const cancelled = await fetch(`${baseUrl}/api/challenges/${created.id}/cancel`, {
    method: 'POST', headers: { Authorization: `Bearer ${creator.token}` },
  });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(await cancelled.json(), { status: 'cancelled', refundedStars: 0 });
  await assert.rejects(
    pool.query('UPDATE challenges SET stake_stars = 100 WHERE id = $1', [created.id]),
    (error) => error.code === '23514',
  );

  // The database itself refuses a new staked row, whatever the server does.
  await assert.rejects(
    pool.query(`
      INSERT INTO challenges (slug, title, description, category, visibility, reward_stars,
        starts_at, ends_at, created_by, stake_stars, timing_preset, creator_timezone, acceptance_expires_at)
      VALUES ($1, 'T007 staked', 'Un duelo con apuesta directa.', 'fitness', 'open', 0,
        now(), now() + interval '1 day', $2, 50, 'immediate', 'UTC', now() + interval '1 day')
    `, [`community-t007-${runId}`, creator.user.id]),
    (error) => error.code === '23514',
  );

  const scheduled = await publish(creator.token, {
    timingPreset: 'next_hour',
    title: `T007-${runId}-next-hour-${randomUUID().slice(0, 8)}`,
  });
  assert.equal(scheduled.status, 201);
  const scheduledChallenge = await scheduled.json();
  assert.ok(Date.parse(scheduledChallenge.evidenceStartsAt) > Date.now());
  assert.equal(scheduledChallenge.acceptanceExpiresAt, scheduledChallenge.evidenceStartsAt);

  // Nothing to run out of: several duels can be published at once.
  const concurrent = await Promise.all([publish(creator.token), publish(creator.token)]);
  assert.deepEqual(concurrent.map((response) => response.status), [201, 201]);

  const countMine = async () => (await pool.query(
    'SELECT count(*)::int AS n FROM challenges WHERE created_by = $1 AND title LIKE $2',
    [creator.user.id, `T007-${runId}-%`],
  )).rows[0].n;
  const beforeFailure = await countMine();

  await pool.query(`
    CREATE OR REPLACE FUNCTION test_t007_reject_challenge_insert() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.title LIKE 'T007-forced-database-failure-%' THEN
        RAISE EXCEPTION 'T007 forced database failure' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER test_t007_reject_challenge_insert
    BEFORE INSERT ON challenges FOR EACH ROW EXECUTE FUNCTION test_t007_reject_challenge_insert();
  `);
  const originalConsoleError = console.error;
  try {
    console.error = () => {};
    const failure = await publish(creator.token, { title: `T007-forced-database-failure-${runId}` });
    assert.equal(failure.status, 500);
    assert.equal(await countMine(), beforeFailure, 'a failed publish leaves nothing behind');
    assert.deepEqual(await walletOf(creator.user.id), before);
  } finally {
    console.error = originalConsoleError;
    await pool.query('DROP TRIGGER IF EXISTS test_t007_reject_challenge_insert ON challenges');
    await pool.query('DROP FUNCTION IF EXISTS test_t007_reject_challenge_insert()');
  }
  await pool.query("UPDATE challenges SET status = 'cancelled' WHERE created_by = $1 AND status = 'open' AND title LIKE 'T007%'", [creator.user.id]);
});

test('challenge publishing rejects unsupported timing presets without side effects', async () => {
  const before = await walletOf(creator.user.id);
  const invalidPreset = await publish(creator.token, { timingPreset: 'monthly' });
  assert.equal(invalidPreset.status, 400);
  const invalidTimezone = await publish(creator.token, { creatorTimezone: 'Mars/Olympus' });
  assert.equal(invalidTimezone.status, 400);
  assert.deepEqual(await walletOf(creator.user.id), before);
});
