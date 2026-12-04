import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';
import { postStarsTransaction } from '../server/stars-ledger.mjs';
import { settleDueChallenges } from '../server/challenge-settlement.mjs';

const runId = randomUUID().slice(0, 8);
const fixtures = ['creator', 'opponent', 'voter-a', 'voter-b', 'voter-c', 'outsider'].map((role) => ({
  email: `t012-${role}@integration.test`,
  displayName: `T012 ${role}`,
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
    method: 'POST', headers: { 'Content-Type': 'application/json' },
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
      title: `T012-${runId}-${randomUUID().slice(0, 5)}`,
      description: 'Reto de integración para liquidar una apuesta una sola vez.',
      category: 'fitness', timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  assert.equal(response.status, 201);
  const challenge = await response.json();
  challengeIds.add(challenge.id);
  return challenge;
}

function headers(user) {
  return { Authorization: `Bearer ${user.token}` };
}

async function accept(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/accept`, { method: 'POST', headers: headers(user) });
}

async function settle(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/settle`, { method: 'POST', headers: headers(user) });
}

async function submit(user, challengeId) {
  const response = await fetch(`${baseUrl}/api/challenges/${challengeId}/evidence`, {
    method: 'POST', headers: { ...headers(user), 'Content-Type': 'image/jpeg' },
    body: Buffer.from([0xff, 0xd8, 0xff, 0x01]),
  });
  assert.equal(response.status, 201);
  return response.json();
}

async function vote(user, challengeId, evidenceId, isValid = true) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/evidence/${evidenceId}/votes`, {
    method: 'POST',
    headers: { ...headers(user), 'Content-Type': 'application/json' },
    body: JSON.stringify({ isValid }),
  });
}

async function closeChallenge(challengeId) {
  // Past the voting window and the community one, so a tie is reachable.
  await pool.query("UPDATE challenges SET starts_at=now()-interval '50 hours', ends_at=now()-interval '49 hours' WHERE id=$1", [challengeId]);
}

async function openVoting(challengeId) {
  await pool.query("UPDATE challenges SET starts_at=now()-interval '2 hours', ends_at=now()-interval '30 minutes' WHERE id=$1", [challengeId]);
}

async function cleanupChallenge(challengeId) {
  const { rows } = await pool.query(`
    SELECT id, created_by, accepted_by, stake_stars, status, winner_user_id,
           settlement_event_key,
           EXISTS (SELECT 1 FROM stars_ledger_transactions release
             WHERE release.challenge_id = challenges.id AND release.event_type = 'stake_release') AS released
    FROM challenges WHERE id=$1
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge) return;
  // Duels hold no Stars any more: the platform grants rewards and nothing is in
  // escrow, so there is nothing to undo.
  if (Number(challenge.stake_stars) === 0) return;
  if (challenge.status === 'refunded') return;
  if (challenge.released) {
    if (challenge.status === 'matched') {
      await pool.query("UPDATE challenges SET starts_at=now()+interval '1 hour', ends_at=now()+interval '2 hours' WHERE id=$1", [challengeId]);
    }
    return;
  }

  const participants = [challenge.created_by, challenge.accepted_by].filter(Boolean);
  let postings;
  let eventType;
  let subjectUserId = challenge.created_by;
  if (challenge.status === 'settled') {
    postings = [
      { accountKey: `user-available:${challenge.winner_user_id}`, walletUserId: challenge.winner_user_id, direction: 'debit', amount: challenge.stake_stars * 2 },
      ...participants.map((userId) => ({
        accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: challenge.stake_stars,
      })),
    ];
    eventType = 'duel_payout';
    subjectUserId = challenge.winner_user_id;
  } else {
    postings = participants.flatMap((userId) => ([
      { accountKey: `challenge-escrow:${challengeId}`, walletUserId: userId, direction: 'debit', amount: challenge.stake_stars },
      { accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: challenge.stake_stars },
    ]));
    eventType = 'stake_release';
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await postStarsTransaction(client, {
      eventKey: `test-cleanup:t012:${challengeId}`,
      eventType, subjectUserId, challengeId, postings,
    });
    if (challenge.status === 'matched') {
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

async function createMatchedDuel(owner, opponent) {
  const challenge = await publish(owner);
  assert.equal((await accept(opponent, challenge.id)).status, 201);
  return challenge;
}

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  users = await Promise.all(fixtures.map(auth));
  await pool.query(`
    UPDATE challenges challenge
    SET starts_at=now()+interval '1 hour', ends_at=now()+interval '2 hours'
    WHERE challenge.status='matched'
      AND (challenge.title LIKE 'T009-%' OR challenge.title LIKE 'T010-%' OR challenge.title LIKE 'T012-%')
      AND EXISTS (
      SELECT 1 FROM stars_ledger_transactions cleanup
      WHERE cleanup.challenge_id=challenge.id AND cleanup.event_type='stake_release'
    )
  `);
  const stale = await pool.query("SELECT id FROM challenges WHERE title LIKE 'T012-%'");
  for (const row of stale.rows) await cleanupChallenge(row.id);
});

after(async () => {
  for (const challengeId of challengeIds) await cleanupChallenge(challengeId);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('settlement rewards the only validated proof once, grants nothing for an unplayed duel, and is atomic', async () => {
  const [creator, opponent, voterA, voterB, voterC, outsider] = users;
  const creatorStart = Number((await walletState(creator)).available);
  const opponentStart = Number((await walletState(opponent)).available);

  const winnerDuel = await createMatchedDuel(creator, opponent);
  const ownerProof = await submit(creator, winnerDuel.id);
  const notReady = await settle(creator, winnerDuel.id);
  assert.equal(notReady.status, 409);
  assert.equal((await settle(outsider, winnerDuel.id)).status, 403);
  await openVoting(winnerDuel.id);
  for (const voter of [voterA, voterB, voterC]) {
    assert.equal((await vote(voter, winnerDuel.id, ownerProof.id)).status, 201);
  }
  await closeChallenge(winnerDuel.id);

  const [manual, duplicateManual] = await Promise.all([
    settle(creator, winnerDuel.id),
    settle(opponent, winnerDuel.id),
  ]);
  assert.deepEqual([manual.status, duplicateManual.status], [200, 200]);
  assert.deepEqual(await settleDueChallenges(pool, { challengeIds: [winnerDuel.id] }), []);
  const result = await pool.query('SELECT status, winner_user_id, settlement_event_key FROM challenges WHERE id=$1', [winnerDuel.id]);
  assert.equal(result.rows[0].status, 'settled');
  assert.equal(result.rows[0].winner_user_id, creator.user.id);
  assert.equal(result.rows[0].settlement_event_key, `duel-reward:${winnerDuel.id}`);
  const payout = await pool.query("SELECT count(*)::int AS count FROM stars_ledger_transactions WHERE event_key=$1", [result.rows[0].settlement_event_key]);
  assert.equal(payout.rows[0].count, 1, 'the reward is granted exactly once despite two concurrent settles');
  // The platform grants the Stars and nobody pays anybody. The opponent never
  // uploaded, so only the winner earns: 30.
  assert.deepEqual(await walletState(creator), { available: String(creatorStart + 30), reserved: '0' });
  assert.deepEqual(await walletState(opponent), { available: String(opponentStart), reserved: '0' });
  const retry = await settle(opponent, winnerDuel.id);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).alreadySettled, true);
  await cleanupChallenge(winnerDuel.id);

  const absentDuel = await createMatchedDuel(creator, opponent);
  await closeChallenge(absentDuel.id);
  const automaticResults = await settleDueChallenges(pool, { challengeIds: [absentDuel.id] });
  assert.equal(automaticResults.length, 1);
  assert.equal(automaticResults[0].status, 'refunded');
  assert.equal(automaticResults[0].winnerUserId, null);
  assert.equal((await settle(creator, absentDuel.id)).status, 200);
  const absentEvents = await pool.query('SELECT count(*)::int AS count FROM stars_ledger_transactions WHERE challenge_id=$1', [absentDuel.id]);
  assert.equal(absentEvents.rows[0].count, 0, 'a duel nobody played grants nothing');
  await cleanupChallenge(absentDuel.id);

  const bothValidDuel = await createMatchedDuel(creator, opponent);
  const creatorProof = await submit(creator, bothValidDuel.id);
  const opponentProof = await submit(opponent, bothValidDuel.id);
  await openVoting(bothValidDuel.id);
  for (const voter of [voterA, voterB, voterC]) {
    await vote(voter, bothValidDuel.id, creatorProof.id, true);
    await vote(voter, bothValidDuel.id, opponentProof.id, true);
  }
  await closeChallenge(bothValidDuel.id);
  // Everyone approved both proofs: nobody wins on the votes, so it is a tie.
  // Nothing is ever handed out by chance.
  const bothValid = await settle(opponent, bothValidDuel.id);
  const bothValidBody = await bothValid.json();
  assert.equal(bothValidBody.status, 'refunded');
  assert.equal(bothValidBody.basis, 'tie');
  assert.equal(bothValidBody.winnerUserId, null);
  assert.equal(bothValidBody.tied, true);
  await cleanupChallenge(bothValidDuel.id);

  // Only the creator showed up. This used to be "no quorum, refund", which let
  // a rival who never uploaded a proof keep their stake. It is now decided by
  // the absence rule: two votes are irrelevant, because the opponent never
  // played and that is the whole story.
  const oneSidedDuel = await createMatchedDuel(creator, opponent);
  const oneSidedProof = await submit(creator, oneSidedDuel.id);
  await openVoting(oneSidedDuel.id);
  await vote(voterA, oneSidedDuel.id, oneSidedProof.id, true);
  await vote(voterB, oneSidedDuel.id, oneSidedProof.id, true);
  await closeChallenge(oneSidedDuel.id);
  const oneSided = await settle(creator, oneSidedDuel.id);
  assert.equal(oneSided.status, 200);
  const oneSidedBody = await oneSided.json();
  assert.equal(oneSidedBody.status, 'settled');
  assert.equal(oneSidedBody.basis, 'opponent_absent');
  assert.equal(oneSidedBody.winnerUserId, creator.user.id);
  await cleanupChallenge(oneSidedDuel.id);

  const failedDuel = await createMatchedDuel(creator, opponent);
  const failedProof = await submit(creator, failedDuel.id);
  await openVoting(failedDuel.id);
  for (const voter of [voterA, voterB, voterC]) await vote(voter, failedDuel.id, failedProof.id, true);
  await closeChallenge(failedDuel.id);
  await pool.query(`
    CREATE OR REPLACE FUNCTION test_t012_reject_settlement() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.id = '${failedDuel.id}'::uuid AND NEW.status IN ('settled', 'refunded') THEN
        RAISE EXCEPTION 'T012 forced settlement failure' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER test_t012_reject_settlement
    BEFORE UPDATE ON challenges FOR EACH ROW EXECUTE FUNCTION test_t012_reject_settlement();
  `);
  const beforeFailure = { creator: await walletState(creator), opponent: await walletState(opponent) };
  const originalConsoleError = console.error;
  try {
    console.error = () => {};
    assert.equal((await settle(creator, failedDuel.id)).status, 500);
    // The reward rolls back with the failed settlement.
    assert.deepEqual(await walletState(creator), beforeFailure.creator);
    assert.deepEqual(await walletState(opponent), beforeFailure.opponent);
    assert.equal((await pool.query('SELECT status FROM challenges WHERE id=$1', [failedDuel.id])).rows[0].status, 'matched');
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM stars_ledger_transactions WHERE challenge_id=$1 AND event_type IN (\'duel_payout\', \'stake_release\', \'duel_reward\')', [failedDuel.id])).rows[0].count, 0);
  } finally {
    console.error = originalConsoleError;
    await pool.query('DROP TRIGGER IF EXISTS test_t012_reject_settlement ON challenges');
    await pool.query('DROP FUNCTION IF EXISTS test_t012_reject_settlement()');
  }
  await cleanupChallenge(failedDuel.id);
});

async function walletState(user) {
  const { rows } = await pool.query(`
    SELECT available_stars::text AS available, reserved_stars::text AS reserved
    FROM stars_wallets WHERE user_id = $1
  `, [user.user.id]);
  return rows[0];
}
