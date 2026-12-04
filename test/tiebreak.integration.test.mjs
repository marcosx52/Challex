import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { postStarsTransaction } = await import('../server/stars-ledger.mjs');

/**
 * The community round.
 *
 * A duel whose votes did not separate the two proofs goes public and the
 * community gets a last word before chance is allowed to answer. These tests
 * cover the three things that matter: that the community can actually settle a
 * duel, that it cannot settle it too cheaply, and that a duel nobody votes on
 * still resolves.
 */

const runId = randomUUID().slice(0, 8);
const PASSWORD = 'test-only-password-2026';
const fixtures = ['ana', 'beto', 'c1', 'c2', 'c3', 'c4'].map((role) => ({
  email: `t022-${role}@integration.test`,
  displayName: `T022 ${role}`,
  adultConfirmed: true,
  password: PASSWORD,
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
      title: `T022-${runId}-${randomUUID().slice(0, 5)}`,
      description: 'Duelo de integración para comprobar el desempate comunitario.',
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

async function evidenceOf(challengeId, userId) {
  const { rows } = await pool.query(
    'SELECT id FROM challenge_evidence WHERE challenge_id=$1 AND participant_user_id=$2',
    [challengeId, userId],
  );
  return rows[0].id;
}

/** Puts the duel into its community window: voting closed, tiebreak open. */
async function intoTiebreak(challengeId) {
  await pool.query(
    "UPDATE challenges SET starts_at=now()-interval '26 hours', ends_at=now()-interval '25 hours' WHERE id=$1",
    [challengeId],
  );
}

/** Past the community window too, so only a tie is left. */
async function pastTiebreak(challengeId) {
  await pool.query(
    "UPDATE challenges SET starts_at=now()-interval '50 hours', ends_at=now()-interval '49 hours' WHERE id=$1",
    [challengeId],
  );
}

async function settle(user, challengeId) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/settle`, {
    method: 'POST',
    headers: headers(user),
  });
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
      eventKey: `test-cleanup:t022:${challengeId}`,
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
  const stale = await pool.query("SELECT id FROM challenges WHERE title LIKE 'T022-%'");
  for (const row of stale.rows) await cleanupChallenge(row.id);
});

after(async () => {
  for (const challengeId of challengeIds) await cleanupChallenge(challengeId);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('a duel in its community window waits instead of falling straight to a tie', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  await intoTiebreak(duel.id);

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 409, 'the community still has its window');
  assert.match((await settled.json()).error, /todavía no está listo/);

  const { rows } = await pool.query('SELECT status FROM challenges WHERE id=$1', [duel.id]);
  assert.equal(rows[0].status, 'matched', 'and the duel is still open for it');
});

test('the tiebreak feed hides the names until somebody votes', async () => {
  const [ana, beto, cora] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  await intoTiebreak(duel.id);

  const feed = () => fetch(
    `${baseUrl}/api/tiebreaks?challengeId=${duel.id}`,
    { headers: headers(cora) },
  ).then((response) => response.json());

  const before = await feed();
  const entry = before.items[0];
  assert.ok(entry, 'the duel is in the feed while its window is open');
  assert.equal(entry.namesRevealed, false, 'a duel nobody has voted on stays anonymous');
  for (const side of entry.sides) assert.equal(side.displayName, null, 'no name is published yet');
  assert.equal('pot' in entry, false, 'there is no pot any more');
  assert.equal(entry.majorityPercent, 60);
  assert.equal(entry.minVotes, 3);

  const betoEvidence = await evidenceOf(duel.id, beto.user.id);
  assert.equal((await vote(cora, duel.id, betoEvidence, true)).status, 201);

  const after = await feed();
  const revealed = after.items[0];
  assert.equal(revealed.namesRevealed, true, 'once a stranger acts on it, the duel is public');
  assert.ok(revealed.sides.every((side) => side.displayName));

  await pastTiebreak(duel.id);
  const gone = await feed();
  assert.equal(gone.items.length, 0, 'and it leaves the feed once its window closes');
});

test('the participants do not get a second vote in the community round', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  await intoTiebreak(duel.id);

  const betoEvidence = await evidenceOf(duel.id, beto.user.id);
  const refused = await vote(ana, duel.id, betoEvidence, true);
  assert.equal(refused.status, 403, 'the community round is not another round between them');
  assert.match((await refused.json()).error, /lo decide la comunidad/);

  await pastTiebreak(duel.id);
});

test('a clear community majority settles the duel without a tie', async () => {
  const [ana, beto, c1, c2, c3, c4] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  await intoTiebreak(duel.id);

  const anaEvidence = await evidenceOf(duel.id, ana.user.id);
  const betoEvidence = await evidenceOf(duel.id, beto.user.id);
  // Four for Ana, one for Beto: 80% of the community, well past the 60% needed.
  for (const voter of [c1, c2, c3, c4]) {
    assert.equal((await vote(voter, duel.id, anaEvidence, true)).status, 201);
  }
  // One vote per proof, not per duel: c1 may rule on both sides, and doing so
  // adds nothing to either.
  assert.equal((await vote(c1, duel.id, betoEvidence, true)).status, 201);
  assert.equal((await vote(c1, duel.id, betoEvidence, false)).status, 409, 'but not twice on the same one');

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);
  const body = await settled.json();
  assert.equal(body.basis, 'community');
  assert.equal(body.winnerUserId, ana.user.id);
  assert.equal(body.tied, false, 'the community decided it');
  assert.ok(body.community, 'and it reports who decided');
  assert.equal(body.community.votes, 5, 'all five community votes, including the split one');
  await cleanupChallenge(duel.id);
});

test('one vote cannot buy a duel: below the minimum it falls through', async () => {
  const [ana, beto, c1] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  await intoTiebreak(duel.id);

  const anaEvidence = await evidenceOf(duel.id, ana.user.id);
  assert.equal((await vote(c1, duel.id, anaEvidence, true)).status, 201);

  // Still open, because a single account must not be able to decide a duel.
  const stillOpen = await settle(ana, duel.id);
  assert.equal(stillOpen.status, 409);

  // And once the window closes it is a tie and refunded, not won by that one voter.
  await pastTiebreak(duel.id);
  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200);
  const body = await settled.json();
  assert.equal(body.basis, 'tie');
  assert.equal(body.winnerUserId, null);
  await cleanupChallenge(duel.id);
});

test('a split community vote does not decide anything', async () => {
  const [ana, beto, c1, c2, c3, c4] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  await intoTiebreak(duel.id);

  const anaEvidence = await evidenceOf(duel.id, ana.user.id);
  const betoEvidence = await evidenceOf(duel.id, beto.user.id);
  // Two each: neither side reaches 60%, so nothing is decided by the community.
  assert.equal((await vote(c1, duel.id, anaEvidence, true)).status, 201);
  assert.equal((await vote(c2, duel.id, betoEvidence, true)).status, 201);
  assert.equal((await vote(c3, duel.id, anaEvidence, true)).status, 201);
  assert.equal((await vote(c4, duel.id, betoEvidence, true)).status, 201);

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 409, 'a two-two split is not a decision');

  await pastTiebreak(duel.id);
  const final = await settle(ana, duel.id);
  assert.equal((await final.json()).basis, 'tie');
  await cleanupChallenge(duel.id);
});

test('a duel in its community window is still readable by its own players', async () => {
  const [ana, beto, stranger] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  await intoTiebreak(duel.id);

  // Their Stars are still in escrow and the duel is still being decided, so a
  // "not available" page here would be the app denying the very thing it is
  // holding money for.
  for (const player of [ana, beto]) {
    const response = await fetch(`${baseUrl}/api/challenges/${duel.id}`, { headers: headers(player) });
    assert.equal(response.status, 200, 'a participant can still open the duel');
    const body = await response.json();
    assert.equal(body.status, 'matched');
  }
  // A stranger cannot read it: only the tiebreak feed publishes it, anonymously.
  assert.equal((await fetch(`${baseUrl}/api/challenges/${duel.id}`, { headers: headers(stranger) })).status, 404);

  await pastTiebreak(duel.id);
});

test('a duel the community never votes on still resolves, as a refunded tie', async () => {
  const [ana, beto] = users;
  const duel = await createMatchedDuel(ana, beto);
  await submit(ana, duel.id);
  await submit(beto, duel.id);
  await intoTiebreak(duel.id);

  assert.equal((await settle(ana, duel.id)).status, 409);
  await pastTiebreak(duel.id);

  const settled = await settle(ana, duel.id);
  assert.equal(settled.status, 200, 'the community cannot stall a duel by ignoring it');
  const body = await settled.json();
  assert.equal(body.basis, 'tie');
  assert.equal(body.status, 'refunded');
  assert.equal(body.tied, true, 'a shared trophy');
  await cleanupChallenge(duel.id);
});