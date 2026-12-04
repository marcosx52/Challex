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
let owner;
let group;
// Any key the database accepts today. The seeded weekly challenge keeps a valid
// one through every migration, so this works before and after the three
// categories (#17) without naming a key.
let category;

async function signUp(label) {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      displayName: label,
      email: `stake-${randomUUID()}@integration.test`,
      password: 'test-only-password-2026',
      adultConfirmed: true,
    }),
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

function publish(details = {}) {
  return call(owner, 'POST', '/api/challenges', {
    title: `Reto con premio ${randomUUID().slice(0, 6)}`,
    description: 'Un reto para probar el premio simbólico.',
    category,
    timingPreset: 'immediate',
    creatorTimezone: 'America/Argentina/Buenos_Aires',
    ...details,
  });
}

async function detailOf(id) {
  const response = await call(owner, 'GET', `/api/challenges/${id}`);
  assert.equal(response.status, 200);
  return response.json();
}

before(async () => {
  ({ rows: [{ category }] } = await pool.query(
    "SELECT category FROM challenges WHERE slug = 'weekly-30-pushups-60-seconds'",
  ));
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  owner = await signUp('Premio Dueño');
  const response = await call(owner, 'POST', '/api/groups', { name: `Premios ${randomUUID().slice(0, 4)}` });
  assert.equal(response.status, 201);
  group = await response.json();
});

after(async () => {
  await deleteTestUsers(pool, created);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('a group challenge with a stake stores it trimmed and returns it in the detail', async () => {
  const response = await publish({ groupId: group.id, stakeText: '  el que pierde paga los helados  ' });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.stakeText, 'el que pierde paga los helados');
  assert.equal((await detailOf(body.id)).stakeText, 'el que pierde paga los helados');
  const { rows } = await pool.query('SELECT stake_text, stake_stars FROM challenges WHERE id = $1', [body.id]);
  assert.equal(rows[0].stake_text, 'el que pierde paga los helados');
  assert.equal(rows[0].stake_stars, 0, 'the symbolic stake never touches the Stars column');
});

test('a group challenge without a stake returns null', async () => {
  const body = await (await publish({ groupId: group.id })).json();
  assert.equal(body.stakeText, null);
  assert.equal((await detailOf(body.id)).stakeText, null);
});

test('a whitespace-only stake counts as no stake and is stored as NULL', async () => {
  for (const stakeText of ['', '   ', '\n\t ']) {
    const response = await publish({ groupId: group.id, stakeText });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.stakeText, null);
    const { rows } = await pool.query('SELECT stake_text FROM challenges WHERE id = $1', [body.id]);
    assert.equal(rows[0].stake_text, null);
  }
});

test('80 characters pass and 81 are rejected in Spanish; emojis count as one', async () => {
  assert.equal((await publish({ groupId: group.id, stakeText: 'a'.repeat(80) })).status, 201);
  assert.equal((await publish({ groupId: group.id, stakeText: '🍦'.repeat(80) })).status, 201);
  const tooLong = await publish({ groupId: group.id, stakeText: 'a'.repeat(81) });
  assert.equal(tooLong.status, 400);
  assert.equal((await tooLong.json()).error, 'El premio puede tener hasta 80 caracteres.');
  assert.equal((await publish({ groupId: group.id, stakeText: '🍦'.repeat(81) })).status, 400);
  // Trimming happens first: 80 characters plus outer spaces are fine.
  assert.equal((await publish({ groupId: group.id, stakeText: ` ${'a'.repeat(80)} ` })).status, 201);
});

test('a stake that is not text is rejected', async () => {
  const response = await publish({ groupId: group.id, stakeText: 42 });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /premio/i);
});

test('a stake is one line of plain text: control characters, line breaks and direction overrides are refused', async () => {
  for (const stakeText of ['helados\u0000', 'el que pierde\npaga', 'línea\u2028otra', 'paga \u202Eselodaleh', 'roto \uD83D', '\uDC00suelto', 'párrafo\u2029otro', 'aisla \u2066do', 'incrusta \u202Ado']) {
    const response = await publish({ groupId: group.id, stakeText });
    assert.equal(response.status, 400, JSON.stringify(stakeText));
    assert.equal((await response.json()).error, 'El premio tiene que ser una sola línea de texto común.');
  }
  // Emoji sequences joined with ZWJ are ordinary text.
  assert.equal((await publish({ groupId: group.id, stakeText: 'pagan los 👨‍👩‍👧 helados' })).status, 201);
});

test('a non-group challenge cannot carry a stake, but an empty one is fine', async () => {
  const rejected = await publish({ stakeText: 'los helados' });
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /grupo/i);
  const empty = await publish({ stakeText: '   ' });
  assert.equal(empty.status, 201);
  assert.equal((await empty.json()).stakeText, null);
});
