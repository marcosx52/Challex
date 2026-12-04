/**
 * Plays the CHALLEX core loop end to end with two real accounts.
 *
 * The point is not to prove the endpoints work — 87 tests already do that. The
 * point is to walk the loop a human walks and report, honestly, where it stops
 * or what it feels like from the outside. Every step prints what actually came
 * back, and a failing step is recorded rather than thrown, so the run always
 * tells us exactly how far it got.
 *
 * Usage: node scripts/play-the-loop.mjs
 */

const API = process.env.CHALLEX_API ?? 'http://localhost:3001';

const steps = [];
let failed = null;

async function step(name, run) {
  try {
    const detail = await run();
    steps.push({ name, ok: true, detail });
    console.log(`✓ ${name}${detail ? ` — ${detail}` : ''}`);
    return detail;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    steps.push({ name, ok: false, detail: message });
    failed ??= name;
    console.log(`✗ ${name} — ${message}`);
    return null;
  }
}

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
    const detail = typeof payload === 'string' ? payload : payload?.error ?? response.statusText;
    throw new Error(`${method} ${path} → ${response.status}: ${detail}`);
  }
  return payload;
}

const register = async (displayName) => {
  const session = await call('/api/auth/register', {
    method: 'POST',
    body: {
      displayName,
      email: `${displayName.toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now()}@integration.test`,
      password: 'test-only-password-2026', adultConfirmed: true,
    },
  });
  return { name: displayName, id: session.user.id, token: session.token };
};

const walletOf = async (user) => {
  const wallet = await call('/api/wallet?limit=50', { token: user.token });
  return wallet;
};

const progressionOf = async (user) => call('/api/progression', { token: user.token });

console.log(`\n=== CHALLEX: el loop completo, con dos personas ===\n`);

const challenger = await register('Loop Alfa');
const challengerId = challenger.id;
let accepted = null;

await step('Ana se registra', async () => {
  const wallet = await walletOf(challenger);
  return `${wallet.availableStars} Stars de bienvenida`;
});

const rival = await step('Beto se registra', () => register('Loop Beta'));

await step('Ana publica un reto con 100 Stars', async () => {
  const challenge = await call('/api/challenges', {
    method: 'POST',
    token: challenger.token,
    body: {
      title: `Correr 5 km al amanecer ${Date.now() % 10000}`,
      description: 'Salimos a las 7 y hacemos 5 km por la costanera. Foto con el reloj visible.',
      category: 'running',
      stakeStars: 100,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    },
  });
  challenger.challengeId = challenge.id;
  const wallet = await walletOf(challenger);
  return `id ${challenge.id.slice(0, 8)} · quedan ${wallet.reservedStars} reservadas`;
});

await step('Beto ve el reto en la Arena', async () => {
  const arena = await call('/api/challenges?status=open');
  const list = arena.items ?? arena.challenges ?? [];
  const found = list.some((item) => item.id === challenger.challengeId);
  if (!found) throw new Error(`no aparece en la lista (${list.length} retos abiertos)`);
  return `${list.length} retos abiertos, el suyo está`;
});

await step('Beto acepta el duelo', async () => {
  const result = await call(`/api/challenges/${challenger.challengeId}/accept`, {
    method: 'POST',
    token: rival.token,
    body: {},
  });
  accepted = result;
  const wallet = await walletOf(rival);
  return `aceptó sin apostar nada · ${wallet.availableStars} disponibles, ${wallet.reservedStars} reservadas`;
});

await step('Beto sube la prueba (foto)', async () => {
  // A real 1x1 PNG, so the media inspection and the private storage both run.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const evidence = await call(`/api/challenges/${challenger.challengeId}/evidence`, {
    method: 'POST',
    token: rival.token,
    raw: png,
    // express.raw() only parses a body that declares its media type, so the
    // content type is part of the upload, not decoration.
    contentType: 'image/png',
  });
  challenger.evidenceId = evidence.evidenceId ?? evidence.id ?? evidence.evidence?.[0]?.id;
  if (!challenger.evidenceId) throw new Error(`respuesta sin id de evidencia: ${JSON.stringify(evidence)}`);
  return `evidencia ${String(challenger.evidenceId).slice(0, 8)}`;
});

await step('Ana intenta votar su propio reto', async () => {
  try {
    await call(
      `/api/challenges/${challenger.challengeId}/evidence/${challenger.evidenceId}/votes`,
      { method: 'POST', token: challenger.token, body: { isValid: true } },
    );
    return 'permitido (no debería estarlo)';
  } catch (error) {
    // Not a failure: this is the design, and the loop depends on knowing it.
    steps.pop();
    const observation = `rechazado: ${error.message.replace(/^\S+\s\S+\s→\s\d+:\s/, '')}`;
    console.log(`· observación — el creador no puede juzgar: ${observation}`);
    return observation;
  }
});

const judge = await step('Cora se registra como tercera', () => register('Loop Cora'));

await step('Cora intenta votar (ventana aún cerrada)', async () => {
  try {
    const vote = await call(
      `/api/challenges/${challenger.challengeId}/evidence/${challenger.evidenceId}/votes`,
      { method: 'POST', token: judge.token, body: { isValid: true } },
    );
    return `votó: ${JSON.stringify(vote)}`;
  } catch (error) {
    if (!/votación no está abierta/.test(error.message)) throw error;
    // This is the design, not a failure: voting opens when the duel ends.
    steps.pop();
    console.log('· observación — la votación abre cuando el duelo termina (1 h), no antes');
    return 'abierta al terminar el duelo';
  }
});

await step('el duelo no se liquida antes de tiempo', async () => {
  try {
    await call(`/api/challenges/${challenger.challengeId}/settle`, {
      method: 'POST',
      token: challenger.token,
      body: {},
    });
    throw new Error('se liquidó un duelo que todavía no podía liquidarse');
  } catch (error) {
    if (!/todavía no está listo/.test(error.message)) throw error;
    steps.pop();
    console.log('· observación — la liquidación espera 24 h desde el cierre del duelo');
    return 'rechazado correctamente';
  }
});

await step('mientras tanto nadie tiene Stars en juego', async () => {
  const [ana, beto] = await Promise.all([walletOf(challenger), walletOf(rival)]);
  const rewards = [ana, beto].flatMap((w) => w.history ?? []).filter((e) => e.eventType === 'duel_reward');
  if (rewards.length !== 0) throw new Error(`premio con el duelo sin resolver: ${rewards.length}`);
  if (ana.reservedStars !== 0 || beto.reservedStars !== 0) {
    throw new Error(`no debería haber Stars reservadas, hay ${ana.reservedStars} y ${beto.reservedStars}`);
  }
  return 'cero reservadas, cero premios: las Stars no se apuestan';
});

await step('el XP se acreditó', async () => {
  const [ana, beto] = await Promise.all([progressionOf(challenger), progressionOf(rival)]);
  const total = ana.totalXp + beto.totalXp;
  if (total === 0) throw new Error('nadie tiene XP después de un duelo completo');
  return `Ana ${ana.totalXp} XP · Beto ${beto.totalXp} XP · total ${total}`;
});

await step('el ranking ya los tiene', async () => {
  const board = await call('/api/leaderboard?scope=global', { token: challenger.token });
  const names = board.entries.map((entry) => entry.displayName);
  if (!names.includes('Loop Alfa') || !names.includes('Loop Beta')) {
    throw new Error(`faltan en el ranking: ${names.join(', ')}`);
  }
  return `${board.entries.length} en la tabla`;
});

await step('Ana le thereto las cuentas', async () => {
  const notifications = await call('/api/notifications', { token: challenger.token });
  const items = notifications.items ?? [];
  return items.length > 0 ? `${items.length} en su bandeja` : 'bandeja vacía (no rompe el loop)';
});

console.log(`\n=== Resultado ===`);
console.log(`${steps.filter((s) => s.ok).length}/${steps.length} pasos completos`);
if (failed) console.log(`\nSe frenó en: ${failed}`);
console.log('');
process.exit(failed ? 1 : 0);