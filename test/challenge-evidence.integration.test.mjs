import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { chmod, stat } from 'node:fs/promises';
import { app, pool } from '../server/index.mjs';
import { deletePrivateEvidence, getEvidenceMediaDirectory } from '../server/evidence-media.mjs';
import { postStarsTransaction } from '../server/stars-ledger.mjs';
import { purgeExpiredChallengeEvidence } from '../server/challenge-evidence.mjs';

const runId = randomUUID().slice(0, 8);
const fixtures = ['creator', 'opponent', 'voter-a', 'voter-b', 'voter-c'].map((role) => ({
  email: `t010-${role}@integration.test`,
  displayName: `T010 ${role}`,
  adultConfirmed: true,
  password: 'test-only-password-2026',
}));
let server;
let baseUrl;
let users;
let challenge;

async function loginOrRegister(fixture) {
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

function publish(owner, timingPreset = 'immediate') {
  return fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({
      title: `T010-${runId}-${randomUUID().slice(0, 5)}`,
      description: 'Prueba de evidencia, plazos y votos con terminos compartidos.',
      category: 'fitness', timingPreset,
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
}

function authHeaders(user) {
  return { Authorization: `Bearer ${user.token}` };
}

async function accept(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/accept`, {
    method: 'POST', headers: authHeaders(user),
  });
}

async function upload(user, challengeId, payload = Buffer.from([0xff, 0xd8, 0xff, 0x01])) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/evidence`, {
    method: 'POST', headers: { ...authHeaders(user), 'Content-Type': 'image/jpeg' }, body: payload,
  });
}

async function castVote(user, challengeId, evidenceId, isValid) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/evidence/${evidenceId}/votes`, {
    method: 'POST',
    headers: { ...authHeaders(user), 'Content-Type': 'application/json' },
    body: JSON.stringify({ isValid }),
  });
}

async function cleanupChallenge(challengeId) {
  if (!challengeId) return;
  const { rows } = await pool.query(`
    SELECT id, created_by, accepted_by, stake_stars, status, winner_user_id,
      EXISTS (SELECT 1 FROM stars_ledger_transactions release
        WHERE release.challenge_id = challenges.id AND release.event_type = 'stake_release') AS released
    FROM challenges WHERE id = $1
  `, [challengeId]);
  const item = rows[0];
  if (!item) return;
  // Duels hold no Stars any more, so there is no escrow to undo.
  if (Number(item.stake_stars) === 0) return;

  const files = await pool.query(`
    SELECT storage_key FROM challenge_evidence WHERE challenge_id = $1 AND storage_key IS NOT NULL
  `, [challengeId]);
  for (const file of files.rows) await deletePrivateEvidence(file.storage_key);
  await pool.query(`
    UPDATE challenge_evidence SET storage_key = NULL, purged_at = clock_timestamp()
    WHERE challenge_id = $1 AND storage_key IS NOT NULL
  `, [challengeId]);

  if (item.status === 'refunded') return;
  if (item.released) {
    if (item.status === 'matched') {
      await pool.query("UPDATE challenges SET starts_at=now()+interval '1 hour', ends_at=now()+interval '2 hours' WHERE id=$1", [challengeId]);
    }
    return;
  }
  const participants = [item.created_by, item.accepted_by].filter(Boolean);
  const postings = item.status === 'settled'
    ? [
      { accountKey: `user-available:${item.winner_user_id}`, walletUserId: item.winner_user_id, direction: 'debit', amount: item.stake_stars * 2 },
      ...participants.map((userId) => ({
        accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: item.stake_stars,
      })),
    ]
    : participants.flatMap((userId) => ([
      { accountKey: `challenge-escrow:${challengeId}`, walletUserId: userId, direction: 'debit', amount: item.stake_stars },
      { accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: item.stake_stars },
    ]));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await postStarsTransaction(client, {
      eventKey: `test-cleanup:t010:${challengeId}`,
      eventType: item.status === 'settled' ? 'duel_payout' : 'stake_release',
      subjectUserId: item.status === 'settled' ? item.winner_user_id : item.created_by,
      challengeId,
      postings,
    });
    await client.query("UPDATE challenges SET starts_at=now()+interval '1 hour', ends_at=now()+interval '2 hours' WHERE id=$1", [challengeId]);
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
  users = await Promise.all(fixtures.map(loginOrRegister));
  const stale = await pool.query("SELECT id FROM challenges WHERE title LIKE 'T010-%'");
  for (const row of stale.rows) await cleanupChallenge(row.id);
});

after(async () => {
  await cleanupChallenge(challenge?.id);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('evidence submission, private voting window, quorum, and media retention follow the saved schedule', async () => {
  const [creator, opponent, voterA, voterB, voterC] = users;

  for (const [preset, expectedDuration] of [
    // The default duel lasts a day, so somebody can accept it in the morning and
    // still have the evening to do the thing.
    ['immediate', 24 * 60 * 60 * 1000],
    ['daily', 24 * 60 * 60 * 1000],
    ['weekly', 7 * 24 * 60 * 60 * 1000],
  ]) {
    const createdResponse = await publish(creator, preset);
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    const matched = await accept(opponent, created.id);
    assert.equal(matched.status, 201);
    const schedule = await pool.query('SELECT starts_at, ends_at FROM challenges WHERE id=$1', [created.id]);
    assert.equal(new Date(schedule.rows[0].ends_at).getTime() - new Date(schedule.rows[0].starts_at).getTime(), expectedDuration);
    if (preset === 'immediate') challenge = created;
    else await cleanupChallenge(created.id);
  }

  const scheduledResponse = await publish(creator, 'next_hour');
  assert.equal(scheduledResponse.status, 201);
  const scheduled = await scheduledResponse.json();
  const scheduledMatch = await accept(opponent, scheduled.id);
  assert.equal(scheduledMatch.status, 201);
  const persistedSchedule = await pool.query('SELECT starts_at, ends_at, evidence_starts_at FROM challenges WHERE id=$1', [scheduled.id]);
  assert.equal(new Date(persistedSchedule.rows[0].starts_at).getTime(), new Date(persistedSchedule.rows[0].evidence_starts_at).getTime());
  // "next_hour" is the one preset that is still an hour: it waits for the top of
  // the hour and then lasts that long.
  assert.equal(new Date(persistedSchedule.rows[0].ends_at).getTime() - new Date(persistedSchedule.rows[0].starts_at).getTime(), 60 * 60 * 1000);
  await cleanupChallenge(scheduled.id);

  const firstProof = await upload(creator, challenge.id);
  assert.equal(firstProof.status, 201);
  const ownerEvidence = await firstProof.json();
  assert.ok(Date.parse(ownerEvidence.votingClosesAt) > Date.now());
  const fileState = await pool.query('SELECT storage_key, media_type, byte_size, media_delete_after FROM challenge_evidence WHERE id=$1', [ownerEvidence.id]);
  assert.equal(fileState.rows[0].media_type, 'image/jpeg');
  assert.equal(fileState.rows[0].byte_size, 4);
  assert.equal(fileState.rows[0].media_delete_after.getTime(), new Date((await pool.query('SELECT ends_at FROM challenges WHERE id=$1', [challenge.id])).rows[0].ends_at).getTime() + 31 * 24 * 60 * 60 * 1000);
  assert.equal((await stat(getEvidenceMediaDirectory())).mode & 0o077, 0);

  const duplicate = await upload(creator, challenge.id, Buffer.from([0xff, 0xd8, 0xff, 0x02]));
  assert.equal(duplicate.status, 409);
  assert.equal((await upload(voterA, challenge.id)).status, 403);
  assert.equal((await upload(opponent, challenge.id)).status, 201);
  const opponentProof = await pool.query('SELECT id FROM challenge_evidence WHERE challenge_id=$1 AND participant_user_id=$2', [challenge.id, opponent.user.id]);
  const opponentEvidenceId = opponentProof.rows[0].id;

  const mediaWhilePlaying = await fetch(`${baseUrl}/api/challenges/${challenge.id}/evidence/${ownerEvidence.id}/media`, { headers: authHeaders(voterA) });
  assert.equal(mediaWhilePlaying.status, 404);
  await pool.query("UPDATE challenges SET starts_at=now()-interval '2 hours', ends_at=now()-interval '30 minutes' WHERE id=$1", [challenge.id]);
  const participantMedia = await fetch(`${baseUrl}/api/challenges/${challenge.id}/evidence/${ownerEvidence.id}/media`, { headers: authHeaders(opponent) });
  assert.equal(participantMedia.status, 200);
  assert.equal(participantMedia.headers.get('cache-control'), 'private, no-store');
  assert.equal(await participantMedia.text().then((value) => value.length), 4);
  const voterMedia = await fetch(`${baseUrl}/api/challenges/${challenge.id}/evidence/${ownerEvidence.id}/media`, { headers: authHeaders(voterA) });
  assert.equal(voterMedia.status, 200);

  assert.equal((await castVote(creator, challenge.id, ownerEvidence.id, true)).status, 403);
  assert.equal((await castVote(voterA, challenge.id, ownerEvidence.id, true)).status, 201);
  assert.equal((await castVote(voterA, challenge.id, ownerEvidence.id, false)).status, 409);
  const secondVote = await castVote(voterB, challenge.id, ownerEvidence.id, false);
  assert.deepEqual(await secondVote.json(), { voteCount: 2, validCount: 1, quorumReached: false, validated: false });
  const finalVote = await castVote(voterC, challenge.id, ownerEvidence.id, true);
  assert.deepEqual(await finalVote.json(), { voteCount: 3, validCount: 2, quorumReached: true, validated: true });

  await castVote(voterA, challenge.id, opponentEvidenceId, false);
  await castVote(voterB, challenge.id, opponentEvidenceId, true);
  const invalidProof = await castVote(voterC, challenge.id, opponentEvidenceId, false);
  assert.deepEqual(await invalidProof.json(), { voteCount: 3, validCount: 1, quorumReached: true, validated: false });

  await pool.query("UPDATE challenges SET starts_at=now()-interval '26 hours', ends_at=now()-interval '25 hours' WHERE id=$1", [challenge.id]);
  assert.equal((await fetch(`${baseUrl}/api/challenges/${challenge.id}/evidence/${ownerEvidence.id}/media`, { headers: authHeaders(voterA) })).status, 404);
  assert.equal((await castVote(voterA, challenge.id, ownerEvidence.id, true)).status, 409);
  // The purge is global and ordered by date with a batch limit, so leftover
// evidence from other files can fill the batch and leave this one untouched.
  // The assertion is that this evidence gets purged, not that only 50 rows do.
  const purged = await purgeExpiredChallengeEvidence(pool, {
    now: new Date(Date.now() + 32 * 24 * 60 * 60 * 1000),
    limit: 500,
  });
  assert.ok(purged >= 2);
  const purgedRecord = await pool.query('SELECT storage_key, purged_at FROM challenge_evidence WHERE id=$1', [ownerEvidence.id]);
  assert.equal(purgedRecord.rows[0].storage_key, null);
  assert.ok(purgedRecord.rows[0].purged_at);
  await cleanupChallenge(challenge.id);
  challenge = null;
});
