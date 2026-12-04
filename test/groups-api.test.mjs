import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// Pin the database before importing the server, exactly as the other API tests do.
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { deleteTestUsers } = await import('./helpers/cleanup.js');
const { GROUP_LIMITS, normalizeInviteCode } = await import('../server/groups.mjs');

let server;
let baseUrl;
const created = [];
let cast = [];

async function signUp(label) {
  const email = `groups-${randomUUID()}@integration.test`;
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

async function newGroup(owner, name = `Los pibes ${randomUUID().slice(0, 4)}`) {
  const response = await call(owner, 'POST', '/api/groups', { name });
  assert.equal(response.status, 201);
  return response.json();
}

async function publishTo(user, groupId) {
  return call(user, 'POST', '/api/challenges', {
    title: `Reto de grupo ${randomUUID().slice(0, 6)}`,
    description: 'Un reto que solo ve el grupo.',
    category: 'fitness',
    timingPreset: 'immediate',
    creatorTimezone: 'America/Argentina/Buenos_Aires',
    ...(groupId ? { groupId } : {}),
  });
}

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  cast = [];
  for (let index = 0; index < 5; index += 1) cast.push(await signUp(`Grupo ${index}`));
});

after(async () => {
  await deleteTestUsers(pool, created);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('every group route requires a session', async () => {
  assert.equal((await call(null, 'GET', '/api/groups')).status, 401);
  assert.equal((await call(null, 'POST', '/api/groups', { name: 'Sin sesión' })).status, 401);
  assert.equal((await call(null, 'GET', '/api/invites/ABCDEFGH')).status, 401);
});

test('creating a group makes you its owner and gives it an invite code', async () => {
  const [owner] = cast;
  assert.equal((await call(owner, 'POST', '/api/groups', { name: 'ab' })).status, 400, 'too short');
  const group = await newGroup(owner, '  Fútbol   del martes ');
  assert.equal(group.name, 'Fútbol del martes', 'spaces are tidied');
  assert.equal(group.viewerRole, 'owner');
  assert.ok(normalizeInviteCode(group.inviteCode), 'an 8-character code');
  assert.deepEqual(group.members.map((member) => member.userId), [owner.id]);

  const mine = await (await call(owner, 'GET', '/api/groups')).json();
  assert.ok(mine.items.some((item) => item.id === group.id && item.memberCount === 1));
});

test('the invite link is the only way in, and it shows only the name and size', async () => {
  const [owner, friend, stranger] = cast;
  const group = await newGroup(owner);

  // A stranger cannot read the group by id: it does not exist for them.
  assert.equal((await call(stranger, 'GET', `/api/groups/${group.id}`)).status, 404);

  const preview = await (await call(friend, 'GET', `/api/invites/${group.inviteCode.toLowerCase()}`)).json();
  assert.equal(preview.name, group.name);
  assert.equal(preview.memberCount, 1);
  assert.equal(preview.alreadyMember, false);
  assert.equal('members' in preview, false, 'no member list before joining');
  assert.equal('inviteCode' in preview, false);

  const joined = await call(friend, 'POST', `/api/invites/${group.inviteCode}/join`);
  assert.equal(joined.status, 201);
  const again = await call(friend, 'POST', `/api/invites/${group.inviteCode}/join`);
  assert.equal(again.status, 200, 'joining twice is harmless');
  assert.equal((await again.json()).alreadyMember, true);

  const detail = await (await call(friend, 'GET', `/api/groups/${group.id}`)).json();
  assert.equal(detail.members.length, 2);
  assert.equal((await call(friend, 'POST', '/api/invites/ZZZZZZZZ/join')).status, 404);
});

test('rotating the code closes every old link, and only the owner can do it', async () => {
  const [owner, friend, late] = cast;
  const group = await newGroup(owner);
  assert.equal((await call(friend, 'POST', `/api/invites/${group.inviteCode}/join`)).status, 201);
  assert.equal((await call(friend, 'POST', `/api/groups/${group.id}/invite/rotate`)).status, 403);

  const rotated = await (await call(owner, 'POST', `/api/groups/${group.id}/invite/rotate`)).json();
  assert.notEqual(rotated.inviteCode, group.inviteCode);
  assert.equal((await call(late, 'POST', `/api/invites/${group.inviteCode}/join`)).status, 404, 'the old link is dead');
  assert.equal((await call(late, 'POST', `/api/invites/${rotated.inviteCode}/join`)).status, 201);
});

test('a group is capped, and a blocked person cannot join it', async () => {
  const [owner, friend, blocked] = cast;
  const group = await newGroup(owner);
  assert.equal((await call(friend, 'POST', `/api/invites/${group.inviteCode}/join`)).status, 201);
  assert.equal((await call(friend, 'POST', `/api/friends/${blocked.id}/block`)).status < 300, true);
  const refused = await call(blocked, 'POST', `/api/invites/${group.inviteCode}/join`);
  assert.equal(refused.status, 403);
  await call(friend, 'POST', `/api/friends/${blocked.id}/unblock`);

  // Fill it up directly, then the next person is turned away.
  const full = await newGroup(owner);
  const { rows } = await pool.query(
    "SELECT id FROM users WHERE id <> $1 AND email LIKE '%@integration.test' LIMIT $2",
    [owner.id, GROUP_LIMITS.maxMembers - 1],
  );
  assert.equal(rows.length, GROUP_LIMITS.maxMembers - 1, 'enough fixture users exist to fill a group');
  for (const row of rows) {
    await pool.query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)', [full.id, row.id]);
  }
  const outsider = await signUp('Grupo lleno');
  assert.equal((await call(outsider, 'POST', `/api/invites/${full.inviteCode}/join`)).status, 409);
  await pool.query('DELETE FROM group_members WHERE group_id = $1 AND role <> $2', [full.id, 'owner']);
});

test('a group challenge exists only for the group', async () => {
  const [owner, friend, stranger] = cast;
  const group = await newGroup(owner);
  assert.equal((await call(friend, 'POST', `/api/invites/${group.inviteCode}/join`)).status, 201);

  assert.equal((await publishTo(stranger, group.id)).status, 403, 'only members can throw a challenge to the group');
  const published = await publishTo(owner, group.id);
  assert.equal(published.status, 201);
  const challenge = await published.json();
  assert.equal(challenge.groupId, group.id);

  // Not in the public list, not readable and not acceptable from outside.
  const open = await (await call(stranger, 'GET', '/api/challenges')).json();
  assert.equal(open.items.some((item) => item.id === challenge.id), false);
  assert.equal((await call(stranger, 'GET', `/api/challenges/${challenge.id}`)).status, 404);
  assert.equal((await call(stranger, 'POST', `/api/challenges/${challenge.id}/accept`)).status, 404);

  // Inside the group it is there, and a member can accept it.
  const detail = await (await call(friend, 'GET', `/api/challenges/${challenge.id}`)).json();
  assert.equal(detail.groupName, group.name);
  const list = await (await call(friend, 'GET', `/api/groups/${group.id}/challenges`)).json();
  assert.ok(list.items.some((item) => item.id === challenge.id));
  assert.equal((await call(stranger, 'GET', `/api/groups/${group.id}/challenges`)).status, 404);
  assert.equal((await call(friend, 'POST', `/api/challenges/${challenge.id}/accept`)).status, 201);
  await pool.query("UPDATE challenges SET starts_at=now()+interval '1 hour', ends_at=now()+interval '2 hours' WHERE id=$1", [challenge.id]);
});

test('leaving hands the group to the oldest member', async () => {
  const [owner, friend] = cast;
  const group = await newGroup(owner);
  assert.equal((await call(friend, 'POST', `/api/invites/${group.inviteCode}/join`)).status, 201);
  assert.equal((await call(owner, 'POST', `/api/groups/${group.id}/leave`)).status, 200);
  const detail = await (await call(friend, 'GET', `/api/groups/${group.id}`)).json();
  assert.equal(detail.viewerRole, 'owner');
  assert.equal((await call(owner, 'GET', `/api/groups/${group.id}`)).status, 404, 'gone for whoever left');
});
