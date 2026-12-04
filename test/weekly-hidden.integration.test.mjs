import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

// D3: the weekly challenge is an MVP cut. It is hidden from "Retos abiertos"
// (GET /api/challenges) and kept everywhere else: nothing is deleted.
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { MVP_SHOW } = await import('../server/mvp-cuts.mjs');

let server;
let baseUrl;
let weeklyId;

before(async () => {
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  // Same as the weekly rewards test: make the seeded weekly challenge current.
  const { rows: [weekly] } = await pool.query(`
    UPDATE challenges
    SET starts_at = date_trunc('week', now()), ends_at = date_trunc('week', now()) + interval '7 days', status = 'open'
    WHERE slug = 'weekly-30-pushups-60-seconds'
    RETURNING id, visibility
  `);
  assert.equal(weekly.visibility, 'open', 'the weekly challenge would be listed if it were not hidden');
  weeklyId = weekly.id;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('the weekly challenge is hidden from the open challenges list', async () => {
  assert.equal(MVP_SHOW.weeklyChallenge, false);
  for (const query of ['', '?status=open', '?category=fitness']) {
    const response = await fetch(`${baseUrl}/api/challenges${query}`);
    assert.equal(response.status, 200);
    const { items } = await response.json();
    assert.equal(items.some((item) => item.id === weeklyId), false, `listed with "${query}"`);
  }
});

test('hidden is not deleted: the weekly challenge still exists and is served', async () => {
  const response = await fetch(`${baseUrl}/api/challenges/weekly`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).id, weeklyId);
});
