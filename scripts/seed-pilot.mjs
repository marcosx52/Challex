/**
 * Accounts for handing to people, plus a world they can actually play.
 *
 * The demo seed creates six people who all share one password, which is no use
 * when several of you want to play at once: one person logs in and the others are
 * fighting the same session. This makes one account per person instead, so the
 * same pilot can be run from two machines side by side.
 *
 * The passwords are short on purpose. This is a closed pilot on a trusted LAN,
 * and a list somebody has to read off a screen should not be the hard part. The
 * trade is real and worth naming: anyone who reads this file, this chat, or the
 * console output can sign in as anybody here. That is fine for a week with people
 * you know, and it is the wrong setup the moment it is not.
 *
 * Everything after the account exists goes through the real API, exactly as
 * seed-demo.mjs does, so the pilot cannot drift from how the app behaves for
 * anybody else.
 *
 * Usage: node scripts/seed-pilot.mjs [--password <clave>] [--stars <n>]
 */

import { randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const API = process.env.PILOT_API || 'http://127.0.0.1:3001';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : args[at + 1];
};

const PASSWORD = flag('password', 'challex');
const STARS = Number(flag('stars', 2000));

/**
 * Who is playing.
 *
 * Each has an email that says who it is, because six people sharing one password
 * on six machines is how you end up debugging somebody else's session.
 */
const PEOPLE = [
  { name: 'Ana', full: 'Ana Ferrero' },
  { name: 'Bruno', full: 'Bruno Salas' },
  { name: 'Ciro', full: 'Ciro Paz' },
  { name: 'Dora', full: 'Dora Iriarte' },
  { name: 'Elena', full: 'Elena Vázquez' },
  { name: 'Fabio', full: 'Fabio Núñez' },
];

const emailFor = (name) => `pilot-${name.toLowerCase()}@challex.test`;

/** A one-pixel PNG. The evidence route wants a real image, not an empty body. */
const PROOF = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const log = (message) => console.log(message);

async function call(path, { method = 'GET', token, body, raw, contentType } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body || raw ? { 'Content-Type': contentType || 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    ...(raw ? { body: raw } : {}),
  });
  const text = await response.text();
  if (response.status >= 400) throw new Error(`${method} ${path} → ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function withDb(run) {
  // A pool per call, not the server's. The server's pool is a module singleton,
  // so importing it and ending it here closes it for every later call — which
  // fails on the second account with "Called end on pool more than once".
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

/**
 * Creates the account if it is missing, then tops the balance up through the
 * ledger.
 *
 * Registration is limited to twenty per address, which is right for a sign-up
 * form and wrong for a fixture that gets re-run, so these are written the way the
 * register route writes them: same scrypt parameters, same signup grant, same
 * ledger entry. If those parameters ever drift from the route's, the account
 * cannot log in and this fails loudly rather than quietly.
 */
async function ensureAccount(person) {
  const email = emailFor(person.name);

  await withDb(async (pool) => {
    const { rows } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (rows.length > 0) return;

    const { ensureUserStarsAccount, postStarsTransaction } = await import('../server/stars-ledger.mjs');
    const salt = randomBytes(16).toString('hex');
    const passwordHash = Buffer.from(
      await deriveKey(PASSWORD, Buffer.from(salt, 'hex'), 64, { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }),
    ).toString('base64');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: created } = await client.query(
        `INSERT INTO users (email, display_name, password_hash, password_salt, stars_balance)
         VALUES ($1, $2, $3, $4, 0) RETURNING id`,
        [email, person.full, passwordHash, salt],
      );
      const available = await ensureUserStarsAccount(client, created[0].id);
      await postStarsTransaction(client, {
        eventKey: `signup:${created[0].id}`,
        eventType: 'signup_grant',
        subjectUserId: created[0].id,
        postings: [
          { accountKey: 'platform:issuance', direction: 'debit', amount: STARS },
          { accountKey: available.accountKey, walletUserId: created[0].id, direction: 'credit', amount: STARS },
        ],
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    log(`  creada ${person.full}`);
  });

  // A session from the real route, so the world below is built by the same door a
  // person walks through.
  const session = await call('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  return { ...person, email, token: session.token, userId: session.user.id };
}

/** A duel that is waiting to be accepted, so there is something to pick up. */
async function publishOpenDuel(creator, spec) {
  return call('/api/challenges', { method: 'POST', token: creator.token, body: spec });
}

/** A duel already under way, so voting and the draw screen can be tried too. */
async function publishLiveDuel(creator, opponent, spec) {
  const created = await call('/api/challenges', {
    method: 'POST',
    token: creator.token,
    body: { ...spec, timingPreset: 'immediate' },
  });
  await call(`/api/challenges/${created.id}/accept`, { method: 'POST', token: opponent.token, body: {} });
  return created;
}

async function main() {
  log(`Contraseña para todas: ${PASSWORD}`);
  log(`Saldo inicial: ${STARS} Stars\n`);

  log('Cuentas');
  const people = [];
  for (const person of PEOPLE) {
    people.push(await ensureAccount(person));
  }
  log('');

  const byName = Object.fromEntries(people.map((person) => [person.name, person]));

  log('Duelos abiertos para aceptar');

  // Each of these is left open on purpose: the person you hand the phone to can
  // accept it and play the whole loop themselves, which is the thing worth
  // watching during a pilot.
  const openSpecs = [
    { creator: byName.Fabio, title: 'Leer 30 páginas sin el teléfono', stakeStars: 100, category: 'study', description: 'Cualquier libro. Foto de la página con la hora del celular atrás.', opponentHint: byName.Ana },
    { creator: byName.Dora, title: 'Correr 5 km sin parar', stakeStars: 250, category: 'running', description: 'Una sola foto o un video. Sin pausas.', opponentHint: byName.Bruno },
    { creator: byName.Ciro, title: 'Cocinar algo sin usar el celular', stakeStars: 50, category: 'cook', description: 'El plato terminado, con la receta a mano.', opponentHint: byName.Elena },
    { creator: byName.Elena, title: '20 flexiones en una sola toma', stakeStars: 250, category: 'fitness', description: 'Un video, sin cortes.', opponentHint: byName.Ciro },
    { creator: byName.Bruno, title: 'Hacer 100 abdominales', stakeStars: 50, category: 'fitness', description: 'Un video donde se vea la serie completa.', opponentHint: byName.Dora },
  ];

  const openIds = [];
  for (const spec of openSpecs) {
    try {
      const created = await publishOpenDuel(spec.creator, {
        title: spec.title,
        description: spec.description,
        category: spec.category,
        stakeStars: spec.stakeStars,
        timingPreset: 'immediate',
      });
      openIds.push(created.id);
      log(`  "${spec.title}" — ${spec.creator.name} contra quien la acepte (${spec.stakeStars} ⭐)`);
    } catch (error) {
      log(`  no se pudo publicar "${spec.title}": ${error.message}`);
    }
  }

  log('\nDuelos ya empezados');

  // One live duel, so there is something to judge without waiting a day. Both
  // sides have already put a proof in, which is the state nobody reaches by
  // accident.
  const liveSpecs = [
    { creator: byName.Fabio, opponent: byName.Ana, title: 'Bajar 10 kg en una semana', stakeStars: 500, category: 'fitness', description: 'Fotos del antes y el después, con la balanza.' },
    { creator: byName.Dora, opponent: byName.Bruno, title: 'Escribir un cuento de miedo', stakeStars: 100, category: 'art', description: 'Máximo 500 palabras. Se lee entero.' },
  ];

  const liveIds = [];
  for (const spec of liveSpecs) {
    try {
      const created = await publishLiveDuel(spec.creator, spec.opponent, {
        title: spec.title,
        description: spec.description,
        category: spec.category,
        stakeStars: spec.stakeStars,
      });

      // Both sides submit, which is the state where the judging UI is worth
      // looking at. Without this the duel looks accepted but there is nothing to
      // vote on.
      for (const side of [spec.creator, spec.opponent]) {
        try {
          await call(`/api/challenges/${created.id}/evidence`, {
            method: 'POST',
            token: side.token,
            raw: PROOF,
            contentType: 'image/png',
          });
        } catch (error) {
          log(`  ${side.name} no pudo subir su prueba: ${error.message}`);
        }
      }

      liveIds.push(created.id);
      log(`  "${spec.title}" — ${spec.creator.name} vs ${spec.opponent.name}, los dos con prueba (${spec.stakeStars} ⭐)`);
    } catch (error) {
      log(`  no se pudo preparar "${spec.title}": ${error.message}`);
    }
  }

  log('\nPara entrar');
  for (const person of people) {
    log(`  ${person.full.padEnd(16)} ${person.email.padEnd(28)} ${PASSWORD}`);
  }
  log(`\nAbre ${API.replace('127.0.0.1:3001', '<tu-ip-de-la-lan>:8081')} y usá cualquiera de esas cuentas.`);
  log('Avanzá los dots hasta el final y tocá EMPEZAR.');
  log('\nPara jugar de verdad: abrí un duelo, aceptalo con otra cuenta y subí una prueba.');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
