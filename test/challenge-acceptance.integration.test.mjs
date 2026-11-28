import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';
import { postStarsTransaction } from '../server/stars-ledger.mjs';

const runId = randomUUID().slice(0, 8);
const fixtures = ['creator', 'opponent-a', 'opponent-b'].map((role) => ({
  email: `t009-${role}@integration.test`,
  displayName: `T009 ${role}`,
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

async function publish(owner, stakeStars = 50) {
  const response = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({
      title: `T009-${runId}-${randomUUID().slice(0, 6)}`,
      description: 'Reto de integración para aceptar una apuesta.',
      category: 'fitness',
      stakeStars,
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

async function cleanupChallenge(challengeId) {
  const { rows } = await pool.query(`
    SELECT challenge.id, challenge.created_by, challenge.accepted_by, challenge.stake_stars,
           challenge.status,
           EXISTS (
             SELECT 1 FROM stars_ledger_transactions release
             WHERE release.challenge_id = challenge.id AND release.event_type = 'stake_release'
           ) AS released
    FROM challenges challenge WHERE challenge.id = $1
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge || challenge.released) return;

  const participants = [challenge.created_by, challenge.accepted_by].filter(Boolean);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const postings = participants.flatMap((userId) => ([
      { accountKey: `challenge-escrow:${challengeId}`, walletUserId: userId, direction: 'debit', amount: challenge.stake_stars },
      { accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: challenge.stake_stars },
    ]));
    await postStarsTransaction(client, {
      eventKey: `test-cleanup:t009:${challengeId}`,
      eventType: 'stake_release',
      subjectUserId: challenge.created_by,
      challengeId,
      postings,
    });
    if (challenge.status === 'open') {
      await client.query("UPDATE challenges SET status = 'cancelled' WHERE id = $1", [challengeId]);
    } else if (challenge.status === 'matched') {
      await client.query("UPDATE challenges SET starts_at=now()+interval '1 hour', ends_at=now()+interval '2 hours' WHERE id=$1", [challengeId]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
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

test('acceptance is atomic, single-winner, retry-safe, and race-safe with cancellation and wallet spends', async () => {
  const [creator, first, second] = users;

  const selfChallenge = await publish(creator);
  assert.equal((await fetch(`${baseUrl}/api/challenges/${selfChallenge.id}/accept`, { method: 'POST' })).status, 401);
  const selfAccept = await accept(creator, selfChallenge.id);
  assert.equal(selfAccept.status, 409);
  assert.match((await selfAccept.json()).error, /propio reto/);
  assert.deepEqual(await wallet(creator), { available: '450', reserved: '50' });
  assert.deepEqual(await wallet(first), { available: '500', reserved: '0' });
  const { rows: selfEvents } = await pool.query(`
    SELECT count(*)::int AS count FROM stars_ledger_transactions
    WHERE event_key = $1
  `, [`challenge-opponent-reservation:${selfChallenge.id}`]);
  assert.equal(selfEvents[0].count, 0);
  assert.equal((await cancel(creator, selfChallenge.id)).status, 200);

  const contested = await publish(creator, 100);
  const competing = await Promise.all([accept(first, contested.id), accept(second, contested.id)]);
  assert.deepEqual(competing.map((response) => response.status).sort(), [201, 409]);
  const { rows: matchRows } = await pool.query(`
    SELECT status, accepted_by, matched_at FROM challenges WHERE id = $1
  `, [contested.id]);
  assert.equal(matchRows[0].status, 'matched');
  assert.ok(matchRows[0].matched_at);
  const { rows: scheduledRows } = await pool.query(`
    SELECT timing_preset, starts_at, ends_at, evidence_starts_at
    FROM challenges WHERE id = $1
  `, [contested.id]);
  // A matched duel runs for a day, so both players have a real day to do it.
  assert.equal(new Date(scheduledRows[0].ends_at).getTime() - new Date(scheduledRows[0].starts_at).getTime(), 24 * 60 * 60 * 1000);
  assert.equal(scheduledRows[0].timing_preset, 'immediate');
  const winner = matchRows[0].accepted_by === first.user.id ? first : second;
  const loser = winner === first ? second : first;
  const retry = await accept(winner, contested.id);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).alreadyAccepted, true);
  assert.deepEqual(await wallet(winner), { available: '400', reserved: '100' });
  assert.deepEqual(await wallet(loser), { available: '500', reserved: '0' });
  const { rows: opponentEvents } = await pool.query(`
    SELECT count(*)::int AS count FROM stars_ledger_transactions
    WHERE event_key = $1
  `, [`challenge-opponent-reservation:${contested.id}`]);
  assert.equal(opponentEvents[0].count, 1);
  await cleanupChallenge(contested.id);

  const parallelOne = await publish(creator, 500);
  const parallelTwo = await publish(second, 500);
  const [spendOne, spendTwo] = await Promise.all([
    accept(first, parallelOne.id),
    accept(first, parallelTwo.id),
  ]);
  assert.deepEqual([spendOne.status, spendTwo.status].sort(), [201, 409]);
  assert.deepEqual(await wallet(first), { available: '0', reserved: '500' });

  await cleanupChallenge(parallelOne.id);
  await cleanupChallenge(parallelTwo.id);

  const fullBalance = await publish(creator, 500);
  assert.equal((await accept(first, fullBalance.id)).status, 201);
  assert.deepEqual(await wallet(first), { available: '0', reserved: '500' });
  const insufficient = await publish(second, 500);
  const insufficientResponse = await accept(first, insufficient.id);
  assert.equal(insufficientResponse.status, 409);
  assert.match((await insufficientResponse.json()).error, /suficientes Stars/);
  assert.deepEqual(await wallet(first), { available: '0', reserved: '500' });
  const { rows: stillOpen } = await pool.query(`
    SELECT status, accepted_by FROM challenges WHERE id = $1
  `, [insufficient.id]);
  assert.deepEqual(stillOpen[0], { status: 'open', accepted_by: null });
  await cleanupChallenge(fullBalance.id);
  await cleanupChallenge(insufficient.id);

  const race = await publish(creator, 50);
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
