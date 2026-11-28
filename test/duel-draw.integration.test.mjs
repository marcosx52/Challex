import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { postStarsTransaction } = await import('../server/stars-ledger.mjs');
const { commitmentFor, verifyDraw, winnerFromSeed } = await import('../server/duel-draw.mjs');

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
      description: 'Duelo de integración para comprobar el sorteo del empate.',
      category: 'fitness',
      stakeStars: 50,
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
  // Past the voting window and past the community window: only the draw is left.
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

test('the draw seed is committed when the duel is matched, not when it is needed', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);

  const { rows } = await pool.query(
    'SELECT draw_seed, draw_commitment, draw_used_at FROM challenges WHERE id=$1',
    [duel.id],
  );
  assert.ok(rows[0].draw_seed, 'the seed exists from the moment the duel is real');
  assert.ok(rows[0].draw_commitment);
  assert.equal(rows[0].draw_used_at, null, 'and it has not been used yet');

  // The commitment is what a player can see, and it has to match the seed.
  assert.equal(commitmentFor(rows[0].draw_seed), rows[0].draw_commitment);
  assert.equal(verifyDraw(rows[0].draw_seed, rows[0].draw_commitment), true);

  // The duel API publishes the commitment while the duel runs, so a player can
  // check later that nobody swapped the seed in the meantime.
  const detail = await (await fetch(`${baseUrl}/api/challenges/${duel.id}`, {
    headers: headers(ana),
  })).json();
  assert.equal(detail.drawCommitment, rows[0].draw_commitment);
  assert.equal(detail.drawUsed, false);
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
  assert.equal(body.draw, null, 'no draw was needed, so none is reported');
  await cleanupChallenge(duel.id);
});

test('level duel: the pot goes to a draw and the seed is revealed so it can be checked', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  const betoProof = await submit(beto, duel.id);
  await submit(ana, duel.id);

  await moveClock(duel.id);
  // Both approve each other's proof: a genuine dead heat, and the only shape
  // that reaches the draw. One approval against one refusal already decides it.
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

  assert.equal(body.basis, 'draw', 'a level duel is decided by the draw, not by a refund');
  assert.ok(body.winnerUserId, 'somebody takes the pot: both players did the work');
  assert.ok(body.draw, 'and the draw is reported with everything needed to check it');
  assert.equal(body.draw.label, 'Ganador por azar');
  assert.match(body.draw.disclaimer, /no significa que su prueba fuera la mejor/);

  // The revealed seed has to match the commitment published before the duel ran.
  assert.equal(verifyDraw(body.draw.seed, body.draw.commitment), true);
  assert.equal(commitmentFor(body.draw.seed), body.draw.commitment);

  // And re-deriving the winner from the revealed seed gives the same player.
  const rederived = winnerFromSeed(duel.id, body.draw.seed, [ana.user.id, beto.user.id]);
  assert.equal(rederived.winnerUserId, body.winnerUserId, 'the winner is reproducible from public data');

  // The money moved to that player and nowhere else.
  const winnerBefore = body.winnerUserId === ana.user.id ? before.ana : before.beto;
  const winnerAfter = await balanceOf(body.winnerUserId);
  assert.equal(winnerAfter, winnerBefore + 100, 'the whole pot');
  await cleanupChallenge(duel.id);
});

test('the draw lands both ways, and never depends on argument order', () => {
  // Asserted on the derivation itself rather than through a handful of duels:
  // six duels land on one player about 3% of the time, which is a test that
  // fails for no reason. Forty seeds always cover both outcomes, and the same
  // seed always reproduces the same winner whoever is asked first.
  const pair = [
    '3a1f9c2e-1111-4111-8111-111111111111',
    '7b2e0d4f-2222-4222-8222-222222222222',
  ];
  const winners = new Set();
  for (let index = 0; index < 40; index += 1) {
    const seed = `semilla-de-prueba-${index}`;
    const result = winnerFromSeed('duelo-de-prueba', seed, pair);
    assert.ok(pair.includes(result.winnerUserId), 'the winner is one of the two players');
    // Reversing the participants cannot change the outcome.
    const reversed = winnerFromSeed('duelo-de-prueba', seed, [...pair].reverse());
    assert.equal(reversed.winnerUserId, result.winnerUserId, 'the draw does not depend on who is listed first');
    // And the same seed always gives the same answer.
    assert.equal(winnerFromSeed('duelo-de-prueba', seed, pair).winnerUserId, result.winnerUserId);
    winners.add(result.winnerUserId);
  }
  assert.equal(winners.size, 2, 'over forty seeds both players come up, so it is not rigged');
});

test('a level duel reaches the draw, whatever the dice say', async () => {
  const [ana, beto, cora] = users;
  const duel = await createMatchedDuel(ana, beto);
  const betoProof = await submit(beto, duel.id);
  await submit(ana, duel.id);

  await moveClock(duel.id);
  // Both approve the other's proof: a genuine dead heat.
  assert.equal((await vote(ana, duel.id, betoProof.id, true)).status, 201);
  assert.equal((await vote(cora, duel.id, (await pool.query(
    'SELECT id FROM challenge_evidence WHERE challenge_id=$1 AND participant_user_id=$2',
    [duel.id, ana.user.id],
  )).rows[0].id, true)).status, 201);
  await closeDuel(duel.id);

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);
  const body = await settled.json();
  assert.equal(body.basis, 'draw');
  assert.ok(body.winnerUserId);
  assert.equal(verifyDraw(body.draw.seed, body.draw.commitment), true);
  await cleanupChallenge(duel.id);
});

test('a duel whose seed does not match its commitment refuses to settle', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  const betoProof = await submit(beto, duel.id);
  await submit(ana, duel.id);
  await moveClock(duel.id);
  await vote(ana, duel.id, betoProof.id, true);
  await vote(beto, duel.id, (await pool.query(
    'SELECT id FROM challenge_evidence WHERE challenge_id=$1 AND participant_user_id=$2',
    [duel.id, ana.user.id],
  )).rows[0].id, true);
  await closeDuel(duel.id);

  // Someone swaps the seed after the duel is matched, trying to pick the winner.
  const stolen = createHash('sha256').update('yo elijo').digest('hex');
  await pool.query('UPDATE challenges SET draw_seed=$2 WHERE id=$1', [duel.id, stolen]);

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 500, 'a draw that cannot be verified does not quietly happen');
  const { rows } = await pool.query('SELECT status FROM challenges WHERE id=$1', [duel.id]);
  assert.equal(rows[0].status, 'matched', 'and the duel stays open for an operator to look at');
  await cleanupChallenge(duel.id);
});