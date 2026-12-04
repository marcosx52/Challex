/**
 * Resolves one real duel, end to end, and prints what happened to the money.
 *
 * The core loop takes about 25 hours to settle, so this script plays the duel
 * for real and then moves the duel clock past its voting window the way a
 * day would have. Nothing about the settlement is simulated: the same endpoint,
 * the same ledger, the same rule the app will use in a day.
 *
 * Usage: node scripts/resolve-a-duel.mjs
 * Prints the challenge id and both tokens' users so a screenshot can be taken
 * from inside the app.
 */

import { randomUUID } from 'node:crypto';

const API = process.env.CHALLEX_API ?? 'http://localhost:3001';
const DEV_DATABASE_URL = process.env.DEV_DATABASE_URL ?? process.env.DATABASE_URL;

async function call(path, { method = 'GET', token, body, raw, contentType } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (contentType) headers['Content-Type'] = contentType;
  else if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = text;
  }
  if (!response.ok) {
    throw new Error(`${method} ${path} → ${response.status}: ${typeof payload === 'string' ? payload : payload?.error}`);
  }
  return payload;
}

const balance = async (userId) => {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: DEV_DATABASE_URL });
  try {
    const { rows } = await pool.query(
      'SELECT available_stars::text AS available, reserved_stars::text AS reserved FROM stars_wallets WHERE user_id=$1',
      [userId],
    );
    return rows[0];
  } finally {
    await pool.end();
  }
};

/** Moves the duel clock past its voting window, the way 25 real hours would. */
async function ageTheDuel(challengeId) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: DEV_DATABASE_URL });
  try {
    await pool.query(
      "UPDATE challenges SET starts_at=now()-interval '26 hours', ends_at=now()-interval '25 hours' WHERE id=$1",
      [challengeId],
    );
  } finally {
    await pool.end();
  }
}

const stamp = Date.now();
const PASSWORD = 'test-only-password-2026';

/** Registers a player and keeps the real email, so it can be logged into later. */
const register = async (displayName) => {
  const email = `duelo-${displayName.toLowerCase().replace(/[^a-z0-9]/g, '')}-${stamp}@integration.test`;
  const session = await call('/api/auth/register', {
    method: 'POST',
    body: { displayName, email, password: PASSWORD, adultConfirmed: true },
  });
  return { ...session.user, token: session.token, email, password: PASSWORD };
};

console.log('\n=== Un duelo, resuelto de verdad ===\n');

const ana = await register('Duelo Ana');
const beto = await register('Duelo Beto');

const challenge = await call('/api/challenges', {
  method: 'POST',
  token: ana.token,
  body: {
    title: `Correr 5 km al amanecer ${stamp % 1000}`,
    description:
      'Salimos a las 7 por la costanera y hacemos 5 km. Foto con el reloj en pantalla y la hora puesta.',
    category: 'running',
    stakeStars: 100,
    timingPreset: 'immediate',
    creatorTimezone: 'America/Argentina/Buenos_Aires',
  },
});
console.log(`✓ Ana publica el duelo con 100 Stars de apuesta`);

await call(`/api/challenges/${challenge.id}/accept`, { method: 'POST', token: beto.token, body: {} });
console.log('✓ Beto acepta y reserva sus 100');

const before = {
  ana: await balance(ana.id),
  beto: await balance(beto.id),
};
console.log(`  Ana  → ${before.ana.available} disponibles, ${before.ana.reserved} reservadas`);
console.log(`  Beto → ${before.beto.available} disponibles, ${before.beto.reserved} reservadas`);

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
await call(`/api/challenges/${challenge.id}/evidence`, {
  method: 'POST',
  token: beto.token,
  raw: png,
  contentType: 'image/png',
});
console.log('✓ Beto sube la prueba con el reloj visible');

// Ana never uploads. Under the absence rule that is the whole story, and the
// duel must not be able to end as "nobody did anything".
await ageTheDuel(challenge.id);
console.log('· el duelo cumple su hora y cierra su ventana de votación');

const settled = await call(`/api/challenges/${challenge.id}/settle`, {
  method: 'POST',
  token: ana.token,
  body: {},
});
console.log(`✓ se liquida — base: ${settled.basis}`);

const after = {
  ana: await balance(ana.id),
  beto: await balance(beto.id),
};
console.log(`  Ana  → ${after.ana.available} disponibles  (${Number(after.ana.available) - Number(before.ana.available) >= 0 ? '+' : ''}${Number(after.ana.available) - Number(before.ana.available)})`);
console.log(`  Beto → ${after.beto.available} disponibles  (+${Number(after.beto.available) - Number(before.beto.available)})`);

const winner = settled.winnerUserId === beto.id ? 'Beto' : 'Ana';
console.log(`\nGanó ${winner}: presenting the proof is worth something now.`);
const winnerAccount = winner === 'Beto' ? beto : ana;
const loserAccount = winner === 'Beto' ? ana : beto;

// Enough for the caller to log into the app as either player.
console.log(`\nCHALLENGE_ID=${challenge.id}`);
console.log(`WINNER_EMAIL=${winnerAccount.email}`);
console.log(`WINNER_PASSWORD=${PASSWORD}`);
console.log(`WINNER_ID=${settled.winnerUserId}`);
console.log(`LOSER_EMAIL=${loserAccount.email}\n`);

process.exit(0);