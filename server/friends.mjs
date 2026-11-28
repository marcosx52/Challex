/**
 * Friendships.
 *
 * Mutual and consent-based: an edge exists only after both people agreed.
 * There is no follower model, so nobody can see another person's progress
 * without having asked and been answered.
 *
 * Blocking lives here because a friend request is a channel to a stranger, and
 * a channel needs a way out. A block is one-directional and always wins: it
 * hides the user, removes any friendship, and refuses future requests both ways.
 *
 * What a friend may see is decided by the owner (2026-10-11): progression
 * (level, XP, rank, streak, badges) and the challenges they are involved in.
 * Duel history is deliberately not exposed.
 */

import { awardAndProject } from './progression.mjs';

const MAX_FRIENDS = 200;
const MAX_INVITES_PER_USER = 10;
const INVITE_BONUS_XP = 50;

export const FRIEND_ERRORS = Object.freeze({
  SELF: 'No podés ser tu propio amigo.',
  NOT_FOUND: 'No encontramos ese usuario.',
  BLOCKED: 'No podés agregar a esta persona.',
  BLOCKED_BY_THEM: 'Esta persona no acepta solicitudes.',
  ALREADY_FRIENDS: 'Ya son amigos.',
  LIMIT: `Llegaste al máximo de ${MAX_FRIENDS} amigos.`,
  PENDING: 'Ya hay una solicitud pendiente.',
  NO_REQUEST: 'No hay una solicitud para responder.',
  ALREADY_ANSWERED: 'Esta solicitud ya se respondió.',
  NOT_FRIENDS: 'No son amigos.',
});

/* ------------------------------------------------------------------ */
/* Blocking                                                            */
/* ------------------------------------------------------------------ */

/** True when either side has blocked the other. */
export async function isBlockedEitherWay(client, userA, userB) {
  const { rows } = await client.query(
    `SELECT 1 FROM user_blocks
      WHERE (blocker_id = $1 AND blocked_id = $2)
         OR (blocker_id = $2 AND blocked_id = $1)`,
    [userA, userB],
  );
  return rows.length > 0;
}

export async function blockedUserIds(client, userId) {
  const { rows } = await client.query(
    `SELECT blocked_id FROM user_blocks WHERE blocker_id = $1
     UNION
     SELECT blocker_id FROM user_blocks WHERE blocked_id = $1`,
    [userId],
  );
  return new Set(rows.map((row) => row.blocked_id ?? row.blocker_id));
}

/**
 * Blocking removes the friendship in both directions and cancels any request in
 * flight. It is not reversible by the other party in any way.
 */
export async function blockUser(client, { blockerUserId, blockedUserId }) {
  if (blockerUserId === blockedUserId) return { outcome: 'self' };

  const target = await client.query('SELECT id FROM users WHERE id = $1', [blockedUserId]);
  if (target.rows.length === 0) return { outcome: 'not_found' };

  await client.query(
    `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)
     ON CONFLICT (blocker_id, blocked_id) DO NOTHING`,
    [blockerUserId, blockedUserId],
  );

  await client.query(
    `DELETE FROM friendships
      WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)`,
    [blockerUserId, blockedUserId],
  );

  await client.query(
    `UPDATE friend_requests
        SET status = 'declined', responded_at = now()
      WHERE status = 'pending'
        AND ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))`,
    [blockerUserId, blockedUserId],
  );

  return { outcome: 'ok' };
}

export async function unblockUser(client, { blockerUserId, blockedUserId }) {
  await client.query('DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [
    blockerUserId,
    blockedUserId,
  ]);
  return { outcome: 'ok' };
}

/* ------------------------------------------------------------------ */
/* Requests                                                            */
/* ------------------------------------------------------------------ */

export async function sendFriendRequest(client, { requesterUserId, addresseeUserId }) {
  if (requesterUserId === addresseeUserId) return { outcome: 'self' };

  const target = await client.query('SELECT id FROM users WHERE id = $1', [addresseeUserId]);
  if (target.rows.length === 0) return { outcome: 'not_found' };

  if (await isBlockedEitherWay(client, requesterUserId, addresseeUserId)) {
    const blockedByThem = await client.query(
      'SELECT 1 FROM user_blocks WHERE blocker_id = $2 AND blocked_id = $1',
      [requesterUserId, addresseeUserId],
    );
    return { outcome: blockedByThem.rows.length > 0 ? 'blocked_by_them' : 'blocked' };
  }

  const friends = await client.query(
    'SELECT 1 FROM friendships WHERE user_id = $1 AND friend_id = $2',
    [requesterUserId, addresseeUserId],
  );
  if (friends.rows.length > 0) return { outcome: 'already_friends' };

  // A pending request in either direction is a duplicate the other side would
  // answer, so it is reported rather than silently creating a second one.
  const pending = await client.query(
    `SELECT requester_id FROM friend_requests
      WHERE status = 'pending'
        AND ((requester_id = $1 AND addressee_id = $2)
          OR (requester_id = $2 AND addressee_id = $1))`,
    [requesterUserId, addresseeUserId],
  );
  if (pending.rows.length > 0) return { outcome: 'pending' };

  const { rows } = await client.query(
    `INSERT INTO friend_requests (requester_id, addressee_id)
     VALUES ($1, $2)
     RETURNING id, requester_id, addressee_id, created_at`,
    [requesterUserId, addresseeUserId],
  );
  return { outcome: 'sent', request: rows[0] };
}

async function loadAnswerableRequest(client, { requestId, responderUserId }) {
  const { rows } = await client.query(
    `SELECT id, requester_id, addressee_id, status FROM friend_requests
      WHERE id = $1 AND addressee_id = $2
      FOR UPDATE`,
    [requestId, responderUserId],
  );
  return rows[0];
}

export async function acceptFriendRequest(client, { requestId, responderUserId }) {
  const request = await loadAnswerableRequest(client, { requestId, responderUserId });
  if (!request) return { outcome: 'no_request' };
  if (request.status !== 'pending') return { outcome: 'already_answered' };

  if (await isBlockedEitherWay(client, request.requester_id, request.addressee_id)) {
    return { outcome: 'blocked' };
  }

  const count = await client.query('SELECT count(*)::int AS n FROM friendships WHERE user_id = $1', [
    responderUserId,
  ]);
  if (count.rows[0].n >= MAX_FRIENDS) return { outcome: 'limit' };

  await client.query(
    `UPDATE friend_requests SET status = 'accepted', responded_at = now() WHERE id = $1`,
    [request.id],
  );

  // Both directions, so "my friends" is one lookup and a dropped row can never
  // leave a half-friendship that only one side can see.
  await client.query(
    `INSERT INTO friendships (user_id, friend_id, invited_by)
     VALUES ($1, $2, $3), ($2, $1, $3)
     ON CONFLICT (user_id, friend_id) DO NOTHING`,
    [request.requester_id, request.addressee_id, request.requester_id],
  );

  return {
    outcome: 'accepted',
    friendId: request.requester_id,
    invitedBy: request.requester_id,
  };
}

export async function declineFriendRequest(client, { requestId, responderUserId }) {
  const request = await loadAnswerableRequest(client, { requestId, responderUserId });
  if (!request) return { outcome: 'no_request' };
  if (request.status !== 'pending') return { outcome: 'already_answered' };

  await client.query(
    `UPDATE friend_requests SET status = 'declined', responded_at = now() WHERE id = $1`,
    [request.id],
  );
  return { outcome: 'declined' };
}

export async function removeFriend(client, { userId, friendUserId }) {
  const { rowCount } = await client.query(
    `DELETE FROM friendships
      WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)`,
    [userId, friendUserId],
  );
  if (rowCount === 0) return { outcome: 'not_friends' };
  return { outcome: 'removed' };
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export async function listFriends(client, userId) {
  const { rows } = await client.query(`
    SELECT u.id, u.display_name, f.invited_by, f.created_at
      FROM friendships f
      JOIN users u ON u.id = f.friend_id
     WHERE f.user_id = $1
     ORDER BY f.created_at DESC, u.id
  `, [userId]);
  return rows.map((row) => ({
    userId: row.id,
    displayName: row.display_name,
    invitedByMe: row.invited_by === userId,
    since: row.created_at,
  }));
}

export async function listPendingRequests(client, userId) {
  const { rows } = await client.query(`
    SELECT r.id, r.created_at,
           CASE WHEN r.requester_id = $1 THEN 'outgoing' ELSE 'incoming' END AS direction,
           u.id AS other_user_id, u.display_name
      FROM friend_requests r
      JOIN users u ON u.id = CASE WHEN r.requester_id = $1 THEN r.addressee_id ELSE r.requester_id END
     WHERE r.status = 'pending' AND (r.requester_id = $1 OR r.addressee_id = $1)
     ORDER BY r.created_at DESC
  `, [userId]);
  return rows.map((row) => ({
    id: row.id,
    direction: row.direction,
    otherUserId: row.other_user_id,
    displayName: row.display_name,
    createdAt: row.created_at,
  }));
}

/** The subset of people a viewer is allowed to look up. */
export async function listVisibleFriends(client, viewerUserId, otherUserId) {
  const { rows } = await client.query(
    `SELECT 1 FROM friendships
      WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)`,
    [viewerUserId, otherUserId],
  );
  if (rows.length > 0) return { visible: true, reason: 'friends' };

  if (await isBlockedEitherWay(client, viewerUserId, otherUserId)) {
    return { visible: false, reason: 'blocked' };
  }
  return { visible: false, reason: 'not_friends' };
}

/* ------------------------------------------------------------------ */
/* The invitation bonus                                                */
/* ------------------------------------------------------------------ */

/**
 * +50 XP for the person who invited, once the invitee completes their first
 * challenge, capped at 10 qualifying invitations.
 *
 * The award key is `invite_qualified:<inviteeId>`, which is once per pair by
 * construction, and the cap is checked against the journal so a retry or a
 * concurrent completion cannot slip past it.
 */
export async function awardInviteQualification(client, { inviteeUserId }) {
  // `invited_by <> $1` matters: the edge a person holds toward their own friend
  // carries their own id, and without this the inviter would be paid for
  // "inviting" the person they invited.
  const { rows: inviterRows } = await client.query(
    'SELECT invited_by FROM friendships WHERE user_id = $1 AND invited_by <> $1',
    [inviteeUserId],
  );

  if (inviterRows.length === 0) return { awarded: false, reason: 'not_invited' };
  const inviterUserId = inviterRows[0].invited_by;

  const { rows: qualifyingRows } = await client.query(
    `SELECT reason FROM xp_awards
      WHERE user_id = $1 AND award_key = $2`,
    [inviterUserId, `invite_qualified:${inviteeUserId}`],
  );
  if (qualifyingRows.length > 0) return { awarded: false, reason: 'already_qualified' };

  const { rows: capRows } = await client.query(
    `SELECT count(*)::int AS n FROM xp_awards
      WHERE user_id = $1 AND reason = 'invite_qualified'`,
    [inviterUserId],
  );
  if (capRows[0].n >= MAX_INVITES_PER_USER) return { awarded: false, reason: 'cap_reached' };

  return awardAndProject(client, {
    userId: inviterUserId,
    reason: 'invite_qualified',
    sourceType: 'user',
    sourceId: inviteeUserId,
    amount: INVITE_BONUS_XP,
  });
}

export const FRIEND_LIMITS = Object.freeze({
  maxFriends: MAX_FRIENDS,
  maxInvites: MAX_INVITES_PER_USER,
  inviteBonusXp: INVITE_BONUS_XP,
});
