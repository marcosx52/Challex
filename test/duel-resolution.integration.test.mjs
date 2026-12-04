import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { postStarsTransaction } = await import('../server/stars-ledger.mjs');

/**
 * How a duel is decided now that judging is optional.
 *
 * The old rule needed three neutral voters before anybody could win, so on a
 * small app nobody ever won and a rival who never showed up cost the other
 * player nothing. These tests pin the three outcomes that replaced it, because
 * this is the part of the economy a player actually feels.
 */

const runId = randomUUID().slice(0, 8);
/** What a duel grants: Stars are earned, never staked. */
const WIN = 30;
const LOSS = 10;
const TIE = 20;
const fixtures = ['ana', 'beto', 'cora', ' Outsider'].map((role) => ({
  email: `t020-${role.trim().toLowerCase()}@integration.test`,
  displayName: `T020 ${role.trim()}`,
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

async function publish(owner) {
  const response = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { ...headers(owner), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `T020-${runId}-${randomUUID().slice(0, 5)}`,
      description: 'Duelo de integración para comprobar cómo se decide sin jurado.',
      category: 'fitness',
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  assert.equal(response.status, 201);
  const challenge = await response.json();
  challengeIds.add(challenge.id);
  return challenge;
}

async function createMatchedDuel(creator, opponent) {
  const challenge = await publish(creator);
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

/** Past both the voting window and the community one, so it can settle. */
async function closeDuel(challengeId) {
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

/** Undoes a settled duel so the test database does not keep its money. */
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
  let postings;
  if (challenge.status === 'settled') {
    postings = [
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
    ];
  } else {
    postings = participants.flatMap((userId) => ([
      { accountKey: `challenge-escrow:${challengeId}`, walletUserId: userId, direction: 'debit', amount: stake },
      { accountKey: `user-available:${userId}`, walletUserId: userId, direction: 'credit', amount: stake },
    ]));
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await postStarsTransaction(client, {
      eventKey: `test-cleanup:t020:${challengeId}`,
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
  const stale = await pool.query("SELECT id FROM challenges WHERE title LIKE 'T020-%'");
  for (const row of stale.rows) await cleanupChallenge(row.id);
});

after(async () => {
  for (const challengeId of challengeIds) await cleanupChallenge(challengeId);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('showing up alone wins the duel: the rival who never uploaded gets nothing', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);

  await submit(ana, duel.id);
  const anaBefore = await balanceOf(ana.user.id);
  const betoBefore = await balanceOf(beto.user.id);

  await closeDuel(duel.id);
  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);

  const body = await settled.json();
  assert.equal(body.winnerUserId, ana.user.id);
  assert.equal(body.basis, 'opponent_absent', 'and it says why, rather than looking like a judgement');

  // The win, and not a single vote was needed.
  assert.equal(await balanceOf(ana.user.id), anaBefore + WIN);
  assert.equal(
    await balanceOf(beto.user.id),
    betoBefore,
    'the player who never showed up earns nothing: showing up has to be worth something',
  );
});

test('a duel where nobody showed up grants nothing and takes nothing', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  const anaBefore = await balanceOf(ana.user.id);
  const betoBefore = await balanceOf(beto.user.id);

  await closeDuel(duel.id);
  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);
  assert.equal((await settled.json()).basis, 'no_evidence');

  assert.equal(await balanceOf(ana.user.id), anaBefore);
  assert.equal(await balanceOf(beto.user.id), betoBefore);
});

test('both showed up and nobody voted: a tie, and both earn the tie reward', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  const anaBefore = await balanceOf(ana.user.id);
  const betoBefore = await balanceOf(beto.user.id);

  await closeDuel(duel.id);
  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);

  const body = await settled.json();
  // Nobody wins by chance: a level duel gives both stakes back.
  assert.equal(body.basis, 'tie');
  assert.equal(body.status, 'refunded');
  assert.equal(body.winnerUserId, null, 'a tie has no winner');
  assert.equal(body.tied, true, 'a shared trophy');
  assert.equal(await balanceOf(ana.user.id), anaBefore + TIE);
  assert.equal(await balanceOf(beto.user.id), betoBefore + TIE);
});

test('one vote decides the duel when both showed up: no quorum of three any more', async () => {
  const [ana, beto, cora] = users;
  const duel = await createMatchedDuel(ana, beto);
  const anaProof = await submit(ana, duel.id);
  await submit(beto, duel.id);
  const anaBefore = await balanceOf(ana.user.id);

  // The window has to be open for a vote to land at all.
  await pool.query(
    "UPDATE challenges SET starts_at=now()-interval '2 hours', ends_at=now()-interval '30 minutes' WHERE id=$1",
    [duel.id],
  );
  assert.equal((await vote(cora, duel.id, anaProof.id, true)).status, 201);
  await closeDuel(duel.id);

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);
  const body = await settled.json();
  assert.equal(body.basis, 'judged');
  assert.equal(body.winnerUserId, ana.user.id);
  // Losing costs nothing and still earns something for playing.
  assert.equal(body.rewards.find((reward) => reward.userId === beto.user.id).stars, LOSS);
  assert.equal(await balanceOf(ana.user.id), anaBefore + WIN);
});

test('a split vote is also a tie, and both earn the tie reward', async () => {
  const [ana, beto, cora, outsider] = users;
  const duel = await createMatchedDuel(ana, beto);
  const anaProof = await submit(ana, duel.id);
  const betoProof = await submit(beto, duel.id);
  const anaBefore = await balanceOf(ana.user.id);
  const betoBefore = await balanceOf(beto.user.id);

  await pool.query(
    "UPDATE challenges SET starts_at=now()-interval '2 hours', ends_at=now()-interval '30 minutes' WHERE id=$1",
    [duel.id],
  );
  assert.equal((await vote(cora, duel.id, anaProof.id, true)).status, 201);
  assert.equal((await vote(outsider, duel.id, betoProof.id, true)).status, 201);
  await closeDuel(duel.id);

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);
  const body = await settled.json();
  // One approval each is not a decision, so it is a tie.
  assert.equal(body.basis, 'tie');
  assert.equal(body.winnerUserId, null);
  assert.equal(body.tied, true);
  assert.equal(await balanceOf(ana.user.id), anaBefore + TIE);
  assert.equal(await balanceOf(beto.user.id), betoBefore + TIE);
});

test('the duel still cannot be settled while it is running', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  const refused = await settle(ana, duel.id);
  assert.equal(refused.status, 409, 'the absence rule does not skip the deadline');
  assert.match((await refused.json()).error, /todavía no está listo/);
});