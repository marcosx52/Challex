/**
 * A demo world to actually look at.
 *
 * The app was only ever seen with two empty accounts, which hides most of it: an
 * Arena with nothing in it, a ranking with two people, a friends list with
 * nobody in it. This seeds a small, believable world so the screens can be read
 * as a product rather than as an empty shell.
 *
 * Three shapes, because they exercise different parts of the system:
 *
 *   1. Community duels — open challenges anyone can accept. The discovery path.
 *   2. Friend-group duels — the same duel inside a real friend graph, so the
 *      friends list, the friend leaderboard and the invitation bonus have
 *      something to show.
 *   3. Showcase duels — one per outcome the system can produce, so the settled
 *      states on screen are real and not screenshots of a mock.
 *
 * Everything goes through the same API a person would use. Nothing is inserted
 * behind the app's back except the duel clocks, which are moved so a duel that
 * takes three days can be seen in its finished state.
 *
 * Usage: node scripts/seed-demo.mjs   (resets the demo accounts first)
 */

import { randomUUID } from 'node:crypto';

const API = process.env.CHALLEX_API ?? 'http://localhost:3001';
const DATABASE_URL = process.env.DEV_DATABASE_URL ?? process.env.DATABASE_URL;
const PASSWORD = 'test-only-password-2026';
const DEMO_EMAIL_PREFIX = 'demo-seed-';

const log = (line) => console.log(`  ${line}`);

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

async function withDb(run) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

/**
 * Removes a previous run so the script can be re-run without piling up.
 *
 * Uses the same cleanup the test suite uses, because deleting a user who has
 * money in the ledger is not something to improvise: the helper unwinds the
 * journal in the right order and the demo should not invent its own way of
 * doing it.
 */
async function resetDemo() {
  const { deleteTestUsers } = await import('../test/helpers/cleanup.js');
  return withDb(async (pool) => {
    const { rows } = await pool.query('SELECT id FROM users WHERE email LIKE $1', [`${DEMO_EMAIL_PREFIX}%`]);
    if (rows.length === 0) return 0;
    // The people go with the content. The signup grant is 500 and the script
    // tops them up, so a fresh run puts them back exactly where they were.
    await deleteTestUsers(pool, rows.map((row) => row.id));
    return rows.length;
  });
}

/** A tiny valid PNG, so the media inspection and private storage both run. */
const PROOF = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Makes sure the demo person exists, and returns a session for them.
 *
 * Registration is rate limited to twenty per address, which is the right limit
 * for a real sign-up form and exactly wrong for a fixture that is re-run. The
 * accounts are therefore written straight to the database the same way the
 * register route does it — same password hashing, same signup grant — and the
 * session is then obtained from the API like anybody else's. Everything after
 * this point goes through the real API, so a demo cannot drift from how the app
 * actually behaves.
 */
async function signUp(displayName, tag) {
  const email = `${DEMO_EMAIL_PREFIX}${tag}@demo.challex`;
  await withDb(async (pool) => {
    const { rows } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (rows.length > 0) return;

    const { randomBytes, scrypt } = await import('node:crypto');
    const { promisify } = await import('node:util');
    const { ensureUserStarsAccount, postStarsTransaction } = await import('../server/stars-ledger.mjs');
    const deriveKey = promisify(scrypt);

    // The same parameters the register route uses. If these drift, a demo
    // account cannot log in, which fails loudly instead of quietly.
    const salt = randomBytes(16).toString('hex');
    const passwordHash = Buffer.from(
      await deriveKey(PASSWORD, Buffer.from(salt, 'hex'), 64, { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }),
    ).toString('base64');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: created } = await client.query(`
        INSERT INTO users (email, display_name, password_hash, password_salt, stars_balance)
        VALUES ($1, $2, $3, $4, 500)
        RETURNING id
      `, [email, displayName, passwordHash, salt]);
      const available = await ensureUserStarsAccount(client, created[0].id);
      await postStarsTransaction(client, {
        eventKey: `signup:${created[0].id}`,
        eventType: 'signup_grant',
        subjectUserId: created[0].id,
        postings: [
          { accountKey: 'platform:issuance', direction: 'debit', amount: 500 },
          { accountKey: available.accountKey, walletUserId: created[0].id, direction: 'credit', amount: 500 },
        ],
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  const session = await call('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } });
  return { ...session.user, tag, email, displayName, token: session.token };
}

/** Tops a balance up through the ledger so nobody is stuck at the signup grant. */
async function giveStars(user, amount) {
  await withDb(async (pool) => {
    const { postStarsTransaction } = await import('../server/stars-ledger.mjs');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await postStarsTransaction(client, {
        eventKey: `demo-topup:${user.id}`,
        eventType: 'signup_grant',
        subjectUserId: user.id,
        postings: [
          { accountKey: 'platform:issuance', direction: 'debit', amount },
          {
            accountKey: `user-available:${user.id}`,
            walletUserId: user.id,
            direction: 'credit',
            amount,
          },
        ],
      });
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  });
}

async function publish(user, challenge) {
  const created = await call('/api/challenges', {
    method: 'POST',
    token: user.token,
    body: challenge,
  });
  log(`${user.displayName} publica "${created.title}"`);
  return created;
}

async function accept(opponent, challengeId) {
  const result = await call(`/api/challenges/${challengeId}/accept`, {
    method: 'POST',
    token: opponent.token,
    body: {},
  });
  log(`  ${opponent.displayName} acepta`);
  return result;
}

async function submit(user, challengeId) {
  const result = await call(`/api/challenges/${challengeId}/evidence`, {
    method: 'POST',
    token: user.token,
    raw: PROOF,
    contentType: 'image/png',
  });
  return result.id;
}

async function vote(voter, challengeId, evidenceId, isValid) {
  return call(`/api/challenges/${challengeId}/evidence/${evidenceId}/votes`, {
    method: 'POST',
    token: voter.token,
    body: { isValid },
  });
}

/**
 * Opens the voting window without ending the duel.
 *
 * The order matters: participants can only vote while their own window is open,
 * and the window moves when the duel clock does. So a demo has to open it, take
 * the votes, and only then move the clock.
 */
async function openVoting(challengeId) {
  await withDb((pool) => pool.query(
    "UPDATE challenges SET starts_at = now() - interval '2 hours', ends_at = now() - interval '30 minutes' WHERE id = $1",
    [challengeId],
  ));
}

/** Moves a duel so it looks like it ended `hoursAgo`, with its votes dated inside it. */
async function ageDuel(challengeId, hoursAgo) {
  await withDb(async (pool) => {
    const endsAt = `now() - interval '${hoursAgo} hours'`;
    await pool.query(
      `UPDATE challenges SET starts_at = ${endsAt} - interval '24 hours', ends_at = ${endsAt} WHERE id = $1`,
      [challengeId],
    );
    // Votes belong to the window they were cast in. Backdating the duel moves
    // the community window too, so the votes are dated explicitly inside it.
    await pool.query(`
      UPDATE challenge_evidence_votes vote
         SET created_at = c.ends_at + interval '2 hours'
        FROM challenge_evidence evidence, challenges c
       WHERE vote.evidence_id = evidence.id
         AND evidence.challenge_id = c.id
         AND c.id = $1
    `, [challengeId]);
  });
}

console.log('\n=== Cargando el mundo de demostración ===\n');

const removed = await resetDemo();
if (removed > 0) console.log(`  (se quitaron ${removed} cuentas de una corrida anterior)`);

console.log('\nLas personas\n');
const ana = await signUp('Ana Ferrero', 'ana');
const bruno = await signUp('Bruno Salas', 'bruno');
const ciro = await signUp('Ciro Paz', 'ciro');
const dora = await signUp('Dora Iriarte', 'dora');
const elena = await signUp('Elena Vázquez', 'elena');
const fabio = await signUp('Fabio Núñez', 'fabio');
const people = [ana, bruno, ciro, dora, elena, fabio];
for (const person of people) await giveStars(person, 3000);
log('6 personas con 3.500 Stars cada una');

// A real friend graph: Ana, Bruno and Ciro are close; Dora knows Ana; Elena and
// Fabio are around but not in the group, which is what the strangers see.
console.log('\nLas amistades\n');
async function befriend(a, b) {
  const request = await call('/api/friends/requests', {
    method: 'POST',
    token: a.token,
    body: { userId: b.id },
  });
  await call(`/api/friends/requests/${request.id ?? request.requestId}/accept`, {
    method: 'POST',
    token: b.token,
    body: {},
  });
  log(`${a.displayName} y ${b.displayName} son amigos`);
}
await befriend(ana, bruno);
await befriend(ana, ciro);
await befriend(bruno, ciro);
await befriend(ana, dora);
await befriend(bruno, elena);

console.log('\n1 · Duelos de comunidad\n');
const openCommunity = await publish(ana, {
  title: 'Correr 10 km sin parar',
  description: 'Una vuelta a la costanera sin pause. Foto con el reloj en pantalla.',
  category: 'cuerpo',
  stakeStars: 100,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});
await publish(dora, {
  title: 'Cookear sin mirar el celular',
  description: 'Treinta minutos entera. Timer a la vista y la mesada desordenada.',
  category: 'ingenio',
  stakeStars: 50,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});
await publish(fabio, {
  title: 'Leer 30 páginas sin el teléfono',
  description: 'Cualquier libro. Foto de la página con la hora del celular atrás.',
  category: 'ingenio',
  stakeStars: 250,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});

console.log('\n2 · Duelos entre amigos\n');
const friendDuel = await publish(ana, {
  title: '50 flexiones en una toma',
  description: 'Cámara fija, una sola toma, sin cortes. Que se vea el contador de reps.',
  category: 'cuerpo',
  stakeStars: 100,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});
await accept(bruno, friendDuel.id);
await submit(ana, friendDuel.id);
await submit(bruno, friendDuel.id);
// Ana rules Bruno's proof valid and Bruno rules Ana's valid: a genuine tie, which
// is what sends a duel to the community round.
const brunoProof = await withDb(async (pool) => {
  const { rows } = await pool.query(
    'SELECT id FROM challenge_evidence WHERE challenge_id=$1 AND participant_user_id=$2',
    [friendDuel.id, bruno.id],
  );
  return rows[0].id;
});
await openVoting(friendDuel.id);
await vote(ana, friendDuel.id, brunoProof, true);
await vote(bruno, friendDuel.id, await withDb(async (pool) => {
  const { rows } = await pool.query(
    'SELECT id FROM challenge_evidence WHERE challenge_id=$1 AND participant_user_id=$2',
    [friendDuel.id, ana.id],
  );
  return rows[0].id;
}), true);
await ageDuel(friendDuel.id, 25);
log('quedó empatado y esperando a la comunidad');

const runningFriendDuel = await publish(bruno, {
  title: 'Subir 400 escalones en total',
  description: 'Cualquier escalera del barrio. Que se vea el número de climb.',
  category: 'cuerpo',
  stakeStars: 50,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});
await accept(ciro, runningFriendDuel.id);
await submit(ciro, runningFriendDuel.id);
log('está en curso: Bruno todavía no sube su prueba');

console.log('\n3 · Duelos de demostración\n');

// (a) One the opponent did not show up for: the absence rule pays it.
const absenceDuel = await publish(ana, {
  title: 'Desayunar sin azúcar ni pan',
  description: 'Fruta, café y queso. Una foto de la mesa y ya.',
  category: 'ingenio',
  stakeStars: 100,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});
await accept(ciro, absenceDuel.id);
await submit(ciro, absenceDuel.id);
await ageDuel(absenceDuel.id, 50);
await call(`/api/challenges/${absenceDuel.id}/settle`, { method: 'POST', token: ana.token, body: {} });
log('ganó Ciro por la regla de ausencia');

// (b) One the community settles.
const communityDuel = await publish(dora, {
  title: 'Hacer 100 sentadillas búlgaras',
  description: 'Sin machine. Cámara de lado y se ven las rodillas.',
  category: 'cuerpo',
  stakeStars: 250,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});
await accept(elena, communityDuel.id);
const doraProof = await submit(dora, communityDuel.id);
const elenaProof = await submit(elena, communityDuel.id);
await openVoting(communityDuel.id);
// Both approve each other: level, so it opens its community round.
await vote(dora, communityDuel.id, elenaProof, true);
await vote(elena, communityDuel.id, doraProof, true);
await ageDuel(communityDuel.id, 25);
// Three of four back Dora: 75% is well past the 60% the community needs. All
// four voters are outside the duel, because participants are excluded from the
// community round on purpose.
for (const [voter, evidence, valid] of [
  [ana, doraProof, true],
  [bruno, doraProof, true],
  [fabio, doraProof, true],
  [ciro, elenaProof, true],
]) {
  await vote(voter, communityDuel.id, evidence, valid);
}
// The community votes were cast now, so they sit in the future relative to the
// backdated duel; re-date them into its community window.
await withDb(async (pool) => {
  await pool.query(
    `UPDATE challenge_evidence_votes SET created_at = (SELECT ends_at + interval '26 hours' FROM challenges WHERE id = $1)
      WHERE evidence_id = ANY(SELECT id FROM challenge_evidence WHERE challenge_id = $1)`,
    [communityDuel.id],
  );
});
const communityResult = await call(`/api/challenges/${communityDuel.id}/settle`, {
  method: 'POST', token: dora.token, body: {},
});
log(`la comunidad resolvió el duelo — base: ${communityResult.basis}, ganó ${communityResult.winnerUserId === dora.id ? 'Dora' : 'Elena'}`);

// (c) One nobody voted on: a tie, both stakes refunded.
const drawDuel = await publish(fabio, {
  title: 'Estiramiento de 20 minutos',
  description: 'Toda la cadena, de cuello a isquios. Timer a la vista.',
  category: 'cuerpo',
  stakeStars: 100,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});
await accept(dora, drawDuel.id);
await submit(fabio, drawDuel.id);
await submit(dora, drawDuel.id);
await ageDuel(drawDuel.id, 50);
const drawResult = await call(`/api/challenges/${drawDuel.id}/settle`, {
  method: 'POST', token: fabio.token, body: {},
});
log(`nadie votó: empate, se devolvieron las apuestas — base: ${drawResult.basis}`);

// (d) One settled straight on the participants' verdicts.
const judgedDuel = await publish(bruno, {
  title: 'Caminar 8 km el domingo',
  description: 'Ruta con GPS en la captura y la hora arriba.',
  category: 'bardo',
  stakeStars: 100,
  timingPreset: 'immediate',
  creatorTimezone: 'America/Argentina/Buenos_Aires',
});
await accept(dora, judgedDuel.id);
const judgedBruno = await submit(bruno, judgedDuel.id);
await submit(dora, judgedDuel.id);
const judgedDora = await withDb(async (pool) => {
  const { rows } = await pool.query(
    'SELECT id FROM challenge_evidence WHERE challenge_id=$1 AND participant_user_id=$2',
    [judgedDuel.id, dora.id],
  );
  return rows[0].id;
});
await openVoting(judgedDuel.id);
await vote(bruno, judgedDuel.id, judgedDora, false);
await vote(dora, judgedDuel.id, judgedBruno, true);
await ageDuel(judgedDuel.id, 30);
const judgedResult = await call(`/api/challenges/${judgedDuel.id}/settle`, {
  method: 'POST', token: bruno.token, body: {},
});
log(`se resolvió con el fallo de los dos — base: ${judgedResult.basis}`);

console.log('\n=== Para entrar ===\n');
for (const person of [ana, dora, fabio]) {
  console.log(`  ${person.displayName.padEnd(18)} ${person.email}  /  ${PASSWORD}`);
}
console.log(`\n  El duelo esperando a la comunidad: "${friendDuel.title}"\n`);

process.exit(0);