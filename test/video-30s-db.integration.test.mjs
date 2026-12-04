import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

// Migration 0026: the database agrees with the API on the 30 s video limit.
// Every write runs inside a transaction that is rolled back, so nothing stays.

const client = new pg.Client({ connectionString: getTestDatabaseUrl() });

before(() => client.connect());
after(() => client.end());

async function insertVideo(durationMs) {
  await client.query('BEGIN');
  try {
    const { rows: [user] } = await client.query(
      `INSERT INTO users (email, display_name, password_hash, password_salt, stars_balance)
       VALUES ('video-30s-' || gen_random_uuid() || '@integration.test', 'Video 30s', 'x', 'x', 0)
       RETURNING id`,
    );
    const { rows: [challenge] } = await client.query(
      "SELECT id FROM challenges WHERE slug = 'weekly-30-pushups-60-seconds'",
    );
    await client.query(
      `INSERT INTO challenge_evidence
         (challenge_id, participant_user_id, storage_key, media_type, byte_size, duration_ms, media_delete_after)
       VALUES ($1, $2, gen_random_uuid()::text, 'video/mp4', 1000, $3, now() + interval '1 day')`,
      [challenge.id, user.id, durationMs],
    );
  } finally {
    await client.query('ROLLBACK');
  }
}

test('the database accepts a video of up to 30.5 seconds', async () => {
  await insertVideo(30_000);
  await insertVideo(30_500);
});

test('the database refuses a video longer than 30.5 seconds', async () => {
  for (const durationMs of [30_501, 60_000]) {
    await assert.rejects(insertVideo(durationMs), { code: '23514', constraint: 'challenge_evidence_check' });
  }
});

test('the weekly challenge asks for 30 seconds', async () => {
  const { rows: [challenge] } = await client.query(
    "SELECT title FROM challenges WHERE slug = 'weekly-30-pushups-60-seconds'",
  );
  assert.equal(challenge.title, '30 flexiones en 30 segundos');
});
