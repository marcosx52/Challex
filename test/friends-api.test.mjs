import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// Pin the database before importing the server, exactly as the other API tests do.
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { deleteTestUsers } = await import('./helpers/cleanup.js');

let server;
let baseUrl;
const created = [];

/**
 * A small fixed cast instead of a fresh signup per test. The auth limiter allows
 * 20 registrations per IP per quarter hour, so signing up 30 users would fail
 * for a reason that has nothing to do with friendships. Each test therefore
 * resets the pairs it uses back to "strangers, nothing pending".
 */
let cast = [];

async function signUp(label) {
  const email = `friends-${randomUUID()}@integration.test`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: label, email, password: 'test-only-password-2026', adultConfirmed: true }),
  });
  assert.equal(response.status, 201);
  const session = await response.json();
  created.push(session.user.id);
  return {
    id: session.user.id,
    displayName: session.user.displayName,
    headers: { Authorization: `Bearer ${session.token}` },
  };
}

const CAST_SIZE = 8;

/** Hands out distinct users. Every test starts by calling resetCast(). */
function person(index) {
  return cast[index % cast.length];
}

function pair(indexA, indexB) {
  const a = person(indexA);
  const b = person(indexB);
  assert.notEqual(a.id, b.id, 'a friendship test needs two different people');
  return [a, b];
}

/** Puts the whole cast back to strangers: no edge, no request, no block. */
async function resetCast() {
  await pool.query(`
    DELETE FROM friend_requests
     WHERE requester_id IN (SELECT id FROM users WHERE email LIKE 'friends-%')
        OR addressee_id IN (SELECT id FROM users WHERE email LIKE 'friends-%')
  `);
  await pool.query(`
    DELETE FROM friendships
     WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'friends-%')
        OR friend_id IN (SELECT id FROM users WHERE email LIKE 'friends-%')
  `);
  await pool.query(`
    DELETE FROM user_blocks
     WHERE blocker_id IN (SELECT id FROM users WHERE email LIKE 'friends-%')
        OR blocked_id IN (SELECT id FROM users WHERE email LIKE 'friends-%')
  `);
}

before(async () => {
  await pool.query('SELECT 1');
  const { rows } = await pool.query(
    'SELECT id FROM users WHERE email LIKE ANY($1)',
    [['friends-%']],
  );
  await deleteTestUsers(pool, rows.map((row) => row.id));
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  for (let index = 0; index < CAST_SIZE; index += 1) {
    cast.push(await signUp(`Friends ${index}`));
  }
});

after(async () => {
  await deleteTestUsers(pool, created);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

const post = (user, route) => fetch(`${baseUrl}${route}`, { method: 'POST', headers: user.headers });
const del = (user, route) => fetch(`${baseUrl}${route}`, { method: 'DELETE', headers: user.headers });
const get = (user, route) => fetch(`${baseUrl}${route}`, { headers: user.headers });

function sendRequest(requester, addressee) {
  return fetch(`${baseUrl}/api/friends/requests`, {
    method: 'POST',
    headers: { ...requester.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: addressee.id }),
  });
}

async function requestIdBetween(requester, addressee) {
  const sent = await sendRequest(requester, addressee);
  assert.equal(sent.status, 201);
  return (await sent.json()).id;
}

async function becomeFriends(requester, addressee) {
  const id = await requestIdBetween(requester, addressee);
  const accepted = await post(addressee, `/api/friends/requests/${id}/accept`);
  assert.equal(accepted.status, 200);
  return id;
}

test('every friend route requires a session', async () => {
  for (const route of ['/api/friends', '/api/friends/requests', `/api/friends/${randomUUID()}`]) {
    assert.equal((await fetch(`${baseUrl}${route}`)).status, 401, route);
  }
});

test('a friendship needs both people to agree', async () => {
  await resetCast();
  const [ana, beto] = pair(0, 1);

  const id = await requestIdBetween(ana, beto);

  // Until Beto answers, they are not friends.
  const beforeAccept = await (await get(ana, '/api/friends')).json();
  assert.deepEqual(beforeAccept.friends, [], 'no edge exists before the acceptance');
  assert.equal(beforeAccept.incoming.length, 0);
  assert.equal(beforeAccept.outgoing.length, 1);
  assert.equal(beforeAccept.outgoing[0].otherUserId, beto.id);

  const accepted = await post(beto, `/api/friends/requests/${id}/accept`);
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { status: 'friends', friendId: ana.id });

  // Now both sides see each other, with the inviter recorded.
  const anaView = await (await get(ana, '/api/friends')).json();
  assert.equal(anaView.friends.length, 1);
  assert.equal(anaView.friends[0].userId, beto.id);
  assert.equal(anaView.friends[0].invitedByMe, true);

  const betoView = await (await get(beto, '/api/friends')).json();
  assert.equal(betoView.friends[0].userId, ana.id);
  assert.equal(betoView.friends[0].invitedByMe, false, 'the invitee did not send the request');
});

test('a request cannot be answered twice, and only by its addressee', async () => {
  await resetCast();
  const [ana, beto] = pair(2, 3);
  const cara = person(4);
  const id = await requestIdBetween(ana, beto);

  const stranger = await post(cara, `/api/friends/requests/${id}/accept`);
  assert.equal(stranger.status, 404, 'a third party cannot answer someone else\'s request');

  assert.equal((await post(beto, `/api/friends/requests/${id}/accept`)).status, 200);
  const second = await post(beto, `/api/friends/requests/${id}/accept`);
  assert.equal(second.status, 409, 'the same request cannot be accepted twice');
});

test('declining leaves no edge and does not close the door forever', async () => {
  await resetCast();
  const [ana, beto] = pair(4, 5);
  const id = await requestIdBetween(ana, beto);

  assert.equal((await post(beto, `/api/friends/requests/${id}/decline`)).status, 200);
  assert.deepEqual((await (await get(ana, '/api/friends')).json()).friends, []);

  const retry = await sendRequest(ana, beto);
  assert.equal(retry.status, 201, 'a declined request can be retried');
});

test('a duplicate or reversed request is refused while one is pending', async () => {
  await resetCast();
  const [ana, beto] = pair(6, 7);
  await requestIdBetween(ana, beto);

  const sameDirection = await sendRequest(ana, beto);
  assert.equal(sameDirection.status, 409);

  const reversed = await sendRequest(beto, ana);
  assert.equal(reversed.status, 409, 'the other side cannot queue a second request');
});

test('nobody can be their own friend, and a missing user is reported', async () => {
  await resetCast();
  const ana = person(0);

  const self = await sendRequest(ana, ana);
  assert.equal(self.status, 400);

  const missing = await fetch(`${baseUrl}/api/friends/requests`, {
    method: 'POST', headers: { ...ana.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: randomUUID() }),
  });
  assert.equal(missing.status, 404);
});

test('a friend profile is visible to friends and to nobody else', async () => {
  await resetCast();
  const [ana, beto] = pair(0, 1);
  const cara = person(5);
  await becomeFriends(ana, beto);

  const asFriend = await get(ana, `/api/friends/${beto.id}`);
  assert.equal(asFriend.status, 200);
  const profile = await asFriend.json();
  assert.equal(profile.user.displayName, beto.displayName);
  assert.equal(typeof profile.progression.level, 'number');
  assert.ok(Array.isArray(profile.badges));
  assert.ok(Array.isArray(profile.challenges));

  const asStranger = await get(cara, `/api/friends/${beto.id}`);
  assert.equal(asStranger.status, 403, 'a stranger cannot read the profile');
  assert.match((await asStranger.json()).error, /amigos/);
});

test('a friend profile never exposes duel history or a Stars balance', async () => {
  await resetCast();
  const [ana, beto] = pair(4, 5);
  await becomeFriends(ana, beto);

  const serialised = await (await get(ana, `/api/friends/${beto.id}`)).text();
  assert.equal(serialised.includes('availableStars'), false, 'no spendable balance is exposed');
  assert.equal(serialised.includes('history'), false, 'duel history is not part of a friend profile');
  assert.equal(serialised.includes('settlementEventKey'), false);
});

test('blocking removes the friendship and refuses requests in both directions', async () => {
  await resetCast();
  const [ana, beto] = pair(6, 7);
  await becomeFriends(ana, beto);
  assert.equal((await (await get(ana, '/api/friends')).json()).friends.length, 1);

  assert.equal((await post(ana, `/api/friends/${beto.id}/block`)).status, 200);
  assert.deepEqual((await (await get(ana, '/api/friends')).json()).friends, [], 'the edge is gone');

  assert.equal((await sendRequest(ana, beto)).status, 403);
  assert.equal(
    (await sendRequest(beto, ana)).status,
    403,
    'a block cannot be routed around from the other side',
  );
  assert.equal((await get(beto, `/api/friends/${ana.id}`)).status, 403);
});

test('a block also cancels a request that was already in flight', async () => {
  await resetCast();
  const [ana, beto] = pair(0, 1);
  const id = await requestIdBetween(ana, beto);

  await post(ana, `/api/friends/${beto.id}/block`);

  // The block cancels the request outright, so the acceptance is refused as
  // already answered and no friendship can be created out of it.
  assert.equal((await post(beto, `/api/friends/requests/${id}/accept`)).status, 409);
  const view = await (await get(beto, '/api/friends')).json();
  assert.deepEqual(view.friends, [], 'no edge was created');
  assert.deepEqual(view.incoming, [], 'and no request is left open');
});

test('unblocking restores the possibility, but not the friendship', async () => {
  await resetCast();
  const [ana, beto] = pair(2, 3);

  await post(ana, `/api/friends/${beto.id}/block`);
  assert.equal((await post(ana, `/api/friends/${beto.id}/unblock`)).status, 200);

  assert.equal((await sendRequest(ana, beto)).status, 201, 'after unblocking a fresh request is possible');
  assert.deepEqual((await (await get(ana, '/api/friends')).json()).friends, [], 'but no edge was restored');
});

test('removing a friend drops the edge and the profile at once', async () => {
  await resetCast();
  const [ana, beto] = pair(4, 5);
  await becomeFriends(ana, beto);

  assert.equal((await del(ana, `/api/friends/${beto.id}`)).status, 200);
  assert.deepEqual((await (await get(ana, '/api/friends')).json()).friends, []);
  assert.deepEqual((await (await get(beto, '/api/friends')).json()).friends, [], 'both sides lose the edge');
  assert.equal((await get(ana, `/api/friends/${beto.id}`)).status, 403);

  assert.equal((await del(ana, `/api/friends/${beto.id}`)).status, 404, 'removing a non-friend is reported');
});

test('the Amigos leaderboard now exists and only lists real friends', async () => {
  await resetCast();
  const [ana, beto] = pair(6, 7);
  const cara = person(3);
  await becomeFriends(ana, beto);

  const board = await (await get(ana, '/api/leaderboard?scope=amigos')).json();
  assert.equal(board.scope, 'amigos');
  assert.ok(board.availableScopes.includes('amigos'), 'the scope is now advertised');

  const ids = board.entries.map((entry) => entry.userId);
  assert.ok(ids.includes(beto.id), 'a friend appears');
  assert.equal(ids.includes(cara.id), false, 'a non-friend never appears');
  assert.equal(ids.includes(ana.id), false, 'the viewer is not on their own friends board');

  // A friend with no XP still counts as a friend, at zero.
  const entry = board.entries.find((row) => row.userId === beto.id);
  assert.equal(entry.totalXp, 0);
  assert.equal(entry.level, 1);
});

test('the invitation bonus pays the inviter once the invitee completes a challenge', async () => {
  await resetCast();
  const [inviter, invitee] = pair(0, 1);
  await becomeFriends(inviter, invitee);

  // The inviter has published nothing, so the bonus is not due yet.
  assert.equal((await (await get(inviter, '/api/progression')).json()).totalXp, 0);

  const published = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { ...inviter.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `Friends duel ${randomUUID().slice(0, 6)}`,
      description: 'Duelo para probar el bonus por invitación.',
      category: 'fitness',
      stakeStars: 50,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  const challenge = await published.json();

  assert.equal((await post(invitee, `/api/challenges/${challenge.id}/accept`)).status, 201);

  await pool.query(
    "UPDATE challenges SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' WHERE id = $1",
    [challenge.id],
  );
  assert.equal((await post(inviter, `/api/challenges/${challenge.id}/settle`)).status, 200);

  // The settle dispatch awards the participants and qualifies the invitation.
  let total = 0;
  for (let attempt = 0; attempt < 400; attempt += 1) {
    total = (await (await get(inviter, '/api/progression')).json()).totalXp;
    if (total >= 85) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  const debug = await pool.query(
    `SELECT reason, award_key, amount FROM xp_awards WHERE user_id = $1 ORDER BY created_at`,
    [inviter.id],
  );
  console.error('DEBUG inviter awards', JSON.stringify(debug.rows));
  console.error('DEBUG invitee id', invitee.id, 'inviter id', inviter.id);
  // 25 for publishing + 10 for taking part in the duel + 50 for the invite.
  assert.equal(total, 85, 'the inviter earned 25 + 10 for the duel and 50 for the invite');

  const journal = await pool.query(
    `SELECT count(*)::int AS n FROM xp_awards
      WHERE user_id = $1 AND reason = 'invite_qualified'`,
    [inviter.id],
  );
  assert.equal(journal.rows[0].n, 1, 'the bonus is awarded exactly once');

  // The inviter is not paid for their own edge: only the person who was
  // invited qualifies, and the inviter gets the reward for having invited them.
  const keys = await pool.query(
    `SELECT award_key FROM xp_awards
      WHERE user_id = $1 AND reason = 'invite_qualified'`,
    [inviter.id],
  );
  assert.equal(
    keys.rows[0].award_key,
    `${inviter.id}:invite_qualified:${invitee.id}`,
    'the bonus is keyed to the person who was invited, not to the inviter',
  );
});

test('a user who was not invited earns no invitation bonus', async () => {
  await resetCast();
  const [ana, bebo] = pair(2, 3);

  const published = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { ...ana.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `Solo duel ${randomUUID().slice(0, 6)}`,
      description: 'Duelo entre dos personas que no son amigas.',
      category: 'fitness',
      stakeStars: 50,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  const challenge = await published.json();
  assert.equal((await post(bebo, `/api/challenges/${challenge.id}/accept`)).status, 201);
  await pool.query(
    "UPDATE challenges SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' WHERE id = $1",
    [challenge.id],
  );
  assert.equal((await post(ana, `/api/challenges/${challenge.id}/settle`)).status, 200);

  await new Promise((resolve) => setTimeout(resolve, 1000));

  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM xp_awards WHERE reason = $1 AND user_id IN ($2, $3)',
    ['invite_qualified', ana.id, bebo.id],
  );
  assert.equal(rows[0].n, 0, 'duelling a stranger earns no invitation bonus');
});
