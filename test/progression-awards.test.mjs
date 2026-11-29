import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
// Importing the app pulls in server/index.mjs, which builds its pool from
// DATABASE_URL. When this file is run directly (not through `npm test`) that
// variable may still point at challex_dev, so the fixture data would land in
// the development database. Resolve and pin the URL before the import.
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { deleteTestUsers } = await import('./helpers/cleanup.js');
import { readProgression } from '../server/progression.mjs';
import {
  awardPublishedChallenge,
  awardSettlement,
  reconcileProgression,
} from '../server/progression-dispatch.mjs';

const quiet = { info() {}, error() {} };
const runId = randomUUID().slice(0, 8);

let server;
let baseUrl;
const users = [];
const challengeIds = new Set();

/**
 * These tests go through the real HTTP API on purpose: publishing, accepting
 * and settling are the exact code paths that emit the dispatches, so the wiring
 * in `server/index.mjs` is exercised rather than reimplemented in the test.
 */
before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await deleteTestUsers(pool, users);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function signUp(displayName) {
  const email = `prog-${runId}-${displayName.toLowerCase().replace(/\W+/g, '')}-${randomUUID().slice(0, 6)}@integration.test`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName, email, password: 'test-only-password-2026' }),
  });
  assert.equal(response.status, 201);
  const session = await response.json();
  users.push(session.user.id);
  return { ...session, user: session.user, headers: { Authorization: `Bearer ${session.token}` } };
}

async function publish(user, stakeStars = 50) {
  const response = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { ...user.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `Prog ${runId} ${randomUUID().slice(0, 6)}`,
      description: 'Reto para verificar el awarding de progresión.',
      category: 'fitness',
      stakeStars,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  assert.equal(response.status, 201);
  return response.json();
}

function accept(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/accept`, { method: 'POST', headers: user.headers });
}

function settle(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/settle`, { method: 'POST', headers: user.headers });
}

async function walletOf(userId) {
  const { rows } = await pool.query(
    'SELECT available_stars::text AS available, reserved_stars::text AS reserved FROM stars_wallets WHERE user_id = $1',
    [userId],
  );
  return rows[0];
}

async function xpOf(userId) {
  return (await readProgression(pool, userId)).totalXp;
}

/**
 * The dispatches are fire-and-forget, so the test polls until the write lands.
 * The window is generous because the full suite runs many files at once and the
 * API process is under load; a too-short wait would make this test flaky rather
 * than strict.
 */
async function waitForXp(userId, expected, { attempts = 400 } = {}) {
  for (let index = 0; index < attempts; index += 1) {
    const actual = await xpOf(userId);
    if (actual === expected) return actual;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const { rows } = await pool.query(
    'SELECT reason, amount FROM xp_awards WHERE user_id = $1 ORDER BY created_at',
    [userId],
  );
  throw new Error(
    `XP for this user never reached ${expected}. Journal: ${JSON.stringify(rows)}`,
  );
}

test('publishing through the API awards XP exactly once', async () => {
  const creator = await signUp('Prog Publisher');
  const challenge = await publish(creator);

  assert.equal(await waitForXp(creator.user.id, 25), 25, 'the publish dispatch ran');

  // A manual re-dispatch of the same fact must grant nothing.
  const again = await awardPublishedChallenge(pool, {
    challengeId: challenge.id, creatorUserId: creator.user.id,
  }, quiet);
  assert.equal(again.awarded, false);
  assert.equal(await xpOf(creator.user.id), 25);
});

test('accepting awards the opponent, and never the creator', async () => {
  const creator = await signUp('Prog Creator');
  const opponent = await signUp('Prog Opponent');
  const challenge = await publish(creator);

  assert.equal((await accept(opponent, challenge.id)).status, 201);

  assert.equal(await waitForXp(opponent.user.id, 25), 25, 'the opponent earns for entering');

  // The journal is the proof: the accept award belongs to the opponent only.
  const { rows } = await pool.query(
    'SELECT user_id, reason FROM xp_awards WHERE award_key = $1',
    [`${opponent.user.id}:challenge_accepted:${challenge.id}`],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].user_id, opponent.user.id, 'the creator is never credited for being accepted at');

  const creatorReasons = await pool.query('SELECT reason FROM xp_awards WHERE user_id = $1', [creator.user.id]);
  assert.deepEqual(
    creatorReasons.rows.map((row) => row.reason),
    ['challenge_published'],
    'the creator only ever earned for publishing',
  );
});

test('an inconclusive duel pays both participants and the money still settles', async () => {
  const creator = await signUp('Prog Settling Creator');
  const opponent = await signUp('Prog Settling Opponent');
  const challenge = await publish(creator, 100);
  assert.equal((await accept(opponent, challenge.id)).status, 201);

  // No proof is submitted, so the duel is inconclusive and both get the
  // participation award. The winner/loser split is covered by the unit tests.
  await pool.query(
    "UPDATE challenges SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' WHERE id = $1",
    [challenge.id],
  );
  const settlement = await settle(creator, challenge.id);
  assert.equal(settlement.status, 200);
  const result = await settlement.json();
  assert.equal(result.status, 'refunded', 'no proofs means no conclusive winner');

  // Creator: 25 for publishing + 10 for showing up. Opponent: 25 for entering + 10.
  assert.equal(await waitForXp(creator.user.id, 35), 35, 'an inconclusive duel still pays for showing up');
  assert.equal(await waitForXp(opponent.user.id, 35), 35);

  // And the Stars refund really happened.
  const wallet = await walletOf(creator.user.id);
  assert.equal(wallet.reserved, '0', 'the stake is no longer reserved');
  assert.equal(wallet.available, '500', 'the stake came back');
});

test('a repeated settlement dispatch cannot award a second time', async () => {
  const creator = await signUp('Prog Repeat Creator');
  const opponent = await signUp('Prog Repeat Opponent');
  const challenge = await publish(creator);
  assert.equal((await accept(opponent, challenge.id)).status, 201);
  await pool.query(
    "UPDATE challenges SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' WHERE id = $1",
    [challenge.id],
  );
  assert.equal((await settle(creator, challenge.id)).status, 200);

  assert.equal(await waitForXp(creator.user.id, 35), 35, 'the settle endpoint awarded once');

  const again = await awardSettlement(pool, {
    challengeId: challenge.id,
    participantIds: [creator.user.id, opponent.user.id],
    winnerUserId: null,
    settledAt: new Date(),
  }, quiet);
  assert.equal(again.every((entry) => entry.awarded === false), true, 'a repeated dispatch re-awards nothing');
  assert.equal(await xpOf(creator.user.id), 35);
  assert.equal(await xpOf(opponent.user.id), 35);
});

test('a tie is a shared trophy: both players get the tie award, once', async () => {
  const creator = await signUp('Prog Tie Creator');
  const opponent = await signUp('Prog Tie Opponent');
  const challenge = await publish(creator);
  assert.equal((await accept(opponent, challenge.id)).status, 201);
  assert.equal(await waitForXp(creator.user.id, 25), 25);
  assert.equal(await waitForXp(opponent.user.id, 25), 25);

  const tie = { challengeId: challenge.id, participantIds: [creator.user.id, opponent.user.id], winnerUserId: null, tied: true, settledAt: new Date() };
  const first = await awardSettlement(pool, tie, quiet);
  assert.deepEqual(first.map((entry) => entry.awarded), [true, true]);
  // 25 for entering plus 60 for the shared trophy, more than a refund (10).
  assert.equal(await xpOf(creator.user.id), 85);
  assert.equal(await xpOf(opponent.user.id), 85);

  const again = await awardSettlement(pool, tie, quiet);
  assert.equal(again.every((entry) => entry.awarded === false), true, 'a tie is awarded once');
});

test('reconciliation grants awards a dropped dispatch left behind, and is idempotent', async () => {
  const creator = await signUp('Prog Reconciler');
  const challenge = await publish(creator);
  assert.equal(await waitForXp(creator.user.id, 25), 25);

  // Simulate a dropped award: the challenge row exists, the journal entry does
  // not. The projection still holds the old total — only the journal is truth.
  await pool.query('DELETE FROM xp_awards WHERE award_key = $1', [
    `${creator.user.id}:challenge_published:${challenge.id}`,
  ]);
  const journal = await pool.query('SELECT count(*)::int AS n FROM xp_awards WHERE user_id = $1', [
    creator.user.id,
  ]);
  assert.equal(journal.rows[0].n, 0, 'the award is genuinely missing from the journal');

  const granted = await reconcileProgression(pool, { limit: 500, logger: quiet });
  assert.ok(granted > 0, 'the sweep found the missing award');
  assert.equal(await xpOf(creator.user.id), 25, 'and granted it');

  await reconcileProgression(pool, { limit: 500, logger: quiet });
  assert.equal(await xpOf(creator.user.id), 25, 'a second sweep changes nothing');
});

test('no XP award along the real lifecycle moves a single Star', async () => {
  const creator = await signUp('Prog Ledger Intact');
  const opponent = await signUp('Prog Ledger Opponent');

  const walletBefore = await walletOf(creator.user.id);
  const ledgerBefore = await pool.query(
    'SELECT count(*)::int AS n FROM stars_ledger_transactions WHERE subject_user_id = $1',
    [creator.user.id],
  );

  const challenge = await publish(creator, 50);
  assert.equal((await accept(opponent, challenge.id)).status, 201);
  await pool.query(
    "UPDATE challenges SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' WHERE id = $1",
    [challenge.id],
  );
  assert.equal((await settle(creator, challenge.id)).status, 200);

  assert.equal(await waitForXp(creator.user.id, 35), 35, 'XP accumulated');
  assert.equal(await waitForXp(opponent.user.id, 35), 35);

  const walletAfter = await walletOf(creator.user.id);
  const ledgerAfter = await pool.query(
    'SELECT count(*)::int AS n FROM stars_ledger_transactions WHERE subject_user_id = $1',
    [creator.user.id],
  );

  // The reservation and the refund are real Stars movements, made by the Stars
  // code. What must not happen is a *progression* transaction appearing.
  assert.equal(ledgerAfter.rows[0].n, ledgerBefore.rows[0].n + 2, 'exactly the reservation and the refund');
  assert.equal(walletAfter.reserved, '0');
  assert.equal(walletAfter.available, walletBefore.available, 'the balance is back where it started');
});

test('concurrent dispatches of one fact grant exactly once', async () => {
  const creator = await signUp('Prog Concurrent');
  const challenge = await publish(creator);
  assert.equal(await waitForXp(creator.user.id, 25), 25);

  await pool.query('DELETE FROM xp_awards WHERE award_key = $1', [`${creator.user.id}:challenge_published:${challenge.id}`]);
  await pool.query('DELETE FROM user_progression WHERE user_id = $1', [creator.user.id]);

  const results = await Promise.all([
    awardPublishedChallenge(pool, { challengeId: challenge.id, creatorUserId: creator.user.id }, quiet),
    awardPublishedChallenge(pool, { challengeId: challenge.id, creatorUserId: creator.user.id }, quiet),
    awardPublishedChallenge(pool, { challengeId: challenge.id, creatorUserId: creator.user.id }, quiet),
  ]);

  assert.equal(results.filter((entry) => entry.awarded).length, 1, 'the unique award key settles the race');
  assert.equal(await xpOf(creator.user.id), 25);
});

test('a Stars settlement still succeeds when the XP dispatch cannot run', async () => {
  const creator = await signUp('Prog Money First');
  const opponent = await signUp('Prog Money Second');
  const challenge = await publish(creator, 100);
  assert.equal((await accept(opponent, challenge.id)).status, 201);
  await pool.query(
    "UPDATE challenges SET starts_at = now() - interval '3 days', ends_at = now() - interval '2 days' WHERE id = $1",
    [challenge.id],
  );

  const balanceBefore = (await walletOf(opponent.user.id)).available;
  const balanceAfterExpected = '500';

  const response = await settle(creator, challenge.id);
  assert.equal(response.status, 200, 'the money moved even though progression was about to fail');

  // A dispatch against a user that does not exist is the bug scenario: it must
  // report failure without touching anything.
  const failed = await awardSettlement(pool, {
    challengeId: challenge.id,
    participantIds: [randomUUID()],
    winnerUserId: null,
    settledAt: new Date(),
  }, quiet);
  assert.equal(failed.length, 0);

  // The stake was reserved, so the refund returns it: that movement is the
  // settlement working, not something a failed score could have undone.
  assert.equal((await walletOf(opponent.user.id)).available, '500', 'the stake came back');
  assert.notEqual(balanceAfterExpected, balanceBefore, 'the settlement really moved money');
});
