/**
 * The three challenge categories and the map from the 14 old keys.
 * Migration 0027 applies the same table in SQL; test/categories.test.mjs keeps
 * both in step.
 */
export const CATEGORIES = ['cuerpo', 'ingenio', 'bardo'];

export const LEGACY_CATEGORY_MAP = Object.freeze({
  fitness: 'cuerpo',
  running: 'cuerpo',
  dance: 'cuerpo',
  habit: 'cuerpo',
  trivia: 'ingenio',
  study: 'ingenio',
  photo: 'ingenio',
  video: 'ingenio',
  music: 'ingenio',
  art: 'ingenio',
  cook: 'ingenio',
  gaming: 'ingenio',
  social: 'bardo',
  city: 'bardo',
});

export const CATEGORY_ERROR = 'Elegí Cuerpo, Ingenio o Bardo.';

/** The current category for a key, or null when the key is unknown. Old keys map forward. */
export function normalizeCategory(key) {
  if (typeof key !== 'string') return null;
  if (CATEGORIES.includes(key)) return key;
  return Object.hasOwn(LEGACY_CATEGORY_MAP, key) ? LEGACY_CATEGORY_MAP[key] : null;
}

/** A key a client may send when creating: only the three current ones. */
export function isCategory(key) {
  return typeof key === 'string' && CATEGORIES.includes(key);
}
