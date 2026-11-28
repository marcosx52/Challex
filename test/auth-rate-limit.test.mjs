import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

/**
 * The auth rate limiter, seen from behind a proxy.
 *
 * The limiter allows twenty attempts per fifteen minutes, keyed on `request.ip`.
 * The bug this pins down was never in the twenty: it was in the key. The app is
 * served by Metro on 8081, which proxies to the API, so every phone arrived as
 * `127.0.0.1` and the entire pilot shared one budget. At the twelfth person the
 * app stopped working for everyone at once, and the message told each of them it
 * was their own mistake.
 *
 * So this asserts the part that is genuinely load-bearing — that two people
 * behind the proxy do not share a budget — and that the header is only believed
 * when it has been asked for.
 *
 * `TRUST_PROXY=1` has to be set before the server is imported, because the trust
 * decision is made once at start-up rather than per request.
 */
process.env.TRUST_PROXY = '1';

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

/**
 * A login that will always fail, so the assertions are about the limiter and not
 * about credentials — and so no row is ever written.
 *
 * A failed login for an unknown email still spends a hash deliberately, to avoid
 * telling an attacker whether the account exists.
 */
function attemptFrom(forwardedFor, label) {
  return fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': forwardedFor,
    },
    body: JSON.stringify({ email: `${label}@nowhere.test`, password: 'test-only-password-2026' }),
  });
}

const statusFrom = async (forwardedFor, label) => (await attemptFrom(forwardedFor, label)).status;

test('twenty attempts are allowed and the twenty-first is refused', async () => {
  const address = '203.0.113.10';
  for (let attempt = 1; attempt <= ATTEMPT_LIMIT; attempt += 1) {
    assert.equal(
      await statusFrom(address, `allowed-${attempt}`),
      401,
      `attempt ${attempt} should be answered as a bad credential, not as a rate limit`,
    );
  }
  assert.equal(await statusFrom(address, 'refused'), 429);
});

test('a second person behind the same proxy is not locked out by the first', async () => {
  // This is the whole point. `203.0.113.10` above has just spent the budget;
  // without a real client address this call would be the twenty-first.
  assert.equal(await statusFrom('198.51.100.7', 'neighbour'), 401);
});

test('the refusal explains itself instead of looking like a broken app', async () => {
  const response = await attemptFrom('203.0.113.10', 'message');
  assert.equal(response.status, 429);
  const body = await response.json();
  // The message this replaces said to wait and retry. A pilot of twelve people
  // reading that would assume they had typed their password wrongly, when what
  // had happened was that the group had run out.
  assert.match(body.error, /demasiados intentos/i);
  assert.match(body.error, /minutos/i);
});

test('a request with no forwarded address still works, it just counts as the proxy', async () => {
  // Metro could not work out who called — there is no address on the socket. The
  // header is then simply absent and the API falls back to the peer address it
  // has always used, which is a working login, not an error.
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'no-forwarded-header@nowhere.test', password: 'test-only-password-2026' }),
  });
  assert.equal(response.status, 401);
});

test('a caller on the network cannot forge its way to a fresh budget', async () => {
  // The pilot puts the API on 0.0.0.0, so someone can reach it directly instead
  // of going through Metro, and a directly-reachable API can be handed any header
  // the caller likes. Trusting the header only from loopback is what stops
  // twenty forged addresses from being twenty budgets.
  //
  // Reaching this server through a non-loopback address is the whole point, so it
  // listens on every interface and is dialled via the machine's LAN IP.
  const { networkInterfaces } = await import('node:os');
  const lanAddress = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === 'IPv4' && !entry.internal)?.address;
  if (!lanAddress) {
    // Without a second interface there is no way to be a non-loopback caller, and
    // skipping is honest rather than asserting something untested.
    return;
  }

  const exposed = app.listen(0, '0.0.0.0');
  await new Promise((resolve) => exposed.once('listening', resolve));
  const exposedBase = `http://${lanAddress}:${exposed.address().port}`;

  try {
    const attempt = (label, forged) => fetch(`${exposedBase}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(forged ? { 'X-Forwarded-For': forged } : {}),
      },
      body: JSON.stringify({ email: `${label}@nowhere.test`, password: 'test-only-password-2026' }),
    }).then((response) => response.status);

    // Each call claims a different address. None of them is loopback, so none of
    // them gets believed, and they all spend the one budget that belongs to the
    // address they really came from.
    for (let n = 1; n <= ATTEMPT_LIMIT; n += 1) {
      assert.equal(
        await attempt(`direct-${n}`, `203.0.113.${n}`),
        401,
        `attempt ${n} should be charged to the real caller, not the forged one`,
      );
    }
    assert.equal(await attempt('direct-refused', '203.0.113.200'), 429);
  } finally {
    exposed.close();
  }
});
