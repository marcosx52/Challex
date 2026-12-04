import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';

const email = 't006-signup@integration.test';
const credentials = { email, displayName: "T006 Signup", password: "test-only-password-2026", adultConfirmed: true };
let server;
let baseUrl;

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('registration explicitly grants 500 Stars once and preserves authenticated identity', async () => {
  const prior = await pool.query('SELECT id FROM users WHERE lower(email) = $1', [email]);
  let registered;
  if (prior.rowCount === 0) {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    assert.equal(response.status, 201);
    registered = await response.json();
    assert.equal(registered.user.starsBalance, 500);
  } else {
    const duplicate = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    assert.equal(duplicate.status, 409);
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: credentials.password }),
    });
    assert.equal(login.status, 200);
    registered = await login.json();
  }

  const userId = registered.user.id;
  const me = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${registered.token}` },
  });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.id, userId);

  const state = await pool.query(`
    SELECT u.stars_balance AS legacy_balance,
           wallet.available_stars AS available_balance,
           wallet.reserved_stars AS reserved_balance,
           count(DISTINCT transaction.id) FILTER (WHERE transaction.event_type = 'signup_grant')::int AS signup_grants,
           count(DISTINCT transaction.id) FILTER (WHERE transaction.event_type = 'legacy_opening_import')::int AS legacy_imports
    FROM users u
    JOIN stars_wallets wallet ON wallet.user_id = u.id
    LEFT JOIN stars_ledger_transactions transaction ON transaction.subject_user_id = u.id
    WHERE u.id = $1
    GROUP BY u.id, wallet.available_stars, wallet.reserved_stars
  `, [userId]);
  assert.deepEqual(state.rows[0], {
    legacy_balance: 500,
    available_balance: '500',
    reserved_balance: '0',
    signup_grants: 1,
    legacy_imports: 0,
  });
});

test('the legacy Stars database default and signup import trigger are removed', async () => {
  const column = await pool.query(`
    SELECT column_default, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'stars_balance'
  `);
  assert.equal(column.rows[0]?.column_default, null);
  assert.equal(column.rows[0]?.is_nullable, 'NO');
  const trigger = await pool.query(`
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'users'::regclass AND tgname = 'users_capture_legacy_stars_balance'
      AND NOT tgisinternal
  `);
  assert.equal(trigger.rowCount, 0);
});
