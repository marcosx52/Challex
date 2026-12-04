import express from 'express';
import pg from 'pg';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ensureUserStarsAccount, postStarsTransaction } from './stars-ledger.mjs';
import { resolveChallengeTiming } from './challenge-timing.mjs';
import { cancelOpenStakedChallenge, startChallengeExpiryWorker } from './challenge-refunds.mjs';
import { acceptOpenStakedChallenge } from './challenge-acceptance.mjs';
import {
  findReadableChallengeEvidence,
  recordChallengeEvidence,
  recordChallengeEvidenceVote,
  startChallengeEvidenceRetentionWorker,
} from './challenge-evidence.mjs';
import { deletePrivateEvidence, inspectEvidenceMedia, readPrivateEvidence, storePrivateEvidence } from './evidence-media.mjs';
import { settleChallenge, startChallengeSettlementWorker } from './challenge-settlement.mjs';
import { startWeeklyChallengeRewardWorker } from './weekly-challenge-rewards.mjs';
import {
  awardAcceptedChallenge,
  awardInvite,
  awardPublishedChallenge,
  awardSettlement,
  awardValidatedProof,
  awardVote,
  startProgressionReconciliation,
} from './progression-dispatch.mjs';
import {
  friendLeaderboard,
  globalLeaderboard,
  readProgression,
  weeklyLeaderboard,
} from './progression.mjs';
import {
  FRIEND_ERRORS,
  FRIEND_LIMITS,
  acceptFriendRequest,
  awardInviteQualification,
  blockUser,
  declineFriendRequest,
  listFriends,
  listPendingRequests,
  listVisibleFriends,
  removeFriend,
  sendFriendRequest,
  unblockUser,
} from './friends.mjs';
import { BADGE_CATALOG, BADGE_RARITIES, rankForLevel } from './progression-badges.mjs';
import { readProgressionStats, readWinStreak } from './progression-stats.mjs';
import { listOpenTiebreaks } from './tiebreaks.mjs';
import { MVP_SHOW } from './mvp-cuts.mjs';
import { TIEBREAK_WINDOW_MS, VOTING_WINDOW_MS } from './duel-phases.mjs';
import { REPORT_REASONS, readReportQueue, reportSubject, validateReportInput } from './reports.mjs';
import {
  GROUP_ERRORS,
  challengeVisibleTo,
  createGroup,
  isGroupMember,
  joinGroupByCode,
  leaveGroup,
  listMyGroups,
  previewInvite,
  readGroup,
  rotateInviteCode,
} from './groups.mjs';
import {
  SHOP_OUTCOMES,
  listCatalogue,
  purchaseItem,
  readInventory,
  syncCatalogue,
} from './shop.mjs';

const { Pool } = pg;
const scrypt = promisify(scryptCallback);
const app = express();

/**
 * Whether to believe the `X-Forwarded-For` header when working out who a request
 * came from.
 *
 * The auth rate limiter keys on `request.ip`, and that is only the person's real
 * address if something in front told us what it was. During the pilot there are
 * two ways in — the API directly on port 3001, and the app's own server on 8081
 * proxying to it — and only the second one hides the caller. A request through
 * Metro arrives as `127.0.0.1`, so every phone on the pilot shared one budget of
 * twenty attempts and everybody got locked out at once.
 *
 * This is opt-in, and it is scoped to `loopback` rather than switched on
 * wholesale, because the pilot listens on `0.0.0.0`: anyone on the network can
 * reach the API directly and write any header they like. `loopback` means the
 * header is believed only when the request actually came from this machine —
 * that is, from our own Metro. A phone talking to port 3001 directly arrives
 * from a real address on the network, so its `X-Forwarded-For` is ignored and a
 * forged one buys nothing. The limiter then cannot be walked around by anyone
 * who is not already the pilot itself.
 */
if (process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 'loopback');
} else if (/^[1-9]$/.test(process.env.TRUST_PROXY_HOPS ?? '')) {
  // Hosted: the request crosses a fixed number of proxies we control (Vercel's
  // rewrite, then Railway's edge), so the client is that many hops back.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));
}

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required. Start CHALLEX with npm run api:dev.');
}
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.use('/api/auth', (_request, response, next) => {
  response.setHeader('Cache-Control', 'no-store');
  next();
});
app.use((request, response, next) => {
  const origin = request.headers.origin;
  if (origin && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
  }
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (request.method === 'OPTIONS') {
    response.sendStatus(204);
    return;
  }
  next();
});

const authAttempts = new Map();
function limitAuthAttempts(request, response, next) {
  const now = Date.now();
  const key = `${request.ip}:${request.path}`;
  const attempt = authAttempts.get(key);
  if (!attempt || attempt.resetAt <= now) {
    authAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    next();
    return;
  }
  if (attempt.count >= 20) {
    response.status(429).json({ error: 'Demasiados intentos. Esperá unos minutos y volvé a probar.' });
    return;
  }
  attempt.count += 1;
  next();
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    starsBalance: row.stars_balance,
    createdAt: row.created_at,
  };
}

function hashSessionToken(token) {
  return createHash('sha256').update(token).digest();
}

async function hashPassword(password, salt) {
  const derivedKey = await scrypt(password, salt, 64, { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return Buffer.from(derivedKey).toString('base64');
}

async function createSession(database, userId) {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  await database.query(`
    INSERT INTO user_sessions (token_hash, user_id, expires_at)
    VALUES ($1, $2, now() + interval '30 days')
  `, [tokenHash, userId]);
  return token;
}

async function requireAuth(request, response, next) {
  const authorization = request.headers.authorization;
  const match = typeof authorization === 'string' ? authorization.match(/^Bearer ([A-Za-z0-9_-]{40,60})$/) : null;
  if (!match) {
    response.status(401).json({ error: 'Iniciá sesión para continuar.' });
    return;
  }

  const tokenHash = hashSessionToken(match[1]);
  const { rows } = await pool.query(`
    SELECT u.id, u.email, u.display_name, u.stars_balance, u.created_at
    FROM user_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > now()
  `, [tokenHash]);
  if (rows.length === 0) {
    response.status(401).json({ error: 'La sesión venció. Iniciá sesión otra vez.' });
    return;
  }
  request.authUser = rows[0];
  request.sessionTokenHash = tokenHash;
  next();
}

async function optionalAuth(request, _response, next) {
  const authorization = request.headers.authorization;
  const match = typeof authorization === 'string' ? authorization.match(/^Bearer ([A-Za-z0-9_-]{40,60})$/) : null;
  if (!match) {
    next();
    return;
  }
  const { rows } = await pool.query(`
    SELECT u.id, u.email, u.display_name, u.stars_balance, u.created_at
    FROM user_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = $1 AND s.expires_at > now()
  `, [hashSessionToken(match[1])]);
  if (rows[0]) request.authUser = rows[0];
  next();
}

app.post('/api/auth/register', limitAuthAttempts, async (request, response) => {
  const displayName = typeof request.body?.displayName === 'string' ? request.body.displayName.trim() : '';
  const email = normalizeEmail(request.body?.email);
  const password = request.body?.password;
  if (displayName.length < 2 || displayName.length > 40) {
    response.status(400).json({ error: 'El nombre debe tener entre 2 y 40 caracteres.' });
    return;
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    response.status(400).json({ error: 'Ingresá un email válido.' });
    return;
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    response.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
    return;
  }

  const salt = randomBytes(16).toString('hex');
  const passwordHash = await hashPassword(password, Buffer.from(salt, 'hex'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`
      INSERT INTO users (email, display_name, password_hash, password_salt, stars_balance)
      VALUES ($1, $2, $3, $4, 500)
      RETURNING id, email, display_name, stars_balance, created_at
    `, [email, displayName, passwordHash, salt]);
    const user = rows[0];
    const availableAccount = await ensureUserStarsAccount(client, user.id);
    await postStarsTransaction(client, {
      eventKey: `signup:${user.id}`,
      eventType: 'signup_grant',
      subjectUserId: user.id,
      postings: [
        { accountKey: 'platform:issuance', direction: 'debit', amount: 500 },
        { accountKey: availableAccount.accountKey, walletUserId: user.id, direction: 'credit', amount: 500 },
      ],
    });
    const token = await createSession(client, rows[0].id);
    await client.query('COMMIT');
    response.status(201).json({ token, user: publicUser(user) });
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') {
      response.status(409).json({ error: 'Ese email ya tiene una cuenta.' });
      return;
    }
    throw error;
  } finally {
    client.release();
  }
});

app.post('/api/auth/login', limitAuthAttempts, async (request, response) => {
  const email = normalizeEmail(request.body?.email);
  const password = request.body?.password;
  if (!email || typeof password !== 'string' || password.length > 128) {
    response.status(401).json({ error: 'Email o contraseña incorrectos.' });
    return;
  }
  const { rows } = await pool.query(`
    SELECT id, email, display_name, password_hash, password_salt, stars_balance, created_at
    FROM users WHERE lower(email) = $1
  `, [email]);
  if (rows.length === 0) {
    await hashPassword(password, Buffer.alloc(16));
    response.status(401).json({ error: 'Email o contraseña incorrectos.' });
    return;
  }
  const user = rows[0];
  const candidate = Buffer.from(await hashPassword(password, Buffer.from(user.password_salt, 'hex')), 'base64');
  const expected = Buffer.from(user.password_hash, 'base64');
  if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
    response.status(401).json({ error: 'Email o contraseña incorrectos.' });
    return;
  }

  const token = await createSession(pool, user.id);
  response.json({ token, user: publicUser(user) });
});

app.get('/api/auth/me', requireAuth, async (request, response) => {
  response.json({ user: publicUser(request.authUser) });
});

app.post('/api/auth/logout', requireAuth, async (request, response) => {
  await pool.query('DELETE FROM user_sessions WHERE token_hash = $1', [request.sessionTokenHash]);
  response.json({ status: 'ok' });
});

app.get('/api/health', async (_request, response) => {
  await pool.query('SELECT 1');
  response.json({ status: 'ok', database: 'connected' });
});

/**
 * Progression is a score, not a wallet: this endpoint reports XP, level, streak
 * and badges, and it never returns a Star amount that could be mistaken for
 * spendable balance.
 */
/* ------------------------------------------------------------------ */
/* Friendships                                                          */
/* ------------------------------------------------------------------ */

const FRIEND_OUTCOME_STATUS = Object.freeze({
  self: 400,
  not_found: 404,
  blocked: 403,
  blocked_by_them: 403,
  already_friends: 409,
  pending: 409,
  no_request: 404,
  already_answered: 409,
  limit: 409,
  not_friends: 404,
});

const FRIEND_OUTCOME_MESSAGE = Object.freeze({
  self: FRIEND_ERRORS.SELF,
  not_found: FRIEND_ERRORS.NOT_FOUND,
  blocked: FRIEND_ERRORS.BLOCKED,
  blocked_by_them: FRIEND_ERRORS.BLOCKED_BY_THEM,
  already_friends: FRIEND_ERRORS.ALREADY_FRIENDS,
  pending: FRIEND_ERRORS.PENDING,
  no_request: FRIEND_ERRORS.NO_REQUEST,
  already_answered: FRIEND_ERRORS.ALREADY_ANSWERED,
  limit: FRIEND_ERRORS.LIMIT,
  not_friends: FRIEND_ERRORS.NOT_FRIENDS,
});

function friendFailure(response, outcome) {
  if (outcome === 'ok' || outcome === 'sent' || outcome === 'accepted'
      || outcome === 'declined' || outcome === 'removed') {
    return false;
  }
  response.status(FRIEND_OUTCOME_STATUS[outcome] ?? 400).json({
    error: FRIEND_OUTCOME_MESSAGE[outcome] ?? 'No pudimos completar eso.',
  });
  return true;
}

/** My friends, my pending requests, and the limits that apply. */
app.get('/api/friends', requireAuth, async (request, response) => {
  const [friends, requests] = await Promise.all([
    listFriends(pool, request.authUser.id),
    listPendingRequests(pool, request.authUser.id),
  ]);

  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    friends,
    incoming: requests.filter((entry) => entry.direction === 'incoming'),
    outgoing: requests.filter((entry) => entry.direction === 'outgoing'),
    limits: FRIEND_LIMITS,
  });
});

app.post('/api/friends/requests', requireAuth, async (request, response) => {
  const userId = request.body?.userId;
  if (typeof userId !== 'string' || !isUuid(userId)) {
    response.status(400).json({ error: 'Elegí a quién querés invitar.' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await sendFriendRequest(client, {
      requesterUserId: request.authUser.id,
      addresseeUserId: userId,
    });
    if (result.outcome !== 'sent') {
      await client.query('ROLLBACK');
      friendFailure(response, result.outcome);
      return;
    }
    await client.query('COMMIT');
    response.status(201).json({ id: result.request.id, status: 'pending' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.post('/api/friends/requests/:id/accept', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    response.status(400).json({ error: 'La solicitud no es válida.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await acceptFriendRequest(client, {
      requestId: request.params.id,
      responderUserId: request.authUser.id,
    });
    if (result.outcome !== 'accepted') {
      await client.query('ROLLBACK');
      friendFailure(response, result.outcome);
      return;
    }
    await client.query('COMMIT');
    response.json({ status: 'friends', friendId: result.friendId });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.post('/api/friends/requests/:id/decline', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    response.status(400).json({ error: 'La solicitud no es válida.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await declineFriendRequest(client, {
      requestId: request.params.id,
      responderUserId: request.authUser.id,
    });
    if (result.outcome !== 'declined') {
      await client.query('ROLLBACK');
      friendFailure(response, result.outcome);
      return;
    }
    await client.query('COMMIT');
    response.json({ status: 'declined' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.delete('/api/friends/:userId', requireAuth, async (request, response) => {
  if (!isUuid(request.params.userId)) {
    response.status(400).json({ error: 'Ese usuario no es válido.' });
    return;
  }
  const result = await removeFriend(pool, {
    userId: request.authUser.id,
    friendUserId: request.params.userId,
  });
  if (friendFailure(response, result.outcome)) return;
  response.json({ status: 'removed' });
});

app.post('/api/friends/:userId/block', requireAuth, async (request, response) => {
  if (!isUuid(request.params.userId)) {
    response.status(400).json({ error: 'Ese usuario no es válido.' });
    return;
  }
  const result = await blockUser(pool, {
    blockerUserId: request.authUser.id,
    blockedUserId: request.params.userId,
  });
  if (friendFailure(response, result.outcome)) return;
  response.json({ status: 'blocked' });
});

app.post('/api/friends/:userId/unblock', requireAuth, async (request, response) => {
  if (!isUuid(request.params.userId)) {
    response.status(400).json({ error: 'Ese usuario no es válido.' });
    return;
  }
  const result = await unblockUser(pool, {
    blockerUserId: request.authUser.id,
    blockedUserId: request.params.userId,
  });
  if (friendFailure(response, result.outcome)) return;
  response.json({ status: 'unblocked' });
});

/**
 * What a friend may see: progression, streak, badges and the challenges they are
 * involved in. Duel history is deliberately absent.
 */
app.get('/api/friends/:userId', requireAuth, async (request, response) => {
  if (!isUuid(request.params.userId)) {
    response.status(400).json({ error: 'Ese usuario no es válido.' });
    return;
  }

  const targetUserId = request.params.userId;
  const access = await listVisibleFriends(pool, request.authUser.id, targetUserId);
  if (!access.visible) {
    response.status(403).json({
      error: access.reason === 'blocked'
        ? 'No podés ver este perfil.'
        : 'Este perfil sólo lo ven sus amigos.',
    });
    return;
  }

  const [identity, progression, challenges] = await Promise.all([
    pool.query('SELECT id, display_name FROM users WHERE id = $1', [targetUserId]),
    readProgression(pool, targetUserId),
    pool.query(`
      SELECT c.id, c.title, c.category, c.status, c.ends_at,
             c.created_by = $1::uuid AS mine
        FROM challenges c
       WHERE (c.created_by = $2 OR c.accepted_by = $2)
         AND c.status NOT IN ('cancelled', 'expired')
       ORDER BY c.created_at DESC
       LIMIT 20
    `, [targetUserId, targetUserId]),
  ]);

  if (identity.rows.length === 0) {
    response.status(404).json({ error: FRIEND_ERRORS.NOT_FOUND });
    return;
  }

  const badges = await readBadges(targetUserId, progression);
  const friendRelation = await pool.query(
    'SELECT invited_by FROM friendships WHERE user_id = $1 AND friend_id = $2',
    [request.authUser.id, targetUserId],
  );

  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    user: { id: identity.rows[0].id, displayName: identity.rows[0].display_name },
    invitedByMe: friendRelation.rows[0]?.invited_by === request.authUser.id,
    progression: {
      totalXp: progression.totalXp,
      level: progression.level,
      currentStreak: progression.currentStreak,
      longestStreak: progression.longestStreak,
    },
    badges,
    challenges: challenges.rows.map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      status: row.status,
      endsAt: row.ends_at,
      mine: row.mine,
    })),
  });
});

/* ------------------------------------------------------------------ */
/* Reports                                                              */
/* ------------------------------------------------------------------ */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * How long a duel stays readable after it ends: its own voting window plus the
 * community one. Derived from the phase constants rather than written out, which
 * is the entire reason those constants live in one file.
 */
const DUEL_VISIBLE_AFTER_MS = VOTING_WINDOW_MS + TIEBREAK_WINDOW_MS;

/**
 * Reports something.
 *
 * Blocking is immediate and private. Reporting is the slower path: it starts a
 * moderation queue for a person, it never tells the subject who reported, and
 * it works on a challenge, a proof or a user — because "I do not like this" and
 * "this person is a problem" need different answers.
 */
/* ------------------------------------------------------------------ */
/* Private groups                                                      */
/* ------------------------------------------------------------------ */

const GROUP_OUTCOME = Object.freeze({
  invalid_name: [400, GROUP_ERRORS.NAME],
  too_many_groups: [409, GROUP_ERRORS.TOO_MANY_GROUPS],
  invalid_code: [404, GROUP_ERRORS.INVALID_CODE],
  full: [409, GROUP_ERRORS.FULL],
  blocked: [403, GROUP_ERRORS.BLOCKED],
  not_found: [404, GROUP_ERRORS.NOT_FOUND],
  not_owner: [403, GROUP_ERRORS.NOT_OWNER],
});

function sendGroupOutcome(response, outcome) {
  const [status, error] = GROUP_OUTCOME[outcome] ?? [400, 'No pudimos completar eso.'];
  response.status(status).json({ error });
}

async function inTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query(result?.commit === false ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

app.get('/api/groups', requireAuth, async (request, response) => {
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({ items: await listMyGroups(pool, request.authUser.id) });
});

app.post('/api/groups', requireAuth, async (request, response) => {
  const result = await inTransaction(async (client) => {
    const created = await createGroup(client, { ownerUserId: request.authUser.id, name: request.body?.name });
    return { ...created, commit: created.outcome === 'created' };
  });
  if (result.outcome !== 'created') {
    sendGroupOutcome(response, result.outcome);
    return;
  }
  response.status(201).json(await readGroup(pool, { groupId: result.group.id, viewerUserId: request.authUser.id }));
});

// The invite preview: what the link shows before joining. Signed-in only, so a
// code cannot be checked anonymously, and it never lists the members.
app.get('/api/invites/:code', requireAuth, async (request, response) => {
  const preview = await previewInvite(pool, request.params.code);
  if (!preview) {
    sendGroupOutcome(response, 'invalid_code');
    return;
  }
  const alreadyMember = await isGroupMember(pool, preview.groupId, request.authUser.id);
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({ ...preview, alreadyMember });
});

app.post('/api/invites/:code/join', requireAuth, async (request, response) => {
  const result = await inTransaction(async (client) => {
    const joined = await joinGroupByCode(client, { userId: request.authUser.id, code: request.params.code });
    return { ...joined, commit: joined.outcome === 'joined' };
  });
  if (result.outcome !== 'joined' && result.outcome !== 'already_member') {
    sendGroupOutcome(response, result.outcome);
    return;
  }
  response.status(result.outcome === 'joined' ? 201 : 200).json({
    groupId: result.groupId,
    alreadyMember: result.outcome === 'already_member',
  });
});

app.get('/api/groups/:id', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    sendGroupOutcome(response, 'not_found');
    return;
  }
  const group = await readGroup(pool, { groupId: request.params.id, viewerUserId: request.authUser.id });
  if (!group) {
    sendGroupOutcome(response, 'not_found');
    return;
  }
  response.setHeader('Cache-Control', 'private, no-store');
  response.json(group);
});

// The group's own challenges, newest first: the ones still open to accept, the
// duels being played, and the ones already decided.
app.get('/api/groups/:id/challenges', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id) || !await isGroupMember(pool, request.params.id, request.authUser.id)) {
    sendGroupOutcome(response, 'not_found');
    return;
  }
  const { rows } = await pool.query(`
    SELECT c.id, c.title, c.category, c.status, c.timing_preset, c.starts_at, c.ends_at,
           c.created_by, creator.display_name AS creator_name,
           c.accepted_by, opponent.display_name AS opponent_name, c.winner_user_id
      FROM challenges c
      LEFT JOIN users creator ON creator.id = c.created_by
      LEFT JOIN users opponent ON opponent.id = c.accepted_by
     WHERE c.group_id = $1 AND c.status <> 'cancelled'
     ORDER BY c.created_at DESC
     LIMIT 50
  `, [request.params.id]);
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      status: row.status,
      timingPreset: row.timing_preset,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      creatorId: row.created_by,
      creatorName: row.creator_name,
      acceptedBy: row.accepted_by,
      opponentName: row.opponent_name,
      winnerUserId: row.winner_user_id,
    })),
  });
});

app.post('/api/groups/:id/leave', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    sendGroupOutcome(response, 'not_found');
    return;
  }
  const result = await inTransaction((client) => leaveGroup(client, { groupId: request.params.id, userId: request.authUser.id }));
  if (result.outcome !== 'left') {
    sendGroupOutcome(response, result.outcome);
    return;
  }
  response.json({ left: true });
});

app.post('/api/groups/:id/invite/rotate', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    sendGroupOutcome(response, 'not_found');
    return;
  }
  const result = await inTransaction((client) => rotateInviteCode(client, { groupId: request.params.id, userId: request.authUser.id }));
  if (result.outcome !== 'rotated') {
    sendGroupOutcome(response, result.outcome);
    return;
  }
  response.json({ inviteCode: result.inviteCode });
});

app.post('/api/reports', requireAuth, async (request, response) => {
  const body = request.body ?? {};
  const subject = [
    body.challengeId && { kind: 'challenge', id: body.challengeId },
    body.evidenceId && { kind: 'evidence', id: body.evidenceId },
    body.userId && { kind: 'user', id: body.userId },
  ].filter(Boolean);

  if (subject.length !== 1) {
    response.status(400).json({ error: 'Elegí una sola cosa para reportar.' });
    return;
  }
  if (!UUID.test(subject[0].id)) {
    response.status(400).json({ error: 'Eso que querés reportar no es válido.' });
    return;
  }
  if (subject[0].kind === 'user' && subject[0].id === request.authUser.id) {
    response.status(400).json({ error: 'No podés reportarte a vos mismo.' });
    return;
  }

  const validated = validateReportInput(body);
  if (validated.error) {
    response.status(400).json({ error: validated.error });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await reportSubject(client, {
      reporterId: request.authUser.id,
      subject: subject[0],
      ...validated.value,
    });
    await client.query('COMMIT');
    if (result.outcome === 'not_found') {
      response.status(404).json({ error: 'No encontramos eso para reportar.' });
      return;
    }
    response.status(result.updated ? 200 : 201).json({
      reported: true,
      // No mention of a moderator, a queue position, or a timeline: the app
      // cannot promise how fast a human gets to this.
      message: 'Gracias. Lo revisamos a mano.',
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

/** The closed list of reasons, so the client cannot invent one. */
app.get('/api/reports/reasons', requireAuth, (_request, response) => {
  response.json({ reasons: REPORT_REASONS });
});

/**
 * The moderation queue.
 *
 * Deliberately not a public endpoint and deliberately not wired to the client:
 * this is the operator's view of what people are reporting, and every entry is
 * a real person saying something happened. Nothing in the app reads it.
 */
app.get('/api/moderation/reports', requireAuth, async (request, response) => {
  const result = await readReportQueue(pool, {
    status: request.query.status ?? null,
    limit: request.query.limit === undefined ? undefined : Number(request.query.limit),
  });
  if (result.outcome === 'invalid_status' || result.outcome === 'invalid_limit') {
    response.status(400).json({ error: 'El filtro no es válido.' });
    return;
  }
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({ reports: result.reports });
});

/* ------------------------------------------------------------------ */
/* Tiebreaks                                                            */
/* ------------------------------------------------------------------ */

/**
 * The duels the community can still settle.
 *
 * Read-only and safe to poll: a duel appears here only while its own window is
 * open, and a duel the community has already decided drops off the list instead
 * of sitting there asking for votes it no longer needs.
 */
app.get('/api/tiebreaks', requireAuth, async (request, response) => {
  const items = await listOpenTiebreaks(pool, {
    limit: request.query.limit === undefined ? undefined : Number(request.query.limit),
    challengeId: request.query.challengeId ?? null,
  });
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    items,
    policy: {
      majorityPercent: 60,
      minVotes: 3,
      // Stated in the payload so the client cannot promise something else.
      note: 'Si la comunidad tampoco define, el bote se decide por sorteo verificable.',
    },
  });
});

/* ------------------------------------------------------------------ */
/* Shop                                                                 */
/* ------------------------------------------------------------------ */

const SHOP_OUTCOME_STATUS = Object.freeze({
  not_found: 404,
  not_for_sale: 409,
  already_owned: 409,
  insufficient_stars: 409,
});

/** The catalogue with real prices, the viewer's real balance, and what they own. */
app.get('/api/shop', requireAuth, async (request, response) => {
  const [catalogue, inventory, wallet] = await Promise.all([
    listCatalogue(pool),
    readInventory(pool, request.authUser.id),
    pool.query('SELECT available_stars::text FROM stars_wallets WHERE user_id = $1', [
      request.authUser.id,
    ]),
  ]);

  const availableStars = wallet.rows[0] ? Number(wallet.rows[0].available_stars) : null;
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    items: catalogue,
    availableStars,
    owned: inventory.owned,
    active: inventory.active,
    // Stated in the payload so the client cannot invent a different promise.
    policy: { refundable: false, resellable: false, expires: false },
  });
});

app.post('/api/shop/purchase', requireAuth, async (request, response) => {
  const itemId = request.body?.itemId;
  if (typeof itemId !== 'string' || itemId.length === 0 || itemId.length > 60) {
    response.status(400).json({ error: 'Elegí un producto válido.' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await purchaseItem(client, { userId: request.authUser.id, itemId });
    if (result.outcome !== 'ok') {
      await client.query('ROLLBACK');
      response
        .status(SHOP_OUTCOME_STATUS[result.outcome] ?? 400)
        .json({ error: SHOP_OUTCOMES[result.outcome] ?? 'No pudimos completar la compra.' });
      return;
    }
    await client.query('COMMIT');
    response.status(201).json({
      item: result.item,
      grant: {
        grantId: result.grant.grant_id,
        acquiredAt: result.grant.acquired_at,
        expiresAt: result.grant.expires_at,
      },
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.get('/api/progression', requireAuth, async (request, response) => {
  const progression = await readProgression(pool, request.authUser.id);
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    totalXp: progression.totalXp,
    level: progression.level,
    xpIntoLevel: progression.xpIntoLevel,
    xpForNextLevel: progression.xpForNext,
    currentStreak: progression.currentStreak,
    longestStreak: progression.longestStreak,
    rank: rankForLevel(progression.level),
    badges: await readBadges(request.authUser.id, progression),
  });
});

/**
 * Every badge is evaluated from real rows. A badge whose condition cannot be
 * computed is reported as unavailable with its requirement intact, so the client
 * shows it as "coming soon" instead of inventing a locked tile.
 */
async function readBadges(userId, progression) {
  const [stats, winStreak] = await Promise.all([
    readProgressionStats(pool, userId),
    readWinStreak(pool, userId),
  ]);
  // Level and streak come from the summary; the rest are counted from rows.
  const counters = { ...stats, winStreak, level: progression.level, longestStreak: progression.longestStreak };

  return BADGE_CATALOG.map(({ stat, required, ...badge }) => {
    const current = counters[stat] ?? 0;
    const rarity = BADGE_RARITIES[badge.rarity] ?? BADGE_RARITIES.common;
    return {
      id: badge.id,
      name: badge.name,
      description: badge.description,
      icon: badge.icon,
      rarity: { key: badge.rarity, ...rarity },
      required,
      current,
      earned: current >= required,
    };
  });
}

const LEADERBOARD_SCOPES = new Set(['global', 'weekly', 'amigos']);

app.get('/api/leaderboard', requireAuth, async (request, response) => {
  const scope = request.query.scope ?? 'global';
  const requestedLimit = Number(request.query.limit ?? 50);

  if (typeof scope !== 'string' || !LEADERBOARD_SCOPES.has(scope)) {
    response.status(400).json({ error: 'El ranking admite los alcances global, semana o amigos.' });
    return;
  }
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    response.status(400).json({ error: 'El ranking admite entre 1 y 100 posiciones.' });
    return;
  }

  const entries = scope === 'global'
    ? await globalLeaderboard(pool, { limit: requestedLimit })
    : scope === 'weekly'
      ? await weeklyLeaderboard(pool, { limit: requestedLimit })
      : await friendLeaderboard(pool, request.authUser.id, { limit: requestedLimit });

  const me = await readProgression(pool, request.authUser.id);
  const myPosition = entries.find((entry) => entry.userId === me.userId)?.position ?? null;

  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    scope,
    availableScopes: [...LEADERBOARD_SCOPES],
    entries: entries.map((entry) => ({
      position: entry.position,
      userId: entry.userId,
      displayName: entry.displayName,
      totalXp: entry.totalXp,
      level: entry.level,
    })),
    me: { totalXp: me.totalXp, level: me.level, position: myPosition },
  });
});

app.get('/api/wallet', requireAuth, async (request, response) => {
  const requestedLimit = Number(request.query.limit ?? 50);
  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) {
    response.status(400).json({ error: 'El historial admite entre 1 y 100 movimientos.' });
    return;
  }
  const { rows: wallets } = await pool.query(`
    SELECT available_stars::text, reserved_stars::text
    FROM stars_wallets WHERE user_id = $1
  `, [request.authUser.id]);
  if (wallets.length === 0) {
    response.status(409).json({ error: 'La cuenta Stars todavía no está disponible.' });
    return;
  }
  const { rows } = await pool.query(`
    SELECT ledger_tx.id, ledger_tx.event_type, ledger_tx.challenge_id,
           challenge.title AS challenge_title, ledger_tx.created_at,
           coalesce(sum(CASE WHEN account.account_type = 'user_available' AND posting.direction = 'credit'
             THEN posting.amount WHEN account.account_type = 'user_available' THEN -posting.amount ELSE 0 END), 0)::text
             AS available_delta,
           coalesce(sum(CASE WHEN account.account_type = 'challenge_escrow' AND posting.direction = 'credit'
             THEN posting.amount WHEN account.account_type = 'challenge_escrow' THEN -posting.amount ELSE 0 END), 0)::text
             AS reserved_delta
    FROM stars_ledger_transactions ledger_tx
    JOIN stars_ledger_postings posting ON posting.transaction_id = ledger_tx.id
    JOIN stars_ledger_accounts account ON account.id = posting.account_id
    LEFT JOIN challenges challenge ON challenge.id = ledger_tx.challenge_id
    WHERE posting.wallet_user_id = $1
    GROUP BY ledger_tx.id, challenge.title
    ORDER BY ledger_tx.created_at DESC, ledger_tx.id DESC
    LIMIT $2
  `, [request.authUser.id, requestedLimit]);
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    availableStars: Number(wallets[0].available_stars),
    reservedStars: Number(wallets[0].reserved_stars),
    history: rows.map((row) => ({
      id: row.id,
      eventType: row.event_type,
      challengeId: row.challenge_id,
      challengeTitle: row.challenge_title,
      createdAt: row.created_at,
      availableDelta: Number(row.available_delta),
      reservedDelta: Number(row.reserved_delta),
    })),
  });
});

/**
 * GET /api/notifications — read-only activity feed derived from real rows.
 *
 * There is no notifications table and this endpoint never writes one: every item
 * is projected from tables that already exist (challenges, challenge_evidence,
 * stars_ledger_transactions/postings). Nothing is invented here — if a column
 * has no value, the field is null.
 *
 * Types (spec 7.14). Types whose data does not exist yet — levelup, badge,
 * sponsor, dispute — are intentionally absent rather than faked.
 *
 * `unread` is always true: read state is not persisted anywhere, and inventing
 * a "recent window" rule would be a lie about what the user has seen. That is
 * also why the endpoint exposes no "mark all read" action.
 */
const NOTIFICATION_LIMIT = 50;

app.get('/api/notifications', requireAuth, async (request, response) => {
  const { rows } = await pool.query(`
    WITH events AS (
      -- Someone published a new open duel you can accept.
      SELECT 'challenge:' || c.id::text AS id,
             'challenge'::text AS type,
             creator.display_name AS user_name,
             c.created_at AS created_at,
             c.id AS challenge_id,
             c.title AS challenge_title,
             NULL::bigint AS stars_delta
      FROM challenges c
      LEFT JOIN users creator ON creator.id = c.created_by
      WHERE c.created_by IS NOT NULL
        AND c.created_by <> $1
        AND ${challengeVisibleTo('$1')}
        AND c.status <> 'cancelled'
        AND c.starts_at <= now()

      UNION ALL

      -- Your challenge got matched: somebody accepted it.
      SELECT 'accepted:' || c.id::text,
             'accepted'::text,
             opponent.display_name,
             c.matched_at,
             c.id,
             c.title,
             NULL::bigint
      FROM challenges c
      JOIN users opponent ON opponent.id = c.accepted_by
      WHERE c.created_by = $1 AND c.matched_at IS NOT NULL

      UNION ALL

      -- Somebody submitted evidence on a challenge you created.
      SELECT 'proof:' || evidence.id::text,
             'proof'::text,
             participant.display_name,
             evidence.submitted_at,
             evidence.challenge_id,
             c.title,
             NULL::bigint
      FROM challenge_evidence evidence
      JOIN challenges c ON c.id = evidence.challenge_id
      JOIN users participant ON participant.id = evidence.participant_user_id
      WHERE c.created_by = $1
        AND evidence.participant_user_id <> $1

      UNION ALL

      -- You won a settled duel. The Stars come from the real ledger posting.
      SELECT 'win:' || c.id::text,
             'win'::text,
             opponent.display_name,
             c.settled_at,
             c.id,
             c.title,
             (SELECT coalesce(sum(posting.amount), 0)
              FROM stars_ledger_postings posting
              JOIN stars_ledger_accounts account ON account.id = posting.account_id
              JOIN stars_ledger_transactions ledger_tx ON ledger_tx.id = posting.transaction_id
              WHERE ledger_tx.event_key = c.settlement_event_key
                AND account.account_type = 'user_available'
                AND posting.wallet_user_id = $1
                AND posting.direction = 'credit') AS stars_delta
      FROM challenges c
      JOIN users opponent
        ON opponent.id = CASE WHEN c.created_by = $1 THEN c.accepted_by ELSE c.created_by END
      WHERE c.status = 'settled'
        AND c.winner_user_id = $1
        AND c.settled_at IS NOT NULL
    )
    SELECT id, type, user_name, created_at, challenge_id, challenge_title, stars_delta
    FROM events
    WHERE created_at IS NOT NULL
    ORDER BY created_at DESC, id DESC
    LIMIT $2
  `, [request.authUser.id, NOTIFICATION_LIMIT]);

  const texts = {
    challenge: (title) => `publicó el reto «${title}».`,
    accepted: (title) => `aceptó tu reto «${title}».`,
    proof: (title) => `subió su prueba en tu reto «${title}».`,
    win: (title) => `le ganaste el duelo por «${title}».`,
  };

  const items = rows.map((row) => ({
    id: row.id,
    type: row.type,
    userName: row.user_name ?? null,
    text: texts[row.type](row.challenge_title),
    createdAt: row.created_at,
    unread: true,
    starsDelta: row.stars_delta === null || row.type !== 'win' ? null : Number(row.stars_delta),
    challengeId: row.challenge_id ?? null,
  }));

  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    items,
    unreadCount: items.filter((item) => item.unread).length,
    totalCount: items.length,
  });
});

app.get('/api/challenges/weekly', async (_request, response) => {
  const { rows } = await pool.query(`
    SELECT id, slug, title, description, category, visibility, reward_stars,
           starts_at, ends_at
    FROM challenges
    WHERE participation_mode = 'weekly' AND status = 'open' AND starts_at <= now() AND ends_at > now()
    ORDER BY starts_at DESC, created_at DESC
    LIMIT 1
  `);

  if (rows.length === 0) {
    response.status(404).json({ error: 'No hay un reto semanal activo.' });
    return;
  }

  const challenge = rows[0];
  response.json({
    id: challenge.id,
    slug: challenge.slug,
    title: challenge.title,
    description: challenge.description,
    category: challenge.category,
    visibility: challenge.visibility,
    rewardStars: challenge.reward_stars,
    startsAt: challenge.starts_at,
    endsAt: challenge.ends_at,
  });
});

app.get('/api/challenges', async (request, response) => {
  const allowedCategories = new Set([
    'fitness', 'running', 'dance', 'photo', 'video', 'music', 'art',
    'cook', 'gaming', 'habit', 'study', 'social', 'city', 'trivia',
  ]);
  const categoryParameter = request.query.category;
  if (categoryParameter !== undefined && (typeof categoryParameter !== 'string' || !allowedCategories.has(categoryParameter))) {
    response.status(400).json({ error: 'La categoría seleccionada no existe.' });
    return;
  }
  const requestedCategory = typeof categoryParameter === 'string' ? categoryParameter : null;

  const { rows } = await pool.query(`
    SELECT c.id, c.slug, c.title, c.description, c.category, c.visibility, c.reward_stars,
           c.stake_stars, c.timing_preset, c.creator_timezone, c.acceptance_expires_at,
           c.evidence_starts_at,
           c.starts_at, c.ends_at, c.created_by AS creator_id, u.display_name AS creator_name
    FROM challenges c
    LEFT JOIN users u ON u.id = c.created_by
    WHERE c.status = 'open'
      AND c.visibility = 'open'
      AND c.starts_at <= now()
      AND c.ends_at > now()
      AND ($1::text IS NULL OR c.category = $1)
      -- The weekly challenge is an MVP cut (server/mvp-cuts.mjs): hidden from
      -- this list, still served by /api/challenges/weekly and its detail.
      AND ($2::boolean OR c.participation_mode <> 'weekly')
    ORDER BY c.starts_at DESC, c.reward_stars DESC, c.created_at DESC
    LIMIT 50
  `, [requestedCategory, MVP_SHOW.weeklyChallenge]);

  response.json({
    items: rows.map((challenge) => ({
      id: challenge.id,
      slug: challenge.slug,
      title: challenge.title,
      description: challenge.description,
      category: challenge.category,
      visibility: challenge.visibility,
      rewardStars: challenge.reward_stars,
      stakeStars: challenge.stake_stars,
      timingPreset: challenge.timing_preset,
      creatorTimezone: challenge.creator_timezone,
      acceptanceExpiresAt: challenge.acceptance_expires_at,
      evidenceStartsAt: challenge.evidence_starts_at,
      creatorName: challenge.creator_name,
      creatorId: challenge.creator_id,
      startsAt: challenge.starts_at,
      endsAt: challenge.ends_at,
    })),
    count: rows.length,
  });
});

app.post('/api/challenges', requireAuth, async (request, response) => {
  const title = typeof request.body?.title === 'string' ? request.body.title.trim() : '';
  const description = typeof request.body?.description === 'string' ? request.body.description.trim() : '';
  const category = request.body?.category;
  const allowedCategories = new Set([
    'fitness', 'running', 'dance', 'photo', 'video', 'music', 'art',
    'cook', 'gaming', 'habit', 'study', 'social', 'city', 'trivia',
  ]);

  if (title.length < 5 || title.length > 100) {
    response.status(400).json({ error: 'El título debe tener entre 5 y 100 caracteres.' });
    return;
  }
  if (description.length < 10 || description.length > 500) {
    response.status(400).json({ error: 'La descripción debe tener entre 10 y 500 caracteres.' });
    return;
  }
  if (typeof category !== 'string' || !allowedCategories.has(category)) {
    response.status(400).json({ error: 'Elegí una categoría disponible.' });
    return;
  }

  const timing = resolveChallengeTiming({
    timingPreset: request.body?.timingPreset,
    creatorTimezone: request.body?.creatorTimezone,
  });
  if (timing.error) {
    response.status(400).json({ error: timing.error });
    return;
  }

  // A challenge thrown to a group is visible only inside it. Without a group it
  // is open to the community, as before.
  const groupId = request.body?.groupId ?? null;
  if (groupId !== null && (typeof groupId !== 'string' || !isUuid(groupId))) {
    response.status(400).json({ error: 'El grupo no es válido.' });
    return;
  }
  if (groupId && !await isGroupMember(pool, groupId, request.authUser.id)) {
    response.status(403).json({ error: 'Solo podés retar a un grupo del que sos parte.' });
    return;
  }

  // The symbolic stake ("el que pierde paga los helados"): free text, group
  // challenges only. Whitespace-only counts as none. Length is in code points
  // ([...s].length), which is what Postgres char_length counts in the CHECK.
  const rawStake = request.body?.stakeText ?? null;
  if (rawStake !== null && typeof rawStake !== 'string') {
    response.status(400).json({ error: 'El premio tiene que ser un texto.' });
    return;
  }
  const stakeText = rawStake?.trim() || null;
  if (stakeText && !groupId) {
    response.status(400).json({ error: 'El premio solo se puede poner en retos de grupo.' });
    return;
  }
  if (stakeText && [...stakeText].length > 80) {
    response.status(400).json({ error: 'El premio puede tener hasta 80 caracteres.' });
    return;
  }
  // One line of plain text: no control characters or line breaks (Postgres
  // refuses \u0000 and would answer 500), no direction overrides that could
  // disguise the shared message, and no broken surrogate pairs.
  // (Broken pairs are matched by hand: String#isWellFormed needs Node 20+.)
  if (stakeText && /[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(stakeText)) {
    response.status(400).json({ error: 'El premio tiene que ser una sola línea de texto común.' });
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`
      INSERT INTO challenges (
        slug, title, description, category, visibility, reward_stars,
        starts_at, ends_at, created_by, stake_stars, timing_preset,
        creator_timezone, acceptance_expires_at, evidence_starts_at, group_id, stake_text
      )
      VALUES ($1, $2, $3, $4, CASE WHEN $11::uuid IS NULL THEN 'open' ELSE 'squad' END,
              0, now(), $5, $6, $7, $8, $9, $5, $10, $11, $12)
      RETURNING id, slug, title, description, category, visibility, reward_stars,
                starts_at, ends_at, stake_stars, timing_preset, creator_timezone,
                acceptance_expires_at, evidence_starts_at, group_id, stake_text
    `, [
      `community-${randomBytes(12).toString('hex')}`,
      title,
      description,
      category,
      timing.value.acceptanceExpiresAt,
      request.authUser.id,
      timing.value.stakeStars,
      timing.value.timingPreset,
      timing.value.creatorTimezone,
      timing.value.evidenceStartsAt,
      groupId,
      stakeText,
    ]);
    const challenge = rows[0];
    await client.query('COMMIT');
    // XP is awarded after the commit: the challenge exists in the database now,
    // and a failure here can never undo the publication.
    void awardPublishedChallenge(pool, {
      challengeId: challenge.id, creatorUserId: request.authUser.id,
    });
    response.status(201).json({
      id: challenge.id,
      slug: challenge.slug,
      title: challenge.title,
      description: challenge.description,
      category: challenge.category,
      visibility: challenge.visibility,
      rewardStars: challenge.reward_stars,
      stakeStars: challenge.stake_stars,
      timingPreset: challenge.timing_preset,
      creatorTimezone: challenge.creator_timezone,
      acceptanceExpiresAt: challenge.acceptance_expires_at,
      evidenceStartsAt: challenge.evidence_starts_at,
      creatorName: request.authUser.display_name,
      creatorId: request.authUser.id,
      groupId: challenge.group_id ?? null,
      stakeText: challenge.stake_text ?? null,
      startsAt: challenge.starts_at,
      endsAt: challenge.ends_at,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.post('/api/challenges/:id/cancel', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    response.status(400).json({ error: 'El identificador del reto no es válido.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await cancelOpenStakedChallenge(client, {
      challengeId: request.params.id,
      ownerUserId: request.authUser.id,
    });
    if (result.outcome === 'not_found') {
      await client.query('ROLLBACK');
      response.status(404).json({ error: 'No se pudo cancelar ese reto abierto.' });
      return;
    }
    if (result.outcome === 'already_terminal') {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Ese reto ya se cerró y no admite otra devolución.' });
      return;
    }
    if (result.outcome === 'not_staked') {
      const cancelled = await client.query(`
        UPDATE challenges SET status = 'cancelled'
        WHERE id = $1 AND created_by = $2 AND status = 'open'
          AND stake_stars = 0 AND ends_at > clock_timestamp()
      `, [request.params.id, request.authUser.id]);
      if (cancelled.rowCount !== 1) {
        await client.query('ROLLBACK');
        response.status(404).json({ error: 'No se pudo cancelar ese reto abierto.' });
        return;
      }
      await client.query('COMMIT');
      response.json({ status: 'cancelled', refundedStars: 0 });
      return;
    }
    await client.query('COMMIT');
    response.json({ status: result.status, refundedStars: result.refundedStars });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.post('/api/challenges/:id/accept', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    response.status(400).json({ error: 'El identificador del reto no es válido.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await acceptOpenStakedChallenge(client, {
      challengeId: request.params.id,
      opponentUserId: request.authUser.id,
    });
    if (result.outcome === 'not_found') {
      await client.query('ROLLBACK');
      response.status(404).json({ error: 'No se encontró ese reto abierto.' });
      return;
    }
    if (result.outcome === 'self_accept') {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'No podés aceptar tu propio reto.' });
      return;
    }
    if (result.outcome === 'insufficient_stars') {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'No tenés suficientes Stars disponibles para aceptar ese reto.' });
      return;
    }
    if (result.outcome === 'expired') {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'El plazo para aceptar este reto ya terminó.' });
      return;
    }
    if (result.outcome === 'not_duel') {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Este reto no se juega como duelo.' });
      return;
    }
    if (result.outcome === 'already_matched' || result.outcome === 'already_terminal') {
      await client.query('ROLLBACK');
      response.status(409).json({ error: 'Este reto ya no está disponible.' });
      return;
    }
    await client.query('COMMIT');
    if (!result.alreadyAccepted) {
      void awardAcceptedChallenge(pool, {
        challengeId: result.id, opponentUserId: request.authUser.id,
      });
    }
    response.status(result.alreadyAccepted ? 200 : 201).json({
      id: result.id,
      status: 'matched',
      matchedAt: result.matchedAt,
      startsAt: result.startsAt,
      endsAt: result.endsAt,
      stakeStars: result.stakeStars,
      alreadyAccepted: result.alreadyAccepted,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.post('/api/challenges/:id/evidence', requireAuth, express.raw({ type: '*/*', limit: '100mb' }), async (request, response) => {
  if (!isUuid(request.params.id)) {
    response.status(400).json({ error: 'El identificador del reto no es válido.' });
    return;
  }
  const mediaType = typeof request.headers['content-type'] === 'string'
    ? request.headers['content-type'].split(';', 1)[0].trim().toLowerCase()
    : '';
  const inspected = inspectEvidenceMedia(request.body, mediaType);
  if (inspected.error) {
    response.status(400).json({ error: inspected.error });
    return;
  }

  let storageKey;
  const client = await pool.connect();
  try {
    storageKey = await storePrivateEvidence(request.body, inspected.extension);
    await client.query('BEGIN');
    const result = await recordChallengeEvidence(client, {
      challengeId: request.params.id,
      participantUserId: request.authUser.id,
      storageKey,
      mediaType: inspected.mediaType,
      byteSize: request.body.length,
      durationMs: inspected.durationMs,
    });
    if (result.outcome !== 'submitted') {
      await client.query('ROLLBACK');
      await deletePrivateEvidence(storageKey);
      storageKey = null;
      if (result.outcome === 'not_found') {
        response.status(404).json({ error: 'No encontramos ese reto.' });
      } else if (result.outcome === 'ineligible') {
        response.status(403).json({ error: 'No podés enviar una prueba para este reto.' });
      } else if (result.outcome === 'deadline_passed') {
        response.status(409).json({ error: 'El plazo para enviar la prueba ya terminó o todavía no empezó.' });
      } else {
        response.status(409).json({ error: 'Ya enviaste una prueba para este reto.' });
      }
      return;
    }
    await client.query('COMMIT');
    storageKey = null;
    response.status(201).json({
      id: result.id,
      submittedAt: result.submitted_at,
      votingClosesAt: result.votingClosesAt,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    if (storageKey) await deletePrivateEvidence(storageKey);
    throw error;
  } finally {
    client.release();
  }
});

app.post('/api/challenges/:id/evidence/:evidenceId/votes', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id) || !isUuid(request.params.evidenceId)) {
    response.status(400).json({ error: 'El identificador del reto o de la prueba no es válido.' });
    return;
  }
  if (typeof request.body?.isValid !== 'boolean') {
    response.status(400).json({ error: 'Indicá si la prueba cumple las condiciones del reto.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await recordChallengeEvidenceVote(client, {
      challengeId: request.params.id,
      evidenceId: request.params.evidenceId,
      voterUserId: request.authUser.id,
      isValid: request.body.isValid,
    });
    if (result.outcome !== 'recorded') {
      await client.query('ROLLBACK');
      if (result.outcome === 'ineligible') {
        response.status(403).json({ error: 'No podés votar tu propia prueba ni una prueba de tu reto.' });
      } else if (result.outcome === 'voting_closed') {
        response.status(409).json({ error: 'La votación no está abierta.' });
      } else if (result.outcome === 'duplicate_vote') {
        response.status(409).json({ error: 'Ya votaste esta prueba.' });
      } else if (result.outcome === 'participants_done') {
        response.status(403).json({ error: 'Ya votaste durante el duelo: el desempate lo decide la comunidad.' });
      } else {
        response.status(404).json({ error: 'No encontramos esa prueba para el reto.' });
      }
      return;
    }
    await client.query('COMMIT');
    void awardVote(pool, {
      evidenceId: result.evidenceId ?? evidenceId, voterUserId: request.authUser.id,
    });
    if (result.validated) {
      void awardValidatedProof(pool, {
        evidenceId: result.evidenceId ?? evidenceId,
        participantUserId: result.evidenceOwnerUserId,
      });
    }
    response.status(201).json({
      voteCount: result.voteCount,
      validCount: result.validCount,
      quorumReached: result.quorumReached,
      validated: result.validated,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.get('/api/challenges/:id/evidence', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    response.status(400).json({ error: 'El identificador del reto no es válido.' });
    return;
  }
  const { rows: challengeRows } = await pool.query(`
    SELECT participation_mode, status, created_by, accepted_by, starts_at, ends_at, group_id,
           (SELECT count(*)::int FROM group_members m WHERE m.group_id = c.group_id) AS group_size
    FROM challenges c WHERE id = $1 AND ${challengeVisibleTo('$2')}
  `, [request.params.id, request.authUser.id]);
  const challenge = challengeRows[0];
  if (!challenge) {
    response.status(404).json({ error: 'No encontramos ese reto.' });
    return;
  }
  const now = Date.now();
  const startsAt = new Date(challenge.starts_at).getTime();
  const endsAt = new Date(challenge.ends_at).getTime();
  const inVotingWindow = now >= endsAt && now < endsAt + 24 * 60 * 60 * 1000;
  const participant = [challenge.created_by, challenge.accepted_by].includes(request.authUser.id);
  const inGroup = challenge.group_id !== null;
  const canInspectOwnEvidence = now >= startsAt && now <= endsAt
    && (challenge.participation_mode === 'weekly' ? challenge.status === 'open' : challenge.status === 'matched' && participant);
  if (!inVotingWindow && !canInspectOwnEvidence) {
    response.status(409).json({ error: 'Las pruebas todavía no están disponibles para este reto.' });
    return;
  }
  const { rows } = await pool.query(`
    SELECT challenge.participation_mode, challenge.created_by, challenge.accepted_by,
           evidence.id, evidence.participant_user_id, uploader.display_name AS participant_name,
           evidence.media_type, evidence.submitted_at, evidence.storage_key IS NOT NULL AS has_media,
           votes.vote_count, votes.valid_count, own_vote.is_valid AS my_vote
    FROM challenges challenge
    JOIN challenge_evidence evidence ON evidence.challenge_id = challenge.id
    JOIN users uploader ON uploader.id = evidence.participant_user_id
    JOIN LATERAL (
      SELECT count(*)::int AS vote_count,
             count(*) FILTER (WHERE is_valid)::int AS valid_count
      FROM challenge_evidence_votes WHERE evidence_id = evidence.id
    ) votes ON true
    LEFT JOIN challenge_evidence_votes own_vote
      ON own_vote.evidence_id = evidence.id AND own_vote.voter_user_id = $2
    WHERE challenge.id = $1 AND ${challengeVisibleTo('$2', 'challenge')}
      AND challenge.ends_at <= clock_timestamp()
      AND challenge.ends_at + interval '24 hours' > clock_timestamp()
      AND ((challenge.participation_mode = 'duel' AND challenge.status = 'matched')
        OR (challenge.participation_mode = 'weekly' AND challenge.status = 'open'))
      AND ($3::boolean OR evidence.participant_user_id = $2)
    ORDER BY evidence.submitted_at, evidence.id
  `, [request.params.id, request.authUser.id, inVotingWindow]);
  response.setHeader('Cache-Control', 'private, no-store');
  response.json({
    votingClosesAt: new Date(endsAt + 24 * 60 * 60 * 1000),
    groupVote: inGroup,
    evidence: rows.map((item) => ({
      id: item.id,
      participantUserId: item.participant_user_id,
      participantName: item.participant_name,
      mediaType: item.media_type,
      submittedAt: item.submitted_at,
      hasMedia: item.has_media,
      voteCount: item.vote_count,
      validCount: item.valid_count,
      myVote: item.my_vote,
      // In a group every member judges every proof but their own, the rival
      // included. Elsewhere the two players leave the judging to others.
      canVote: inVotingWindow && (challenge.participation_mode === 'weekly' || inGroup
        ? item.participant_user_id !== request.authUser.id
        : !participant) && item.participant_user_id !== request.authUser.id && item.my_vote === null,
      eligibleVoters: inGroup ? Math.max(0, challenge.group_size - 1) : null,
      mediaUrl: inVotingWindow && item.has_media ? `/api/challenges/${request.params.id}/evidence/${item.id}/media` : null,
    })),
  });
});

app.get('/api/challenges/:id/evidence/:evidenceId/media', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id) || !isUuid(request.params.evidenceId)) {
    response.status(400).json({ error: 'El identificador del reto o de la prueba no es válido.' });
    return;
  }
  const evidence = await findReadableChallengeEvidence(pool, {
    challengeId: request.params.id,
    evidenceId: request.params.evidenceId,
    viewerUserId: request.authUser.id,
  });
  if (!evidence) {
    response.status(404).json({ error: 'La prueba no está disponible.' });
    return;
  }
  try {
    const media = await readPrivateEvidence(evidence.storage_key);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.type(evidence.media_type).send(media);
  } catch (error) {
    if (error.code === 'ENOENT') {
      response.status(404).json({ error: 'La prueba no está disponible.' });
      return;
    }
    throw error;
  }
});

app.post('/api/challenges/:id/settle', requireAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    response.status(400).json({ error: 'El identificador del reto no es válido.' });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await settleChallenge(client, request.params.id, {
      requesterUserId: request.authUser.id,
    });
    if (result.outcome !== 'settled' && result.outcome !== 'already_settled') {
      await client.query('ROLLBACK');
      if (result.outcome === 'not_found') {
        response.status(404).json({ error: 'No encontramos ese duelo.' });
      } else if (result.outcome === 'ineligible') {
        response.status(403).json({ error: 'Solo los participantes pueden solicitar el resultado.' });
      } else {
        response.status(409).json({ error: 'El duelo todavía no está listo para finalizar.' });
      }
      return;
    }
    await client.query('COMMIT');
    if (!result.alreadySettled) {
      void awardSettlement(pool, {
        challengeId: result.id,
        participantIds: result.participantIds,
        winnerUserId: result.winnerUserId,
        tied: result.basis === 'tie',
        settledAt: result.settledAt,
      });
      // A completed challenge qualifies the person who invited them, if any.
      for (const participantId of result.participantIds ?? []) {
        void awardInvite(pool, { inviteeUserId: participantId });
      }
    }
    response.json({
      status: result.status,
      winnerUserId: result.winnerUserId,
      // Why the pot moved the way it did, so the client can explain it instead
      // of inventing an outcome.
      basis: result.basis ?? null,
      // Present only when the community settled it, so the screen can say how
      // many people decided rather than implying the result was unanimous.
      community: result.community ?? null,
      // A tie is a shared trophy: nobody lost, and the screen offers a rematch.
      tied: result.basis === 'tie',
      // Stars are earned, never staked: what each player got from this duel.
      rewards: result.rewards ?? [],
      settledAt: result.settledAt,
      alreadySettled: result.outcome === 'already_settled',
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

app.get('/api/challenges/:id', optionalAuth, async (request, response) => {
  if (!isUuid(request.params.id)) {
    response.status(400).json({ error: 'El identificador del reto no es válido.' });
    return;
  }

  const { rows } = await pool.query(`
    SELECT c.id, c.slug, c.title, c.description, c.category, c.visibility, c.reward_stars,
           c.stake_stars, c.timing_preset, c.creator_timezone, c.acceptance_expires_at,
           c.evidence_starts_at, c.status, c.accepted_by, c.winner_user_id, c.settled_at,
           c.participation_mode,
           c.starts_at, c.ends_at, c.created_by AS creator_id, u.display_name AS creator_name,
           (SELECT count(*) FROM challenge_evidence e WHERE e.challenge_id = c.id)::int AS evidence_count,
           -- The Stars this duel granted the viewer, straight from the ledger.
           (SELECT COALESCE(sum(p.amount), 0)
              FROM stars_ledger_postings p
              JOIN stars_ledger_transactions t ON t.id = p.transaction_id
             WHERE t.event_key = 'duel-reward:' || c.id::text
               AND p.direction = 'credit' AND p.wallet_user_id = $2::uuid)::int AS stars_earned,
           opponent.display_name AS opponent_name,
           c.group_id, g.name AS group_name, c.stake_text
    FROM challenges c
    LEFT JOIN users u ON u.id = c.created_by
    LEFT JOIN users opponent ON opponent.id = c.accepted_by
    LEFT JOIN groups g ON g.id = c.group_id
    WHERE c.id = $1
      AND ${challengeVisibleTo('$2')}
      AND (
        (c.status = 'open' AND c.starts_at <= now() AND c.ends_at > now())
        OR (c.status = 'open' AND c.participation_mode = 'weekly' AND $2::uuid IS NOT NULL
          AND c.ends_at <= now() AND c.ends_at + interval '24 hours' > now())
        -- A matched duel stays open to its participants until the community
        -- window closes, not until the voting window does: with the tiebreak
        -- round it is still being decided, and hiding it would show its own
        -- players a "not available" page while their Stars are in escrow.
        -- A duel in progress is private to the two people in it. The old
        -- condition only checked that somebody was logged in, which meant any
        -- account could open anyone else's live duel and watch it being played.
        OR (c.status = 'matched' AND $2::uuid IN (c.created_by, c.accepted_by)
            AND (c.ends_at + $3::interval) > now())
        OR (c.status IN ('settled', 'refunded') AND $2::uuid IN (c.created_by, c.accepted_by))
        -- In a group the whole group is the jury, so every member follows the
        -- duel from start to result. challengeVisibleTo above already limits
        -- this to members.
        OR (c.group_id IS NOT NULL AND c.status IN ('matched', 'settled', 'refunded'))
      )
  `, [request.params.id, request.authUser?.id ?? null, `${DUEL_VISIBLE_AFTER_MS / 3_600_000} hours`]);

  if (rows.length === 0) {
    response.status(404).json({ error: 'No encontramos ese reto activo.' });
    return;
  }

  const challenge = rows[0];
  response.json({
    id: challenge.id,
    slug: challenge.slug,
    title: challenge.title,
    description: challenge.description,
    category: challenge.category,
    visibility: challenge.visibility,
    rewardStars: challenge.reward_stars,
    stakeStars: challenge.stake_stars,
    timingPreset: challenge.timing_preset,
    creatorTimezone: challenge.creator_timezone,
    acceptanceExpiresAt: challenge.acceptance_expires_at,
    evidenceStartsAt: challenge.evidence_starts_at,
    creatorName: challenge.creator_name,
    creatorId: challenge.creator_id,
    participationMode: challenge.participation_mode,
    status: challenge.status,
    acceptedBy: request.authUser && [challenge.creator_id, challenge.accepted_by].includes(request.authUser.id)
      ? challenge.accepted_by : null,
    winnerUserId: request.authUser && [challenge.creator_id, challenge.accepted_by].includes(request.authUser.id)
      ? challenge.winner_user_id : null,
    settledAt: challenge.settled_at,
    startsAt: challenge.starts_at,
    endsAt: challenge.ends_at,
    // Needed to name the rival, on the result and on the rematch.
    opponentName: challenge.opponent_name ?? null,
    // Both showed up and the votes did not separate them: a shared trophy.
    tied: challenge.status === 'refunded' && challenge.evidence_count >= 2,
    starsEarned: challenge.stars_earned,
    groupId: challenge.group_id ?? null,
    groupName: challenge.group_name ?? null,
    stakeText: challenge.stake_text ?? null,
  });
});

app.use((error, _request, response, _next) => {
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error('API request failed:', error);
  response.status(status).json({
    error: status === 500 ? 'No se pudo completar la solicitud.' : 'La solicitud no es válida.',
  });
});

export { app, pool };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // PORT is what hosts like Railway hand the process; API_PORT wins locally.
  const port = Number(process.env.API_PORT || process.env.PORT || 3001);
  const host = process.env.API_HOST || '127.0.0.1';
  const server = app.listen(port, host, () => {
    console.log(`CHALLEX API listening on http://${host}:${port}`);
  });
  // The catalogue is reference data, not a migration: seeding it at start-up
  // means a new environment is never missing a product, and the upsert is
  // idempotent.
  await syncCatalogue(pool);
  const stopExpiryWorker = startChallengeExpiryWorker(pool);
  const stopEvidenceRetentionWorker = startChallengeEvidenceRetentionWorker(pool);
  const stopSettlementWorker = startChallengeSettlementWorker(pool);
  const stopWeeklyRewardWorker = startWeeklyChallengeRewardWorker(pool);
  const stopProgressionWorker = startProgressionReconciliation(pool);

  async function shutdown() {
    stopExpiryWorker();
    stopEvidenceRetentionWorker();
    stopSettlementWorker();
    stopWeeklyRewardWorker();
    stopProgressionWorker();
    server.close();
    await pool.end();
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
