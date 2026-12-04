import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';
import { deletePrivateEvidence } from '../server/evidence-media.mjs';
import { awardDueWeeklyChallengeRewards } from '../server/weekly-challenge-rewards.mjs';

const runId = randomUUID().slice(0, 8);
const fixtures = ['proof-a', 'proof-b', 'proof-c', 'voter-a', 'voter-b'].map((role) => ({
  email: `t013-${runId}-${role}@integration.test`,
  displayName: `T013 ${role}`,
  password: 'test-only-password-2026',
  adultConfirmed: true,
}));
let server;
let baseUrl;
let users;
let challengeId;

async function auth(fixture) {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fixture),
  });
  assert.equal(response.status, 201);
  return response.json();
}

function headers(user) {
  return { Authorization: `Bearer ${user.token}` };
}

async function upload(user) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/evidence`, {
    method: 'POST', headers: { ...headers(user), 'Content-Type': 'image/jpeg' },
    body: Buffer.from([0xff, 0xd8, 0xff, 0x01]),
  });
}

async function vote(user, evidenceId, isValid) {
  return fetch(`${baseUrl}/api/challenges/${challengeId}/evidence/${evidenceId}/votes`, {
    method: 'POST',
    headers: { ...headers(user), 'Content-Type': 'application/json' },
    body: JSON.stringify({ isValid }),
  });
}

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  users = await Promise.all(fixtures.map(auth));
  await pool.query(`
    UPDATE challenges
    SET starts_at = date_trunc('week', now()), ends_at = date_trunc('week', now()) + interval '7 days', status = 'open'
    WHERE slug = 'weekly-30-pushups-60-seconds'
  `);
  const weeklyChallenge = await fetch(`${baseUrl}/api/challenges/weekly`);
  assert.equal(weeklyChallenge.status, 200);
  assert.equal((await weeklyChallenge.json()).slug, 'weekly-30-pushups-60-seconds');
  const inserted = await pool.query(`
    INSERT INTO challenges (slug, title, description, category, visibility, reward_stars,
                            starts_at, ends_at, participation_mode)
    VALUES ($1, $2, 'Prueba individual semanal.', 'fitness', 'open', 250,
            now() - interval '1 hour', now() + interval '1 hour', 'weekly')
    RETURNING id
  `, [`t013-${runId}`, `T013-${runId}`]);
  challengeId = inserted.rows[0].id;
});

after(async () => {
  if (challengeId) {
    const files = await pool.query(`
      SELECT id, storage_key FROM challenge_evidence
      WHERE challenge_id = $1 AND storage_key IS NOT NULL
    `, [challengeId]);
    for (const file of files.rows) {
      await deletePrivateEvidence(file.storage_key);
      await pool.query(`
        UPDATE challenge_evidence SET storage_key = NULL, purged_at = clock_timestamp()
        WHERE id = $1
      `, [file.id]);
    }
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('weekly proof is individual, votes close before an exact-once platform award, and inconclusive entries earn none', async () => {
  const [proofA, proofB, proofC, voterA, voterB] = users;
  const beforeWallet = await pool.query('SELECT available_stars FROM stars_wallets WHERE user_id = $1', [proofA.user.id]);

  const uploadedA = await upload(proofA);
  assert.equal(uploadedA.status, 201);
  const evidenceA = await uploadedA.json();
  assert.equal((await upload(proofA)).status, 409);
  assert.equal((await vote(proofA, evidenceA.id, true)).status, 403);

  const uploadedB = await upload(proofB);
  assert.equal(uploadedB.status, 201);
  const evidenceB = await uploadedB.json();
  const uploadedC = await upload(proofC);
  assert.equal(uploadedC.status, 201);
  const evidenceC = await uploadedC.json();

  assert.equal((await vote(voterA, evidenceA.id, true)).status, 409, 'votes stay closed while the challenge is running');
  await pool.query(`
    UPDATE challenges SET starts_at = now() - interval '2 hours', ends_at = now() - interval '30 minutes'
    WHERE id = $1
  `, [challengeId]);
  assert.equal((await upload(voterB)).status, 409, 'late weekly evidence is rejected');
  await pool.query(`
    UPDATE challenge_evidence SET submitted_at = (SELECT ends_at - interval '1 minute' FROM challenges WHERE id=$1)
    WHERE challenge_id = $1
  `, [challengeId]);

  assert.equal((await vote(proofA, evidenceA.id, true)).status, 403);
  assert.equal((await vote(voterA, evidenceA.id, true)).status, 201);
  assert.equal((await vote(voterA, evidenceA.id, false)).status, 409);
  assert.equal((await vote(voterB, evidenceA.id, true)).status, 201);
  assert.equal((await vote(proofB, evidenceA.id, false)).status, 201);

  assert.equal((await vote(voterA, evidenceB.id, false)).status, 201);
  assert.equal((await vote(voterB, evidenceB.id, false)).status, 201);
  assert.equal((await vote(proofA, evidenceB.id, true)).status, 201);

  assert.equal((await vote(voterA, evidenceC.id, true)).status, 201);
  assert.equal((await vote(voterB, evidenceC.id, true)).status, 201);

  assert.deepEqual(await awardDueWeeklyChallengeRewards(pool, { challengeIds: [challengeId] }), [], 'award waits until the full vote window closes');
  await pool.query(`
    UPDATE challenges SET starts_at = now() - interval '26 hours', ends_at = now() - interval '25 hours'
    WHERE id = $1
  `, [challengeId]);
  await pool.query(`
    UPDATE challenge_evidence SET submitted_at = (SELECT ends_at - interval '1 minute' FROM challenges WHERE id=$1)
    WHERE challenge_id = $1
  `, [challengeId]);
  const concurrentResults = await Promise.all([
    awardDueWeeklyChallengeRewards(pool, { challengeIds: [challengeId] }),
    awardDueWeeklyChallengeRewards(pool, { challengeIds: [challengeId] }),
  ]);
  const results = concurrentResults.flat();
  assert.deepEqual(results.map(({ outcome, rewardStars }) => [outcome, rewardStars]).sort(), [
    ['inconclusive', 0], ['inconclusive', 0], ['validated', 250],
  ]);
  assert.deepEqual(await awardDueWeeklyChallengeRewards(pool, { challengeIds: [challengeId] }), [], 'repeat processing is a no-op');

  const afterWallet = await pool.query('SELECT available_stars FROM stars_wallets WHERE user_id = $1', [proofA.user.id]);
  assert.equal(Number(afterWallet.rows[0].available_stars) - Number(beforeWallet.rows[0].available_stars), 250);
  const award = await pool.query(`
    SELECT transaction.event_type, transaction.challenge_id, posting.direction, posting.amount::int AS amount
    FROM stars_ledger_transactions transaction
    JOIN stars_ledger_postings posting ON posting.transaction_id = transaction.id
    WHERE transaction.event_key = $1
    ORDER BY posting.direction
  `, [`weekly-reward:${challengeId}:${proofA.user.id}`]);
  assert.equal(award.rowCount, 2);
  assert.deepEqual(award.rows.map(({ direction, amount }) => [direction, amount]).sort(), [['credit', 250], ['debit', 250]]);
  const stored = await pool.query('SELECT outcome, reward_event_key FROM weekly_challenge_results WHERE evidence_id = ANY($1::uuid[])', [[evidenceA.id, evidenceB.id, evidenceC.id]]);
  assert.equal(stored.rows.length, 3);
});
