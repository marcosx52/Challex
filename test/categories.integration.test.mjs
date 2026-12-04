import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { app, pool } from '../server/index.mjs';
import { LEGACY_CATEGORY_MAP } from '../server/categories.mjs';

const runId = randomUUID().slice(0, 8);
const fixture = {
  email: 'tres-categorias@integration.test',
  displayName: 'Tres Categorias',
  password: 'test-only-password-2026',
  // Required once the +18 confirmation lands (#18); ignored by a server without it.
  adultConfirmed: true,
};
let server;
let baseUrl;
let token;
let userId;

before(async () => {
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  const existing = await pool.query('SELECT id FROM users WHERE email = $1', [fixture.email]);
  const response = existing.rowCount === 0
    ? await fetch(`${baseUrl}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fixture) })
    : await fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: fixture.email, password: fixture.password }) });
  const auth = await response.json();
  token = auth.token;
  userId = auth.user.id;
});

after(async () => {
  await pool.query('DELETE FROM challenges WHERE slug LIKE $1', [`tres-cat-${runId}-%`]);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

function insertChallenge(category, slugSuffix) {
  return pool.query(`
    INSERT INTO challenges (slug, title, description, category, visibility, reward_stars, starts_at, ends_at, created_by)
    VALUES ($1, $2, 'Reto de prueba de categorías.', $3, 'open', 0, now() - interval '1 hour', now() + interval '1 day', $4)
    RETURNING id
  `, [`tres-cat-${runId}-${slugSuffix}`, `Tres categorías ${slugSuffix}`, category, userId]);
}

test('the database only accepts the three categories', async () => {
  for (const key of ['cuerpo', 'ingenio', 'bardo']) {
    assert.equal((await insertChallenge(key, `ok-${key}`)).rowCount, 1);
  }
  for (const key of ['fitness', 'trivia', 'sport', 'otra']) {
    await assert.rejects(insertChallenge(key, `bad-${key}`), (error) => error.code === '23514', key);
  }
});

test('the migration moves a challenge of each of the 14 old keys to the table category', async () => {
  const sql = readFileSync(new URL('../db/migrations/0027_tres_categorias.sql', import.meta.url), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Put the schema back in a pre-0027 state (rows from the test above stay legal), inside this rolled-back transaction.
    await client.query('ALTER TABLE challenges DROP CONSTRAINT challenges_category_check');
    await client.query(`
      ALTER TABLE challenges ADD CONSTRAINT challenges_category_check CHECK (category IN ('cuerpo', 'ingenio', 'bardo',
        'fitness', 'running', 'dance', 'photo', 'video', 'music', 'art',
        'cook', 'gaming', 'habit', 'study', 'social', 'city', 'trivia'))
    `);
    const ids = {};
    for (const oldKey of Object.keys(LEGACY_CATEGORY_MAP)) {
      const { rows } = await client.query(`
        INSERT INTO challenges (slug, title, description, category, visibility, reward_stars, starts_at, ends_at, created_by)
        VALUES ($1, $2, 'Reto viejo para migrar.', $3, 'open', 0, now() - interval '1 hour', now() + interval '1 day', $4)
        RETURNING id
      `, [`tres-cat-${runId}-old-${oldKey}`, `Viejo ${oldKey}`, oldKey, userId]);
      ids[oldKey] = rows[0].id;
    }
    await client.query(sql);
    for (const [oldKey, newKey] of Object.entries(LEGACY_CATEGORY_MAP)) {
      const { rows } = await client.query('SELECT category, title, status FROM challenges WHERE id = $1', [ids[oldKey]]);
      assert.equal(rows[0].category, newKey, `${oldKey} -> ${newKey}`);
      assert.equal(rows[0].title, `Viejo ${oldKey}`, 'only the label changes');
      assert.equal(rows[0].status, 'open');
    }
    const { rows: left } = await client.query(
      "SELECT count(*)::int AS n FROM challenges WHERE category NOT IN ('cuerpo', 'ingenio', 'bardo')",
    );
    assert.equal(left[0].n, 0);
    // The file must leave the tightened check behind, not the relaxed one.
    for (const key of ['fitness', 'trivia']) {
      await client.query('SAVEPOINT old_key');
      await assert.rejects(
        client.query('UPDATE challenges SET category = $1 WHERE id = $2', [key, ids.fitness]),
        { code: '23514', constraint: 'challenges_category_check' },
      );
      await client.query('ROLLBACK TO SAVEPOINT old_key');
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

test('creating with an old or unknown key is refused in Spanish; the new keys work', async () => {
  const create = (category) => fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      title: `Tres categorias ${randomUUID().slice(0, 8)}`,
      description: 'Reto de integración para categorías.',
      category,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  for (const key of ['fitness', 'trivia', 'inventada', undefined]) {
    const response = await create(key);
    assert.equal(response.status, 400, String(key));
    assert.equal((await response.json()).error, 'Elegí Cuerpo, Ingenio o Bardo.');
  }
  const created = await create('bardo');
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.category, 'bardo');
  await fetch(`${baseUrl}/api/challenges/${body.id}/cancel`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
});

test('GET /api/challenges filters by category and maps old keys forward', async () => {
  await insertChallenge('ingenio', 'get-ingenio');
  await insertChallenge('cuerpo', 'get-cuerpo');
  const list = async (query) => {
    const response = await fetch(`${baseUrl}/api/challenges${query}`);
    assert.equal(response.status, 200, query);
    return (await response.json()).items.filter((item) => item.slug.startsWith(`tres-cat-${runId}-`));
  };
  const ingenio = await list('?category=ingenio');
  assert.ok(ingenio.some((item) => item.slug.endsWith('get-ingenio')));
  assert.ok(ingenio.every((item) => item.category === 'ingenio'));
  // An old key in a saved filter or link shows its new category, no error.
  for (const oldKey of ['trivia', 'study', 'photo', 'video', 'music', 'art', 'cook', 'gaming']) {
    assert.deepEqual((await list(`?category=${oldKey}`)).map((i) => i.slug).sort(), ingenio.map((i) => i.slug).sort(), oldKey);
  }
  assert.ok((await list('?category=fitness')).every((item) => item.category === 'cuerpo'));
  const bad = await fetch(`${baseUrl}/api/challenges?category=nada`);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'Elegí Cuerpo, Ingenio o Bardo.');
});
