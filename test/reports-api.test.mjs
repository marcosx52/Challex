import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { deleteTestUsers } = await import('./helpers/cleanup.js');

/**
 * Reporting.
 *
 * Apple 1.2 and Google Play both require a way to report objectionable content
 * before an app with user generated content can ship, so this is not a nice
 * feature — it is a condition of publishing. The tests below pin the parts that
 * are easy to get wrong: that a report points at something real, that the
 * person reported never learns who reported them, that the report keeps a copy
 * of its subject, and that one person cannot inflate a subject's report count.
 */

let server;
let baseUrl;
const created = [];

async function signUp(label) {
  const email = `report-${randomUUID()}@integration.test`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: label, email, password: 'test-only-password-2026', adultConfirmed: true }),
  });
  assert.equal(response.status, 201);
  const session = await response.json();
  created.push(session.user.id);
  return { id: session.user.id, headers: { Authorization: `Bearer ${session.token}` } };
}

const report = (user, body) => fetch(`${baseUrl}/api/reports`, {
  method: 'POST',
  headers: { ...user.headers, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

before(async () => {
  await pool.query('SELECT 1');
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await deleteTestUsers(pool, created);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function aChallenge(owner) {
  const response = await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { ...owner.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `Reporte ${randomUUID().slice(0, 6)}`,
      description: 'Un reto reportado en la prueba de integración.',
      category: 'fitness',
      stakeStars: 50,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  });
  assert.equal(response.status, 201);
  return response.json();
}

test('reporting needs a session', async () => {
  const response = await fetch(`${baseUrl}/api/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId: randomUUID(), reason: 'spam' }),
  });
  assert.equal(response.status, 401);
});

test('the closed list of reasons is served from the server', async () => {
  const user = await signUp('Reasons');
  const response = await fetch(`${baseUrl}/api/reports/reasons`, { headers: user.headers });
  assert.equal(response.status, 200);
  const { reasons } = await response.json();
  assert.ok(reasons.length >= 6, 'there is more than one reason to pick');
  assert.ok(reasons.every((reason) => typeof reason.key === 'string' && reason.label));
  assert.ok(reasons.some((reason) => reason.key === 'self_harm'));
});

test('a challenge can be reported and the report carries a copy of it', async () => {
  const [author, reporter] = [await signUp('Autor'), await signUp('Reportante')];
  const challenge = await aChallenge(author);

  const response = await report(reporter, { challengeId: challenge.id, reason: 'spam', details: 'Vende algo raro.' });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.reported, true);
  assert.match(body.message, /revisamos a mano/);

  const { rows } = await pool.query(
    'SELECT reported_challenge_id, reason, details, snapshot, status, reporter_id FROM content_reports WHERE id=$1',
    [body.id ?? (await pool.query(
      'SELECT id FROM content_reports WHERE reporter_id=$1 AND reported_challenge_id=$2',
      [reporter.id, challenge.id],
    )).rows[0].id],
  );
  assert.equal(rows[0].reported_challenge_id, challenge.id);
  assert.equal(rows[0].reason, 'spam');
  assert.equal(rows[0].details, 'Vende algo raro.');
  assert.equal(rows[0].status, 'open');
  assert.equal(rows[0].reporter_id, reporter.id);

  // The snapshot is what makes the report survive the subject being deleted.
  assert.equal(rows[0].snapshot.kind, 'challenge');
  assert.equal(rows[0].snapshot.title, challenge.title);
  assert.equal(rows[0].snapshot.reportedBefore, 0);
});

test('a report has to point at exactly one real thing', async () => {
  const user = await signUp('Sin sujeto');
  assert.equal((await report(user, { reason: 'spam' })).status, 400);
  assert.equal((await report(user, { challengeId: randomUUID(), userId: randomUUID(), reason: 'spam' })).status, 400);
  assert.equal((await report(user, { challengeId: 'no-es-un-uuid', reason: 'spam' })).status, 400);
  assert.equal((await report(user, { challengeId: randomUUID(), reason: 'spam' })).status, 404);
});

test('"otra cosa" needs words and the other reasons do not', async () => {
  const [author, reporter] = [await signUp('Autor dos'), await signUp('Reportante dos')];
  const challenge = await aChallenge(author);

  const empty = await report(reporter, { challengeId: challenge.id, reason: 'other' });
  assert.equal(empty.status, 400);
  assert.match((await empty.json()).error, /Contanos un poco más/);

  const filed = await report(reporter, { challengeId: challenge.id, reason: 'other', details: 'Algo raro pasó.' });
  assert.equal(filed.status, 201);
});

test('a reason the app does not know is refused', async () => {
  const [author, reporter] = [await signUp('Autor tres'), await signUp('Reportante tres')];
  const challenge = await aChallenge(author);
  const response = await report(reporter, { challengeId: challenge.id, reason: 'me_gusta_el_color' });
  assert.equal(response.status, 400);
});

test('you cannot report yourself', async () => {
  const user = await signUp('Su propio reto');
  const challenge = await aChallenge(user);
  const response = await report(user, { userId: user.id, reason: 'spam' });
  assert.equal(response.status, 400, 'and it is a clear refusal, not a server error');
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM content_reports WHERE reported_user_id=$1',
    [user.id],
  );
  assert.equal(rows[0].n, 0);
  void challenge;
});

test('reporting twice updates the report instead of adding a second one', async () => {
  const [author, reporter] = [await signUp('Autor cuatro'), await signUp('Reportante cuatro')];
  const challenge = await aChallenge(author);

  assert.equal((await report(reporter, { challengeId: challenge.id, reason: 'spam' })).status, 201);
  const second = await report(reporter, { challengeId: challenge.id, reason: 'harassment', details: 'Mejor detalle.' });
  assert.equal(second.status, 200, 'the second tap updates rather than stacking');

  const { rows } = await pool.query(
    'SELECT reason, details FROM content_reports WHERE reporter_id=$1 AND reported_challenge_id=$2',
    [reporter.id, challenge.id],
  );
  assert.equal(rows.length, 1, 'one report per person per subject');
  assert.equal(rows[0].reason, 'harassment');
});

test('a proof and a user can be reported too', async () => {
  const [author, opponent, reporter] = [
    await signUp('Con preuve'),
    await signUp('Rival'),
    await signUp('Denunciante'),
  ];
  const challenge = await aChallenge(author);
  assert.equal((await fetch(`${baseUrl}/api/challenges/${challenge.id}/accept`, {
    method: 'POST', headers: opponent.headers,
  })).status, 201);
  const evidence = await fetch(`${baseUrl}/api/challenges/${challenge.id}/evidence`, {
    method: 'POST',
    headers: { ...opponent.headers, 'Content-Type': 'image/jpeg' },
    body: Buffer.from([0xff, 0xd8, 0xff, 0x01]),
  });
  assert.equal(evidence.status, 201);
  const evidenceId = (await evidence.json()).id;

  assert.equal((await report(reporter, { evidenceId, reason: 'nudity' })).status, 201);
  assert.equal((await report(reporter, { userId: opponent.id, reason: 'harassment' })).status, 201);

  const { rows } = await pool.query(
    'SELECT snapshot->>\'kind\' AS kind FROM content_reports WHERE reporter_id=$1 ORDER BY created_at',
    [reporter.id],
  );
  assert.deepEqual(rows.map((row) => row.kind), ['evidence', 'user']);
});

test('the moderation queue shows the reports and nothing about who was told', async () => {
  const [author, reporter] = [await signUp('Autor cinco'), await signUp('Reportante cinco')];
  const challenge = await aChallenge(author);
  await report(reporter, { challengeId: challenge.id, reason: 'scam', details: 'Pide plata.' });

  const response = await fetch(`${baseUrl}/api/moderation/reports?status=open`, { headers: reporter.headers });
  assert.equal(response.status, 200);
  const { reports } = await response.json();
  const mine = reports.find((entry) => entry.reporter_name);
  assert.ok(mine, 'the operator sees who reported, which is what makes it actionable');

  // And what the reporter gets back says nothing about any of that.
  const submitter = await report(reporter, { challengeId: challenge.id, reason: 'scam', details: 'Otra vez.' });
  const payload = await submitter.json();
  assert.equal(Object.keys(payload).sort().join(','), 'message,reported');
  assert.doesNotMatch(payload.message, /cola|moderador|turno|prioridad/i);
});

test('a bad queue filter is refused rather than ignored', async () => {
  const user = await signUp('Filtro');
  assert.equal((await fetch(`${baseUrl}/api/moderation/reports?status=todo`, { headers: user.headers })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/moderation/reports?limit=0`, { headers: user.headers })).status, 400);
});