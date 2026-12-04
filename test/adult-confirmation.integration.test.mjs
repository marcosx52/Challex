import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
// Pin the database before importing the server, exactly as the other API tests do.
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');

const MESSAGE = 'Challex es solo para mayores de 18.';
const PASSWORD = 'test-only-password-2026';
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

function post(path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const newEmail = () => `adult-${randomUUID()}@integration.test`;
const userRows = async (email) => (await pool.query(
  'SELECT id, adult_confirmed_at FROM users WHERE lower(email) = $1', [email],
)).rows;

test('registration without adultConfirmed gets 400 in Spanish and creates no user', async () => {
  const email = newEmail();
  const response = await post('/api/auth/register', { displayName: 'Sin Casilla', email, password: PASSWORD });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, MESSAGE);
  assert.equal((await userRows(email)).length, 0);
});

for (const [label, value] of [['string "true"', 'true'], ['number 1', 1], ['false', false], ['null', null], ['array', [true]]]) {
  test(`registration with adultConfirmed as ${label} is rejected and creates no user`, async () => {
    const email = newEmail();
    const response = await post('/api/auth/register', {
      displayName: 'Valor Raro', email, password: PASSWORD, adultConfirmed: value,
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, MESSAGE);
    assert.equal((await userRows(email)).length, 0);
  });
}

test('other validations keep their own messages before the adult check', async () => {
  const response = await post('/api/auth/register', { displayName: 'A', email: newEmail(), password: PASSWORD });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'El nombre debe tener entre 2 y 40 caracteres.');
});

test('registration with adultConfirmed true stores adult_confirmed_at close to now', async () => {
  const email = newEmail();
  const before = Date.now();
  const response = await post('/api/auth/register', {
    displayName: 'Con Casilla', email, password: PASSWORD, adultConfirmed: true,
  });
  assert.equal(response.status, 201);
  const rows = await userRows(email);
  assert.equal(rows.length, 1);
  const stamp = rows[0].adult_confirmed_at.getTime();
  assert.ok(stamp >= before - 5000 && stamp <= Date.now() + 5000, `unexpected timestamp ${stamp}`);
});

test('login of an account without adult_confirmed_at is unaffected and needs no flag', async () => {
  const email = newEmail();
  const created = await post('/api/auth/register', {
    displayName: 'Cuenta Vieja', email, password: PASSWORD, adultConfirmed: true,
  });
  assert.equal(created.status, 201);
  await pool.query('UPDATE users SET adult_confirmed_at = NULL WHERE lower(email) = $1', [email]);
  const login = await post('/api/auth/login', { email, password: PASSWORD });
  assert.equal(login.status, 200);
  assert.ok((await login.json()).token);
});
