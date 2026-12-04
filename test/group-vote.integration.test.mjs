import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// Pin the database before importing the server, exactly as the other API tests do.
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { deleteTestUsers } = await import('./helpers/cleanup.js');
const { DUEL_PHASE, duelPhase, duelWindows } = await import('../server/duel-phases.mjs');

/**
 * The group vote.
 *
 * In a group the group is the jury: every member judges every proof but their
 * own, the vote closes 24 hours after the duel, and strangers never see it. There
 * is no public tiebreak, so a level result at 24 hours is a tie.
 */

let server;
let baseUrl;
const created = [];
let cast = [];

async function signUp(label) {
  const email = `group-vote-${randomUUID()}@integration.test`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: label, email, password: 'test-only-password-2026', adultConfirmed: true }),
  });
  assert.equal(response.status, 201);
  const session = await response.json();
  created.push(session.user.id);
  return { id: session.user.id, headers: { Authorization: `Bearer ${session.token}` } };
}

function call(user, method, path, body) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(user?.headers ?? {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function submit(user, challengeId) {
  const response = await fetch(`${baseUrl}/api/challenges/${challengeId}/evidence`, {
    method: 'POST',
    headers: { ...user.headers, 'Content-Type': 'image/jpeg' },
    body: Buffer.from([0xff, 0xd8, 0xff, 0x01]),
  });
  assert.equal(response.status, 201);
  return response.json();
}

const vote = (user, challengeId, evidenceId, isValid) => call(
  user, 'POST', `/api/challenges/${challengeId}/evidence/${evidenceId}/votes`, { isValid },
);

/** A group of four with a matched duel between the first two, both proofs in. */
async function groupDuel() {
  const [ana, beto, cora, dani] = cast;
  const groupResponse = await call(ana, 'POST', '/api/groups', { name: `Jurado ${randomUUID().slice(0, 4)}` });
  assert.equal(groupResponse.status, 201);
  const group = await groupResponse.json();
  for (const member of [beto, cora, dani]) {
    assert.equal((await call(member, 'POST', `/api/invites/${group.inviteCode}/join`)).status, 201);
  }
  const published = await call(ana, 'POST', '/api/challenges', {
    title: `Duelo de grupo ${randomUUID().slice(0, 6)}`,
    description: 'Lo vota el grupo.',
    category: 'fitness',
    timingPreset: 'immediate',
    creatorTimezone: 'America/Argentina/Buenos_Aires',
    groupId: group.id,
  });
  assert.equal(published.status, 201);
  const challenge = await published.json();
  assert.equal((await call(beto, 'POST', `/api/challenges/${challenge.id}/accept`)).status, 201);
  const anaProof = await submit(ana, challenge.id);
  const betoProof = await submit(beto, challenge.id);
  return { group, challenge, anaProof, betoProof };
}

/** The duel ended `hoursAgo` hours ago; votes already cast keep their place in the duel window. */
async function endedHoursAgo(challengeId, hoursAgo) {
  await pool.query(`
    UPDATE challenges
       SET starts_at = now() - make_interval(hours => $2::int + 1),
           ends_at = now() - make_interval(hours => $2::int)
     WHERE id = $1
  `, [challengeId, hoursAgo]);
  await pool.query(`
    UPDATE challenge_evidence_votes vote SET created_at = c.ends_at + interval '1 hour'
      FROM challenge_evidence evidence, challenges c
     WHERE vote.evidence_id = evidence.id AND evidence.challenge_id = c.id AND c.id = $1
  `, [challengeId]);
}

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  cast = [];
  for (const name of ['Ana', 'Beto', 'Cora', 'Dani', 'Extraño']) cast.push(await signUp(`Voto ${name}`));
});

after(async () => {
  await deleteTestUsers(pool, created);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('a group duel has no community round', () => {
  const endsAt = new Date('2026-12-01T12:00:00Z');
  const group = duelWindows(endsAt, { group: true });
  assert.equal(group.tiebreakClosesAt, group.votingClosesAt);
  const at25h = endsAt.getTime() + 25 * 3_600_000;
  assert.equal(duelPhase(endsAt, at25h, { group: true }), DUEL_PHASE.final);
  assert.equal(duelPhase(endsAt, at25h), DUEL_PHASE.tiebreak, 'an open duel still has its community round');
});

test('every member judges every proof but their own, and strangers cannot', async () => {
  const [ana, beto, cora, dani, stranger] = cast;
  const { challenge, anaProof, betoProof } = await groupDuel();
  await endedHoursAgo(challenge.id, 1);

  // The jury can open the duel itself, not only its proofs; a stranger cannot.
  assert.equal((await call(cora, 'GET', `/api/challenges/${challenge.id}`)).status, 200);
  assert.equal((await call(stranger, 'GET', `/api/challenges/${challenge.id}`)).status, 404);

  const forCora = await (await call(cora, 'GET', `/api/challenges/${challenge.id}/evidence`)).json();
  assert.equal(forCora.groupVote, true);
  assert.deepEqual(forCora.evidence.map((item) => item.canVote), [true, true]);
  assert.deepEqual(forCora.evidence.map((item) => item.eligibleVoters), [3, 3]);

  // A player judges the rival's proof, never their own.
  const forBeto = await (await call(beto, 'GET', `/api/challenges/${challenge.id}/evidence`)).json();
  const betoView = Object.fromEntries(forBeto.evidence.map((item) => [item.id, item.canVote]));
  assert.equal(betoView[anaProof.id], true);
  assert.equal(betoView[betoProof.id], false);
  assert.equal((await vote(beto, challenge.id, betoProof.id, true)).status, 403);

  // Outside the group it does not exist.
  assert.equal((await call(stranger, 'GET', `/api/challenges/${challenge.id}/evidence`)).status, 404);
  assert.notEqual((await vote(stranger, challenge.id, anaProof.id, true)).status, 201);

  // Ana's proof convinces the group, Beto's does not.
  for (const judge of [beto, cora, dani]) assert.equal((await vote(judge, challenge.id, anaProof.id, true)).status, 201);
  for (const judge of [ana, cora, dani]) assert.equal((await vote(judge, challenge.id, betoProof.id, false)).status, 201);

  // Still inside the 24 hours: nothing to settle yet.
  assert.equal((await call(ana, 'POST', `/api/challenges/${challenge.id}/settle`)).status, 409);

  // At 25 hours the group's vote is final. No public round in between.
  await endedHoursAgo(challenge.id, 25);
  assert.equal((await vote(cora, challenge.id, anaProof.id, true)).status, 409, 'the vote closed at 24 hours');
  const settled = await call(ana, 'POST', `/api/challenges/${challenge.id}/settle`);
  assert.equal(settled.status, 200);
  const result = await settled.json();
  assert.equal(result.status, 'settled');
  assert.equal(result.winnerUserId, ana.id);
  assert.equal(result.basis, 'judged');
  assert.equal((await call(dani, 'GET', `/api/challenges/${challenge.id}`)).status, 200, 'the group sees the result');
});

test('a level group vote is a tie at 24 hours, and never reaches the public tiebreaks', async () => {
  const [ana, , cora] = cast;
  const { challenge, anaProof, betoProof } = await groupDuel();
  await endedHoursAgo(challenge.id, 1);
  assert.equal((await vote(cora, challenge.id, anaProof.id, true)).status, 201);
  assert.equal((await vote(cora, challenge.id, betoProof.id, true)).status, 201);

  await endedHoursAgo(challenge.id, 25);
  const feed = await (await call(cora, 'GET', `/api/tiebreaks?challengeId=${challenge.id}`)).json();
  assert.equal(feed.items.length, 0, 'a private duel never goes to strangers');

  const settled = await call(ana, 'POST', `/api/challenges/${challenge.id}/settle`);
  assert.equal(settled.status, 200);
  const result = await settled.json();
  assert.equal(result.status, 'refunded');
  assert.equal(result.tied, true);
});
