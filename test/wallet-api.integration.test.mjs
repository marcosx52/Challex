import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';

let server;
let baseUrl;
let session;

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'Wallet Test', email: `wallet-${randomUUID()}@integration.test`, password: 'test-only-password-2026', adultConfirmed: true }),
  });
  assert.equal(response.status, 201);
  session = await response.json();
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('wallet API returns ledger-derived available/reserved amounts and bounded transaction history', async () => {
  const unauthenticated = await fetch(`${baseUrl}/api/wallet`);
  assert.equal(unauthenticated.status, 401);
  const headers = { Authorization: `Bearer ${session.token}` };

  const initialResponse = await fetch(`${baseUrl}/api/wallet`, { headers });
  assert.equal(initialResponse.status, 200);
  assert.equal(initialResponse.headers.get('cache-control'), 'private, no-store');
  const initial = await initialResponse.json();
  assert.equal(initial.availableStars, 500);
  assert.equal(initial.reservedStars, 0);
  assert.equal(initial.history[0].eventType, 'signup_grant');
  assert.equal(initial.history[0].availableDelta, 500);
  assert.equal(initial.history[0].reservedDelta, 0);

  const invalidLimit = await fetch(`${baseUrl}/api/wallet?limit=101`, { headers });
  assert.equal(invalidLimit.status, 400);
  // Publishing and cancelling a duel never touches the wallet: Stars are not staked.
  const published = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `Wallet test ${randomUUID().slice(0, 6)}`, description: 'Verificación de movimientos reales.',
      category: 'fitness', timingPreset: 'immediate', creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  assert.equal(published.status, 201);
  const challenge = await published.json();

  const afterPublish = await fetch(`${baseUrl}/api/wallet`, { headers }).then((response) => response.json());
  assert.equal(afterPublish.availableStars, 500);
  assert.equal(afterPublish.reservedStars, 0);
  assert.equal(afterPublish.history.length, initial.history.length, 'no new movement');

  const cancelled = await fetch(`${baseUrl}/api/challenges/${challenge.id}/cancel`, { method: 'POST', headers });
  assert.equal(cancelled.status, 200);
  const afterCancel = await fetch(`${baseUrl}/api/wallet`, { headers }).then((response) => response.json());
  assert.equal(afterCancel.availableStars, 500);
  assert.equal(afterCancel.history.length, initial.history.length);
});
