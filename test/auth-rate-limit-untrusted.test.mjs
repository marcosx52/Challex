import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

/**
 * The other half of `auth-rate-limit.test.mjs`: what happens when the proxy
 * trust is *not* enabled.
 *
 * The pilot listens on `0.0.0.0`, so anyone on the network can reach the API
 * directly and write any header they like. Trusting `X-Forwarded-For`
 * unconditionally would turn the auth limiter into something anyone could walk
 * around by changing a header.
 *
 * So trust is opt-in, and this file is the proof that the default really is to
 * ignore the header. It lives in its own file because the decision is made once,
 * when the server module loads, and cannot be changed partway through a process.
 *
 * Note there is no `TRUST_PROXY` here on purpose — that absence is the setup.
 */

const { app, pool } = await import('../server/index.mjs');

const ATTEMPT_LIMIT = 20;

let server;
let baseUrl;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await pool.end();
});

test('a forged forwarded address does not buy a fresh budget', async () => {
  // Every request claims to come from a different address, which is exactly what
  // an attacker trying to get twenty more attempts per quarter of an hour would
  // do. All twenty are spent against the one real caller.
  for (let attempt = 1; attempt <= ATTEMPT_LIMIT; attempt += 1) {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.100.${attempt}` },
      body: JSON.stringify({ email: `spoofed-${attempt}@nowhere.test`, password: 'test-only-password-2026' }),
    });
    assert.equal(response.status, 401, `attempt ${attempt} should count against the shared budget`);
  }

  const refused = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.200' },
    body: JSON.stringify({ email: 'spoofed-refused@nowhere.test', password: 'test-only-password-2026' }),
  });
  assert.equal(refused.status, 429);
});
