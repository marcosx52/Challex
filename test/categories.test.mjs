import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CATEGORIES, CATEGORY_ERROR, LEGACY_CATEGORY_MAP, isCategory, normalizeCategory } from '../server/categories.mjs';

const OLD_KEYS = [
  'fitness', 'running', 'dance', 'photo', 'video', 'music', 'art',
  'cook', 'gaming', 'habit', 'study', 'social', 'city', 'trivia',
];

test('every one of the 14 old keys maps to one of the 3 categories', () => {
  assert.deepEqual(Object.keys(LEGACY_CATEGORY_MAP).sort(), [...OLD_KEYS].sort());
  for (const key of OLD_KEYS) assert.ok(CATEGORIES.includes(LEGACY_CATEGORY_MAP[key]), key);
});

test('the mapping follows the spec table', () => {
  for (const key of ['fitness', 'running', 'dance', 'habit']) assert.equal(normalizeCategory(key), 'cuerpo');
  for (const key of ['trivia', 'study', 'photo', 'video', 'music', 'art', 'cook', 'gaming']) {
    assert.equal(normalizeCategory(key), 'ingenio');
  }
  for (const key of ['social', 'city']) assert.equal(normalizeCategory(key), 'bardo');
});

test('only the 3 current keys are accepted for creating; unknown keys map to nothing', () => {
  for (const key of CATEGORIES) assert.equal(isCategory(key), true);
  for (const key of [...OLD_KEYS, 'toString', '', undefined, 3]) assert.equal(isCategory(key), false);
  assert.equal(normalizeCategory('nope'), null);
  assert.equal(normalizeCategory('constructor'), null);
  assert.equal(CATEGORY_ERROR, 'Elegí Cuerpo, Ingenio o Bardo.');
});

test('the SQL migration encodes the same table as the JS map', () => {
  const sql = readFileSync(new URL('../db/migrations/0027_tres_categorias.sql', import.meta.url), 'utf8');
  for (const [oldKey, newKey] of Object.entries(LEGACY_CATEGORY_MAP)) {
    const update = new RegExp(`UPDATE challenges SET category = '${newKey}'\\s+WHERE category IN \\(([^)]*)\\)`);
    assert.match(sql.match(update)?.[1] ?? '', new RegExp(`'${oldKey}'`), `${oldKey} -> ${newKey}`);
  }
});

test('the app shows exactly Cuerpo, Ingenio and Bardo, and maps old keys like the server', async () => {
  const app = await import('../constants/challengeCategories.ts');
  assert.deepEqual(app.CHALLENGE_CATEGORIES.map((category) => category.key), CATEGORIES);
  assert.deepEqual(app.CHALLENGE_CATEGORIES.map((category) => category.name), ['Cuerpo', 'Ingenio', 'Bardo']);
  assert.deepEqual({ ...app.LEGACY_CATEGORY_MAP }, { ...LEGACY_CATEGORY_MAP });
  for (const key of [...OLD_KEYS, ...CATEGORIES, 'nope']) {
    assert.equal(app.normalizeCategoryKey(key), normalizeCategory(key), key);
  }
});
