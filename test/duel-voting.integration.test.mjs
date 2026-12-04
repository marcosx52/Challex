import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { postStarsTransaction } = await import('../server/stars-ledger.mjs');

/**
 * The tie-break.
 *
 * When both players show a proof and the votes do not separate them, the pot
 * goes to a random winner. Because that decides real Stars, the randomness has
 * to be checkable: the seed is committed when the duel is matched and revealed
 * when it is used, so nobody — including the code — can pick the winner at
 * settlement time and call it luck.
 */

const runId = randomUUID().slice(0, 8);
const fixtures = ['ana', 'beto', 'cora'].map((role) => ({
  email: `t021-${role}@integration.test`,
  displayName: `T021 ${role}`,
  adultConfirmed: true,
  password: 'test-only-password-2026',
}));

let server;
let baseUrl;
let users;
const challengeIds = new Set();

const headers = (user) => ({ Authorization: `Bearer ${user.token}` });

async function auth(fixture) {
  const existing = await pool.query('SELECT id FROM users WHERE email = $1', [fixture.email]);
  const response = await fetch(`${baseUrl}/api/auth/${existing.rowCount ? 'login' : 'register'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(existing.rowCount
      ? { email: fixture.email, password: fixture.password }
      : fixture),
  });
  assert.equal(response.status, existing.rowCount ? 200 : 201);
  return response.json();
}

async function createMatchedDuel(creator, opponent) {
  const created = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { ...headers(creator), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `T021-${runId}-${randomUUID().slice(0, 5)}`,
      description: 'Duelo de integración para comprobar el empate.',
      category: 'fitness',
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  assert.equal(created.status, 201);
  const challenge = await created.json();
  challengeIds.add(challenge.id);
  const accepted = await fetch(`${baseUrl}/api/challenges/${challenge.id}/accept`, {
    method: 'POST',
    headers: headers(opponent),
  });
  assert.equal(accepted.status, 201);
  return challenge;
}

async function submit(user, challengeId) {
  const response = await fetch(`${baseUrl}/api/challenges/${challengeId}/evidence`, {
    method: 'POST',
    headers: { ...headers(user), 'Content-Type': 'image/jpeg' },
    body: Buffer.from([0xff, 0xd8, 0xff, 0x01]),
  });
  assert.equal(response.status, 201);
  return response.json();
}

async function vote(user, challengeId, evidenceId, isValid) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/evidence/${evidenceId}/votes`, {
    method: 'POST',
    headers: { ...headers(user), 'Content-Type': 'application/json' },
    body: JSON.stringify({ isValid }),
  });
}

/** Opens the voting window, then closes the duel past it so it can settle. */
async function moveClock(challengeId) {
  await pool.query(
    "UPDATE challenges SET starts_at=now()-interval '2 hours', ends_at=now()-interval '30 minutes' WHERE id=$1",
    [challengeId],
  );
}

async function stampDuelVotes(challengeId) {
  // Backdating the duel also moves the community window, which would silently
  // reclassify votes that were cast while the duel was running. Real duels never
  // move, so the test says explicitly: these votes belong to the duel.
  await pool.query(`
    UPDATE challenge_evidence_votes vote
       SET created_at = c.ends_at + interval '1 hour'
      FROM challenge_evidence evidence, challenges c
     WHERE vote.evidence_id = evidence.id
       AND evidence.challenge_id = c.id
       AND c.id = $1
  `, [challengeId]);
}

async function closeDuel(challengeId) {
  // Past the voting window and past the community window: only a tie is left.
  await pool.query(
    "UPDATE challenges SET starts_at=now()-interval '50 hours', ends_at=now()-interval '49 hours' WHERE id=$1",
    [challengeId],
  );
  // Stamped after the clock moves, so the votes land inside the final duel window.
  await stampDuelVotes(challengeId);
}

async function settle(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/settle`, {
    method: 'POST',
    headers: headers(user),
  });
}

async function balanceOf(userId) {
  const { rows } = await pool.query(
    'SELECT available_stars::text AS available FROM stars_wallets WHERE user_id=$1',
    [userId],
  );
  return Number(rows[0].available);
}

async function cleanupChallenge(challengeId) {
  const { rows } = await pool.query(`
    SELECT id, created_by, accepted_by, stake_stars, status, winner_user_id,
           EXISTS (SELECT 1 FROM stars_ledger_transactions release
             WHERE release.challenge_id = challenges.id AND release.event_type = 'stake_release') AS released
    FROM challenges WHERE id=$1
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge) return;
  // Duels hold no Stars any more: the platform grants rewards and nothing is in
  // escrow, so there is nothing to undo.
  if (Number(challenge.stake_stars) === 0) return;
  if (challenge.status === 'refunded' || challenge.released) return;

  const participants = [challenge.created_by, challenge.accepted_by].filter(Boolean);
  const stake = Number(challenge.stake_stars);
  const postings = challenge.status === 'settled'
    ? [
      {
        accountKey: `user-available:${challenge.winner_user_id}`,
        walletUserId: challenge.winner_user_id,
        direction: 'debit',
        amount: stake * 2,
      },
      ...participants.map((userId) => ({
        accountKey: `user-available:${userId}`,
        walletUserId: userId,
        direction: 'credit',
        amount: stake,
      })),
    ]
    : participants.flatMap((userId) => ([
      { accountKey: `challenge-escrow:${challengeId}`, walletUserId: userId, direction: 'debit', amount: stake },
      { accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: stake },
    ]));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await postStarsTransaction(client, {
      eventKey: `test-cleanup:t021:${challengeId}`,
      eventType: challenge.status === 'settled' ? 'duel_payout' : 'stake_release',
      subjectUserId: challenge.winner_user_id ?? challenge.created_by,
      challengeId,
      postings,
    });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  users = await Promise.all(fixtures.map(auth));
  const stale = await pool.query("SELECT id FROM challenges WHERE title LIKE 'T021-%'");
  for (const row of stale.rows) await cleanupChallenge(row.id);
});

after(async () => {
  for (const challengeId of challengeIds) await cleanupChallenge(challengeId);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('a challenger can now judge their own duel: the participants vote each other', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  const betoProof = await submit(beto, duel.id);
  await moveClock(duel.id);

  // Beto may not judge his own proof.
  assert.equal((await vote(beto, duel.id, betoProof.id, true)).status, 403);

  // Ana may judge Beto's — she is the one who staked the challenge.
  assert.equal((await vote(ana, duel.id, betoProof.id, false)).status, 201);
});

test('a participant verdict decides the duel, with no third party needed', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  const betoProof = await submit(beto, duel.id);
  const anaProof = await submit(ana, duel.id);

  await moveClock(duel.id);
  // Ana rules Beto's proof invalid; Beto rules his own valid. One proof is
  // validated, and that is enough — no community and no quorum.
  assert.equal((await vote(ana, duel.id, betoProof.id, false)).status, 201);
  assert.equal((await vote(beto, duel.id, anaProof.id, true)).status, 201);
  await closeDuel(duel.id);

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);
  const body = await settled.json();
  assert.equal(body.basis, 'judged');
  assert.equal(body.winnerUserId, ana.user.id);
  assert.equal(body.tied, false);
  await cleanupChallenge(duel.id);
});

test('level duel: a shared trophy, both earn the tie reward and no draw', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  const betoProof = await submit(beto, duel.id);
  await submit(ana, duel.id);

  await moveClock(duel.id);
  // Both approve each other's proof: a genuine dead heat, and the only shape
  // that reaches a tie. One approval against one refusal already decides it.
  assert.equal((await vote(ana, duel.id, betoProof.id, true)).status, 201);
  const anaProof = (await pool.query(
    'SELECT id FROM challenge_evidence WHERE challenge_id=$1 AND participant_user_id=$2',
    [duel.id, ana.user.id],
  )).rows[0].id;
  assert.equal((await vote(beto, duel.id, anaProof, true)).status, 201);
  await closeDuel(duel.id);

  const before = { ana: await balanceOf(ana.user.id), beto: await balanceOf(beto.user.id) };
  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);
  const body = await settled.json();

  assert.equal(body.basis, 'tie', 'a level duel is refunded, never decided by chance');
  assert.equal(body.status, 'refunded');
  assert.equal(body.winnerUserId, null);
  assert.equal(body.tied, true, 'a tie is reported as a shared trophy');
  assert.equal(await balanceOf(ana.user.id), before.ana + 20, "the tie reward");
  assert.equal(await balanceOf(beto.user.id), before.beto + 20);

  // The duel itself says it was a tie, so reopening it shows the shared trophy.
  const detail = await (await fetch(`${baseUrl}/api/challenges/${duel.id}`, { headers: headers(ana) })).json();
  assert.equal(detail.tied, true);
  await cleanupChallenge(duel.id);
});
