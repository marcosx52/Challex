/**
 * Private groups.
 *
 * The group of friends is the product: 2 to 12 people who already know each
 * other, playing challenges only they can see. There is no search and no public
 * directory. The only door is the invite link a member shares, which carries the
 * group's code. Whoever holds the code can join until the group is full, and the
 * owner can rotate the code to close every old link at once.
 *
 * Blocking still wins inside a group: nobody joins a group where a member has
 * blocked them, or that holds somebody they blocked.
 */

import { randomInt } from 'node:crypto';
import { isBlockedEitherWay } from './friends.mjs';

export const GROUP_LIMITS = Object.freeze({
  maxMembers: 12,
  maxGroupsPerUser: 10,
  nameMin: 3,
  nameMax: 40,
});

export const GROUP_ERRORS = Object.freeze({
  NAME: `El nombre del grupo tiene que tener entre ${GROUP_LIMITS.nameMin} y ${GROUP_LIMITS.nameMax} caracteres.`,
  TOO_MANY_GROUPS: `Ya estás en ${GROUP_LIMITS.maxGroupsPerUser} grupos, que es el máximo.`,
  NOT_FOUND: 'No encontramos ese grupo.',
  INVALID_CODE: 'Ese link de invitación no es válido o ya no funciona.',
  FULL: `El grupo ya tiene ${GROUP_LIMITS.maxMembers} personas, que es el máximo.`,
  BLOCKED: 'No podés entrar a este grupo.',
  NOT_OWNER: 'Solo quien creó el grupo puede hacer esto.',
});

/** No 0/O or 1/I, so a code read aloud or copied by hand still works. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateInviteCode() {
  let code = '';
  for (let index = 0; index < 8; index += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

export function normalizeInviteCode(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z2-9]{8}$/.test(code) ? code : null;
}

export function validateGroupName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/g, ' ');
  return name.length >= GROUP_LIMITS.nameMin && name.length <= GROUP_LIMITS.nameMax ? name : null;
}

/** SQL that is true when `$viewer` may see challenge `c`. Shared by every read. */
export function challengeVisibleTo(viewerParameter, alias = 'c') {
  return `(${alias}.visibility = 'open' OR (${alias}.visibility = 'squad' AND EXISTS (
    SELECT 1 FROM group_members visible_member
     WHERE visible_member.group_id = ${alias}.group_id
       AND visible_member.user_id = ${viewerParameter}::uuid
  )))`;
}

export async function isGroupMember(database, groupId, userId) {
  if (!userId) return false;
  const { rowCount } = await database.query(
    'SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2',
    [groupId, userId],
  );
  return rowCount === 1;
}

async function groupCount(client, userId) {
  const { rows } = await client.query('SELECT count(*)::int AS n FROM group_members WHERE user_id = $1', [userId]);
  return rows[0].n;
}

export async function createGroup(client, { ownerUserId, name }) {
  const cleanName = validateGroupName(name);
  if (!cleanName) return { outcome: 'invalid_name' };
  // Serialises a user's own group creations so the per-user cap is a real ceiling.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`challex:groups:${ownerUserId}`]);
  if (await groupCount(client, ownerUserId) >= GROUP_LIMITS.maxGroupsPerUser) return { outcome: 'too_many_groups' };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateInviteCode();
    const { rows } = await client.query(`
      INSERT INTO groups (name, created_by, invite_code)
      VALUES ($1, $2, $3)
      ON CONFLICT (invite_code) DO NOTHING
      RETURNING id, name, invite_code, created_at
    `, [cleanName, ownerUserId, code]);
    if (rows[0]) {
      await client.query(
        "INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, 'owner')",
        [rows[0].id, ownerUserId],
      );
      return { outcome: 'created', group: rows[0] };
    }
  }
  throw new Error('Could not generate a unique invite code.');
}

export async function listMyGroups(database, userId) {
  const { rows } = await database.query(`
    SELECT g.id, g.name, me.role, me.joined_at,
           (SELECT count(*)::int FROM group_members m WHERE m.group_id = g.id) AS member_count,
           (SELECT count(*)::int FROM challenges c
             WHERE c.group_id = g.id AND c.status IN ('open', 'matched')) AS active_challenges
      FROM group_members me
      JOIN groups g ON g.id = me.group_id
     WHERE me.user_id = $1
     ORDER BY me.joined_at
  `, [userId]);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    role: row.role,
    memberCount: row.member_count,
    activeChallenges: row.active_challenges,
    joinedAt: row.joined_at,
  }));
}

/** A member's view of the group. The invite code is shown only to members. */
export async function readGroup(database, { groupId, viewerUserId }) {
  if (!await isGroupMember(database, groupId, viewerUserId)) return null;
  const { rows: groupRows } = await database.query(
    'SELECT id, name, invite_code, created_by, created_at FROM groups WHERE id = $1',
    [groupId],
  );
  const group = groupRows[0];
  if (!group) return null;
  const { rows: members } = await database.query(`
    SELECT m.user_id, u.display_name, m.role, m.joined_at
      FROM group_members m
      JOIN users u ON u.id = m.user_id
     WHERE m.group_id = $1
     ORDER BY m.role = 'owner' DESC, m.joined_at
  `, [groupId]);
  const viewer = members.find((member) => member.user_id === viewerUserId);
  return {
    id: group.id,
    name: group.name,
    inviteCode: group.invite_code,
    createdAt: group.created_at,
    viewerRole: viewer?.role ?? 'member',
    maxMembers: GROUP_LIMITS.maxMembers,
    members: members.map((member) => ({
      userId: member.user_id,
      displayName: member.display_name,
      role: member.role,
      joinedAt: member.joined_at,
    })),
  };
}

/** What the invite link shows before joining: the name and the size, nothing else. */
export async function previewInvite(database, code) {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return null;
  const { rows } = await database.query(`
    SELECT g.id, g.name, owner.display_name AS owner_name,
           (SELECT count(*)::int FROM group_members m WHERE m.group_id = g.id) AS member_count
      FROM groups g
      JOIN group_members om ON om.group_id = g.id AND om.role = 'owner'
      JOIN users owner ON owner.id = om.user_id
     WHERE g.invite_code = $1
  `, [normalized]);
  const row = rows[0];
  if (!row) return null;
  return {
    groupId: row.id,
    name: row.name,
    ownerName: row.owner_name,
    memberCount: row.member_count,
    full: row.member_count >= GROUP_LIMITS.maxMembers,
  };
}

export async function joinGroupByCode(client, { userId, code }) {
  const normalized = normalizeInviteCode(code);
  if (!normalized) return { outcome: 'invalid_code' };
  const { rows } = await client.query('SELECT id FROM groups WHERE invite_code = $1 FOR UPDATE', [normalized]);
  const group = rows[0];
  if (!group) return { outcome: 'invalid_code' };

  if (await isGroupMember(client, group.id, userId)) return { outcome: 'already_member', groupId: group.id };

  const { rows: members } = await client.query('SELECT user_id FROM group_members WHERE group_id = $1', [group.id]);
  if (members.length >= GROUP_LIMITS.maxMembers) return { outcome: 'full' };
  for (const member of members) {
    if (await isBlockedEitherWay(client, userId, member.user_id)) return { outcome: 'blocked' };
  }
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`challex:groups:${userId}`]);
  if (await groupCount(client, userId) >= GROUP_LIMITS.maxGroupsPerUser) return { outcome: 'too_many_groups' };

  await client.query('INSERT INTO group_members (group_id, user_id) VALUES ($1, $2)', [group.id, userId]);
  return { outcome: 'joined', groupId: group.id };
}

/**
 * Leaving is always allowed and silent. When the owner leaves, the oldest
 * remaining member becomes the owner; when the last person leaves, the group
 * stays in the database (its challenges reference it) but has nobody in it.
 */
export async function leaveGroup(client, { groupId, userId }) {
  const { rows } = await client.query(
    'SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2 FOR UPDATE',
    [groupId, userId],
  );
  if (!rows[0]) return { outcome: 'not_found' };
  await client.query('SELECT id FROM groups WHERE id = $1 FOR UPDATE', [groupId]);
  await client.query('DELETE FROM group_members WHERE group_id = $1 AND user_id = $2', [groupId, userId]);
  if (rows[0].role === 'owner') {
    await client.query(`
      UPDATE group_members SET role = 'owner'
       WHERE (group_id, user_id) = (
         SELECT group_id, user_id FROM group_members
          WHERE group_id = $1 ORDER BY joined_at, user_id LIMIT 1
       )
    `, [groupId]);
  }
  return { outcome: 'left' };
}

/** A new code closes every link shared so far. Owner only. */
export async function rotateInviteCode(client, { groupId, userId }) {
  const { rows } = await client.query(
    'SELECT role FROM group_members WHERE group_id = $1 AND user_id = $2',
    [groupId, userId],
  );
  if (!rows[0]) return { outcome: 'not_found' };
  if (rows[0].role !== 'owner') return { outcome: 'not_owner' };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateInviteCode();
    const updated = await client.query(`
      UPDATE groups SET invite_code = $2
       WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM groups WHERE invite_code = $2)
      RETURNING invite_code
    `, [groupId, code]);
    if (updated.rowCount === 1) return { outcome: 'rotated', inviteCode: updated.rows[0].invite_code };
  }
  throw new Error('Could not generate a unique invite code.');
}
