import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';

const runId = randomUUID().slice(0, 8);
const fixtures = ['creator', 'opponent-a', 'opponent-b'].map((role) => ({
  email: `t009-${role}@integration.test`,
  displayName: `T009 ${role}`,
  adultConfirmed: true,
  password: 'test-only-password-2026',
}));
let server;
let baseUrl;
let users;
const challengeIds = new Set();

async function auth(fixture) {
  const existing = await pool.query('SELECT id FROM users WHERE email = $1', [fixture.email]);
  const response = await fetch(`${baseUrl}/api/auth/${existing.rowCount ? 'login' : 'register'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(existing.rowCount
      ? { email: fixture.email, password: fixture.password }
      : fixture),
  });
  assert.equal(response.status, existing.rowCount ? 200 : 201);
  return response.json();
}

async function publish(owner) {
  const response = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({
      title: `T009-${runId}-${randomUUID().slice(0, 6)}`,
      description: 'Reto de integración para aceptar un duelo.',
      category: 'fitness',
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  assert.equal(response.status, 201);
  const challenge = await response.json();
  challengeIds.add(challenge.id);
  return challenge;
}

function accept(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/accept`, {
    method: 'POST', headers: { Authorization: `Bearer ${user.token}` },
  });
}

function cancel(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/cancel`, {
    method: 'POST', headers: { Authorization: `Bearer ${user.token}` },
  });
}

async function wallet(user) {
  const { rows } = await pool.query(`
    SELECT available_stars::text AS available, reserved_stars::text AS reserved
    FROM stars_wallets WHERE user_id = $1
  `, [user.user.id]);
  return rows[0];
}

async function ledgerEventsFor(challengeId) {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS count FROM stars_ledger_transactions WHERE challenge_id = $1',
    [challengeId],
  );
  return rows[0].count;
}

async function cleanupChallenge(challengeId) {
  // No Stars are held by a duel any more, so cleaning up is only about state.
  await pool.query("UPDATE challenges SET status = 'cancelled' WHERE id = $1 AND status = 'open'", [challengeId]);
  await pool.query(
    "UPDATE challenges SET starts_at=now()+interval '1 hour', ends_at=now()+interval '2 hours' WHERE id=$1 AND status='matched'",
    [challengeId],
  );
}

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  users = await Promise.all(fixtures.map(auth));
});

after(async () => {
  for (const challengeId of challengeIds) await cleanupChallenge(challengeId);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('acceptance is atomic, single-winner, retry-safe, race-safe with cancellation, and moves no Stars', async () => {
  const [creator, first, second] = users;
  const before = { creator: await wallet(creator), first: await wallet(first), second: await wallet(second) };

  const selfChallenge = await publish(creator);
  assert.equal((await fetch(`${baseUrl}/api/challenges/${selfChallenge.id}/accept`, { method: 'POST' })).status, 401);
  const selfAccept = await accept(creator, selfChallenge.id);
  assert.equal(selfAccept.status, 409);
  assert.match((await selfAccept.json()).error, /propio reto/);
  assert.equal((await cancel(creator, selfChallenge.id)).status, 200);

  const contested = await publish(creator);
  const competing = await Promise.all([accept(first, contested.id), accept(second, contested.id)]);
  assert.deepEqual(competing.map((response) => response.status).sort(), [201, 409]);
  const { rows: matchRows } = await pool.query(`
    SELECT status, accepted_by, matched_at, stake_stars, timing_preset, starts_at, ends_at
    FROM challenges WHERE id = $1
  `, [contested.id]);
  assert.equal(matchRows[0].status, 'matched');
  assert.ok(matchRows[0].matched_at);
  assert.equal(matchRows[0].stake_stars, 0, 'a duel carries no stake');
  // A matched duel runs for a day, so both players have a real day to do it.
  assert.equal(new Date(matchRows[0].ends_at).getTime() - new Date(matchRows[0].starts_at).getTime(), 24 * 60 * 60 * 1000);
  assert.equal(matchRows[0].timing_preset, 'immediate');
  const winner = matchRows[0].accepted_by === first.user.id ? first : second;
  const retry = await accept(winner, contested.id);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).alreadyAccepted, true);

  // Accepting is free: nothing is reserved and no ledger event is written.
  assert.equal(await ledgerEventsFor(contested.id), 0);
  assert.deepEqual(await wallet(creator), before.creator);
  assert.deepEqual(await wallet(first), before.first);
  assert.deepEqual(await wallet(second), before.second);
  await cleanupChallenge(contested.id);

  // One player can be in several duels at once: there is no balance to run out of.
  const parallelOne = await publish(creator);
  const parallelTwo = await publish(second);
  const [spendOne, spendTwo] = await Promise.all([
    accept(first, parallelOne.id),
    accept(first, parallelTwo.id),
  ]);
  assert.deepEqual([spendOne.status, spendTwo.status], [201, 201]);
  await cleanupChallenge(parallelOne.id);
  await cleanupChallenge(parallelTwo.id);

  const race = await publish(creator);
  const [cancelResponse, acceptResponse] = await Promise.all([
    cancel(creator, race.id),
    accept(second, race.id),
  ]);
  const { rows: raceRows } = await pool.query(`
    SELECT status, accepted_by, matched_at FROM challenges WHERE id = $1
  `, [race.id]);
  if (raceRows[0].status === 'cancelled') {
    assert.equal(cancelResponse.status, 200);
    assert.equal(acceptResponse.status, 409);
    assert.equal(raceRows[0].accepted_by, null);
  } else {
    assert.equal(raceRows[0].status, 'matched');
    assert.equal(cancelResponse.status, 409);
    assert.equal(acceptResponse.status, 201);
    assert.equal(raceRows[0].accepted_by, second.user.id);
    assert.ok(raceRows[0].matched_at);
  }
  await cleanupChallenge(race.id);

  await assert.rejects(
    pool.query("UPDATE challenges SET timing_preset = 'daily' WHERE id = $1", [contested.id]),
    (error) => error.code === '23514',
  );
  await assert.rejects(
    pool.query("UPDATE challenges SET acceptance_expires_at = now() WHERE id = $1", [contested.id]),
    (error) => error.code === '23514',
  );
});
