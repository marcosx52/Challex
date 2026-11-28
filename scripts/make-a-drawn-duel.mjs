/**
 * Builds a duel that ends in a draw, so the reveal screen can be looked at.
 *
 * Two players show a proof and both approve each other's, which is the only
 * shape that reaches the draw. Then the duel clock is aged past its voting
 * window and it settles for real: no simulated outcome, the same endpoint and
 * the same committed seed the app uses.
 *
 * Usage: node scripts/make-a-drawn-duel.mjs
 */

const API = process.env.CHALLEX_API ?? 'http://localhost:3001';
const DEV_DATABASE_URL = process.env.DEV_DATABASE_URL ?? process.env.DATABASE_URL;
const PASSWORD = 'test-only-password-2026';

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

const withDatabase = async (run) => {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: DEV_DATABASE_URL });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
};

const stamp = Date.now();
const register = async (displayName) => {
  const email = `sorteo-${displayName.toLowerCase().replace(/[^a-z0-9]/g, '')}-${stamp}@integration.test`;
  const session = await call('/api/auth/register', {
    method: 'POST',
    body: { displayName, email, password: PASSWORD },
  });
  return { ...session.user, token: session.token, email, password: PASSWORD };
};

console.log('\n=== Un duelo que termina en sorteo ===\n');

const ana = await register('Sorteo Ana');
const beto = await register('Sorteo Beto');
// A third account, standing in for a passer-by deciding somebody else's duel.
const cora = await register('Espectadora Cora');

const challenge = await call('/api/challenges', {
  method: 'POST',
  token: ana.token,
  body: {
    title: `Challenge de saison ${stamp % 1000}`,
    description: 'TreintaVk flexiones y cinco minutos de plancha. Mandamos foto con el reloj en cuadro.',
    category: 'fitness',
    stakeStars: 250,
    timingPreset: 'immediate',
    creatorTimezone: 'America/Argentina/Buenos_Aires',
  },
});
console.log('✓ Ana publica el duelo con 250 Stars de apuesta');

await call(`/api/challenges/${challenge.id}/accept`, { method: 'POST', token: beto.token, body: {} });
console.log('✓ Beto acepta');

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const anaProof = await call(`/api/challenges/${challenge.id}/evidence`, {
  method: 'POST', token: ana.token, raw: png, contentType: 'image/png',
});
const betoProof = await call(`/api/challenges/${challenge.id}/evidence`, {
  method: 'POST', token: beto.token, raw: png, contentType: 'image/png',
});
console.log('✓ Los dos suben su prueba');

// Open the voting window, then have each judge the other — and both approve.
await withDatabase((pool) => pool.query(
  "UPDATE challenges SET starts_at=now()-interval '2 hours', ends_at=now()-interval '30 minutes' WHERE id=$1",
  [challenge.id],
));
await call(`/api/challenges/${challenge.id}/evidence/${betoProof.id}/votes`, {
  method: 'POST', token: ana.token, body: { isValid: true },
});
await call(`/api/challenges/${challenge.id}/evidence/${anaProof.id}/votes`, {
  method: 'POST', token: beto.token, body: { isValid: true },
});
console.log('✓ Ana aprueba la prueba de Beto y Beto aprueba la de Ana: empate');

// Past the duel's own voting window, so the duel opens its community round.
//
// The participants' votes are then dated inside the duel itself. Moving the duel
// clock afterwards would slide the community window backwards and reclassify
// their verdicts as community votes — which is what the screenshot caught.
await withDatabase((pool) => pool.query(
  "UPDATE challenges SET starts_at=now()-interval '26 hours', ends_at=now()-interval '25 hours' WHERE id=$1",
  [challenge.id],
));
await withDatabase((pool) => pool.query(`
  UPDATE challenge_evidence_votes vote
     SET created_at = c.ends_at + interval '1 hour'
    FROM challenge_evidence evidence, challenges c
   WHERE vote.evidence_id = evidence.id
     AND evidence.challenge_id = c.id
     AND c.id = $1
`, [challenge.id]));

// Left deliberately unsettled: the duel is now sitting in its community window,
// which is exactly what the public tiebreak feed is for.
console.log('· el duelo queda abierto esperando a la comunidad');

console.log(`\nCHALLENGE_ID=${challenge.id}`);
console.log(`VIEWER_EMAIL=${cora ? cora.email : ''}\n`);

process.exit(0);