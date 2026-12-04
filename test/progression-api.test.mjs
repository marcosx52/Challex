import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

// Pin the database before importing the server, exactly as the awards test does.
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { deleteTestUsers } = await import('./helpers/cleanup.js');

let server;
let baseUrl;
const created = [];

before(async () => {
  await pool.query('SELECT 1');
  // Fixtures from an interrupted run would change every leaderboard position, so
  // the slate is cleared before the first assertion rather than after the last.
  await purgeLeftoverFixtures();
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

/** Every fixture this file creates uses one of these email prefixes. */
const FIXTURE_PREFIXES = ['prog-api-', 'prog-'];

async function purgeLeftoverFixtures() {
  const { rows } = await pool.query(
    'SELECT id FROM users WHERE email LIKE ANY($1)',
    [FIXTURE_PREFIXES.map((prefix) => `${prefix}%`)],
  );
  await deleteTestUsers(pool, rows.map((row) => row.id));
}

after(async () => {
  // Leaderboard assertions depend on a clean slate: leftover fixtures from a
  // previous run would change every position.
  await deleteTestUsers(pool, created);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function signUp(displayName) {
  const email = `prog-api-${randomUUID()}@integration.test`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName, email, password: 'test-only-password-2026', adultConfirmed: true }),
  });
  assert.equal(response.status, 201);
  const session = await response.json();
  created.push(session.user.id);
  return { headers: { Authorization: `Bearer ${session.token}` }, id: session.user.id };
}

function publish(user, stakeStars = 50) {
  return fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { ...user.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `ProgAPI ${randomUUID().slice(0, 6)}`,
      description: 'Reto para verificar el endpoint de progresión.',
      category: 'fitness',
      stakeStars,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
}

async function waitForXp(userId, expected, { attempts = 400 } = {}) {
  for (let index = 0; index < attempts; index += 1) {
    const response = await fetch(`${baseUrl}/api/progression`, { headers: authOf(userId) });
    const body = await response.json();
    if (body.totalXp === expected) return body;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`XP never reached ${expected} for ${userId}`);
}

const headersByUser = new Map();
function authOf(userId) {
  return headersByUser.get(userId);
}
function authFor(userId) {
  return headersByUser.get(userId) ?? { Authorization: '' };
}

test('GET /api/progression requires a session', async () => {
  const response = await fetch(`${baseUrl}/api/progression`);
  assert.equal(response.status, 401);
});

test('a brand new account reports level 1 with no invented progress', async () => {
  const user = await signUp('Prog API New');
  headersByUser.set(user.id, user.headers);

  const response = await fetch(`${baseUrl}/api/progression`, { headers: user.headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');

  const body = await response.json();
  assert.equal(body.totalXp, 0);
  assert.equal(body.level, 1);
  assert.equal(body.currentStreak, 0);
  assert.equal(body.rank.key, 'novice', 'level 1 wears the novice frame');

  // Every badge is present with a real requirement, and none is claimed.
  assert.ok(body.badges.length >= 8);
  for (const badge of body.badges) {
    assert.equal(badge.earned, false);
    assert.equal(typeof badge.required, 'number');
    assert.equal(typeof badge.current, 'number');
    assert.ok(badge.current <= badge.required, 'progress never exceeds the requirement');
    assert.ok(badge.rarity.color, 'each badge carries its real rarity colour');
  }
});

test('the endpoint never returns a Stars amount that could be mistaken for balance', async () => {
  const user = await signUp('Prog API No Stars');
  headersByUser.set(user.id, user.headers);
  const published = await publish(user);
  assert.equal(published.status, 201);

  const body = await waitForXp(user.id, 25);
  const serialised = JSON.stringify(body);
  assert.equal(serialised.includes('availableStars'), false, 'no spendable balance leaks into progression');
  assert.equal(serialised.includes('stars'), false, 'the word "stars" does not appear in a score response');
  assert.equal(body.totalXp, 25, 'publishing still moved the score');
});

test('publishing raises the level and the XP progress toward the next one', async () => {
  const user = await signUp('Prog API Publish');
  headersByUser.set(user.id, user.headers);
  await publish(user);
  const body = await waitForXp(user.id, 25);

  assert.equal(body.totalXp, 25);
  assert.equal(body.xpIntoLevel, 25);
  assert.equal(body.xpForNextLevel, 100, 'level 1 costs 100 XP');
  assert.ok(body.xpIntoLevel < body.xpForNextLevel, 'the bar is never overfilled');
});

test('the same source never grants the same XP twice through the API', async () => {
  const user = await signUp('Prog API Once');
  headersByUser.set(user.id, user.headers);
  const challenge = await (await publish(user)).json();

  await waitForXp(user.id, 25);

  const journal = await pool.query(
    'SELECT count(*)::int AS n FROM xp_awards WHERE user_id = $1 AND reason = $2',
    [user.id, 'challenge_published'],
  );
  assert.equal(journal.rows[0].n, 1, 'one journal row for one published challenge');
  assert.equal((await waitForXp(user.id, 25)).totalXp, 25);
  assert.equal(challenge.id.length > 0, true);
});

test('the leaderboard is ordered, contiguous and derived from real XP', async () => {
  const top = await signUp('Prog API Top');
  const second = await signUp('Prog API Second');
  const mine = await signUp('Prog API Me');
  for (const user of [top, second, mine]) headersByUser.set(user.id, user.headers);

  for (let index = 0; index < 3; index += 1) {
    assert.equal((await publish(top)).status, 201);
  }
  assert.equal((await publish(second)).status, 201);
  await waitForXp(top.id, 75);
  await waitForXp(second.id, 25);

  const response = await fetch(`${baseUrl}/api/leaderboard?limit=100`, { headers: top.headers });
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.equal(body.scope, 'global');
  assert.deepEqual(body.availableScopes, ['global', 'weekly', 'amigos']);

  // Ordering and contiguity are the invariants that hold whatever else is in
  // the database: this test database is shared, so an absolute position would
  // be an assertion about other suites' leftovers.
  const totals = body.entries.map((entry) => entry.totalXp);
  assert.deepEqual(totals, [...totals].sort((a, b) => b - a), 'entries are ordered by XP, descending');
  assert.deepEqual(
    body.entries.map((entry) => entry.position),
    body.entries.map((_, index) => index + 1),
    'positions are contiguous from 1',
  );

  for (const entry of body.entries) {
    const summary = await fetch(`${baseUrl}/api/progression`, { headers: authFor(entry.userId) });
    if (summary.status === 200) {
      const own = await summary.json();
      assert.equal(entry.level, own.level, 'the board reports the same derived level as the profile');
    }
  }

  // The `me` block describes whoever asked — here the 75 XP user — and always
  // agrees with their own profile.
  const ownProfile = await (await fetch(`${baseUrl}/api/progression`, { headers: top.headers })).json();
  assert.equal(body.me.totalXp, ownProfile.totalXp);
  assert.equal(body.me.level, ownProfile.level);
  assert.equal(
    body.me.position,
    body.entries.find((entry) => entry.userId === top.id)?.position ?? null,
    'the reported position is the one the board assigns',
  );

  // An account with no XP is never listed, and its position is null, not 0.
  const zeroBoard = await (await fetch(`${baseUrl}/api/leaderboard?limit=100`, {
    headers: mine.headers,
  })).json();
  assert.equal(zeroBoard.entries.some((entry) => entry.userId === mine.id), false);
  assert.equal(zeroBoard.me.totalXp, 0);
  assert.equal(zeroBoard.me.position, null, 'no XP means no position, not position zero');
  assert.equal(zeroBoard.entries.some((entry) => entry.totalXp === 0), false, 'nobody with no XP is listed');
});

test('the weekly scope only counts awards from the last seven days', async () => {
  const user = await signUp('Prog API Weekly');
  headersByUser.set(user.id, user.headers);
  await publish(user);
  await waitForXp(user.id, 25);

  const weekly = await (await fetch(`${baseUrl}/api/leaderboard?scope=weekly&limit=100`, {
    headers: user.headers,
  })).json();
  assert.equal(weekly.scope, 'weekly');

  const totals = weekly.entries.map((entry) => entry.totalXp);
  assert.deepEqual(totals, [...totals].sort((a, b) => b - a), 'the weekly board is ordered too');

  // A fresh award must be inside the window. The window is asserted against the
  // journal rather than against a position, so a shared database cannot break it.
  const inWindow = await pool.query(
    `SELECT sum(amount)::int AS weekly_xp FROM xp_awards
      WHERE user_id = $1 AND created_at >= now() - interval '7 days'`,
    [user.id],
  );
  assert.equal(inWindow.rows[0].weekly_xp, 25, 'the journal agrees with the window');

  if (weekly.entries.some((entry) => entry.userId === user.id)) {
    const entry = weekly.entries.find((row) => row.userId === user.id);
    assert.equal(entry.totalXp, 25, 'a fresh award belongs to the current week');
  }
});

test('an old award falls out of the weekly window', async () => {
  const user = await signUp('Prog API Old');
  headersByUser.set(user.id, user.headers);
  await publish(user);
  await waitForXp(user.id, 25);

  // Age the award past the window; the all-time board must still show it.
  await pool.query(
    `UPDATE xp_awards SET created_at = now() - interval '10 days'
      WHERE user_id = $1 AND reason = 'challenge_published'`,
    [user.id],
  );

  const weekly = await (await fetch(`${baseUrl}/api/leaderboard?scope=weekly&limit=100`, {
    headers: user.headers,
  })).json();
  assert.equal(
    weekly.entries.some((entry) => entry.userId === user.id),
    false,
    'an award older than the window is not in the weekly board',
  );

  // The all-time count is read from the profile rather than from a board page:
  // this database is shared, so a 25 XP account can legitimately sit beyond the
  // first 100 positions. Both endpoints read the same journal.
  const allTime = await (await fetch(`${baseUrl}/api/progression`, { headers: user.headers })).json();
  assert.equal(allTime.totalXp, 25, 'the all-time total is untouched by the window');

  const journal = await pool.query(
    'SELECT sum(amount)::int AS total FROM xp_awards WHERE user_id = $1',
    [user.id],
  );
  assert.equal(journal.rows[0].total, 25, 'the journal still holds exactly one award');
});

test('an unknown scope is refused, and an empty board is served as empty', async () => {
  const user = await signUp('Prog API Friends');
  headersByUser.set(user.id, user.headers);

  const unknown = await fetch(`${baseUrl}/api/leaderboard?scope=vecinos`, { headers: user.headers });
  assert.equal(unknown.status, 400);
  assert.match((await unknown.json()).error, /global, semana o amigos/);

  // A real scope with nothing in it answers with an empty list and a null
  // position, never a fabricated row.
  const empty = await (await fetch(`${baseUrl}/api/leaderboard?scope=amigos`, {
    headers: user.headers,
  })).json();
  assert.deepEqual(empty.entries, [], 'no friends means no rows');
  assert.equal(empty.me.position, null);
  assert.equal(empty.me.totalXp, 0);
});

test('the leaderboard validates its limit', async () => {
  const user = await signUp('Prog API Limit');
  headersByUser.set(user.id, user.headers);

  assert.equal((await fetch(`${baseUrl}/api/leaderboard?limit=0`, { headers: user.headers })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/leaderboard?limit=101`, { headers: user.headers })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/leaderboard?limit=1`, { headers: user.headers })).status, 200);
});

test('the leaderboard requires a session', async () => {
  assert.equal((await fetch(`${baseUrl}/api/leaderboard`)).status, 401);
});

test('badges report real progress toward their requirement', async () => {
  const user = await signUp('Prog API Badges');
  headersByUser.set(user.id, user.headers);
  await publish(user);
  const body = await waitForXp(user.id, 25);

  const primerReto = body.badges.find((badge) => badge.id === 'primer_reto');
  assert.equal(primerReto.current, 1, 'one challenge published');
  assert.equal(primerReto.required, 1);
  assert.equal(primerReto.earned, true, 'the first challenge earns the badge');

  const ganador = body.badges.find((badge) => badge.id === 'ganador');
  assert.equal(ganador.current, 0, 'no duels won yet, and the badge says so');
  assert.equal(ganador.earned, false);
  assert.equal(ganador.rarity.key, 'rare');
});
