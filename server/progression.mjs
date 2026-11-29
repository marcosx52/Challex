import { xpMultiplier } from './shop.mjs';

/**
 * The XP multiplier is a product of the shop, so the rules live there; this
 * module only consults it so the two currencies stay separate.
 */
/**
 * Progression: XP awards, level curve, streaks and daily caps.
 *
 * XP is a score, never a currency. Nothing in this module can move Stars, and
 * nothing in the Stars ledger calls into it. The award path mirrors the Stars
 * ledger's guarantees: an append-only journal with a unique award key, a
 * projection maintained in the same transaction, and recomputable totals.
 */

/** Reasons that may be farmed by repetition are capped per user per day. */
const DAILY_CAP = 150;
const CAPPED_REASONS = new Set(['vote_cast', 'proof_validated']);

/** XP per event. Winning beats losing, but losing is never worthless. */
export const XP_REWARDS = Object.freeze({
  challenge_published: 25,
  challenge_accepted: 25,
  challenge_completed: 50,
  duel_won: 75,
  duel_lost: 50,
  duel_refunded: 10,
  // A tie is a shared trophy: more than a refund, a little less than a win.
  duel_tied: 60,
  vote_cast: 10,
  proof_validated: 25,
  weekly_completed: 100,
  streak_day: 5,
  invite_qualified: 50,
});

/** XP required to go from `level` to `level + 1`. */
export function xpForNextLevel(level) {
  return Math.round(100 * level ** 1.35);
}

/** Level is always derived from the total; it is never stored. */
export function levelForXp(totalXp) {
  let level = 1;
  let remaining = Math.max(0, Math.floor(totalXp));
  while (remaining >= xpForNextLevel(level)) {
    remaining -= xpForNextLevel(level);
    level += 1;
  }
  return { level, xpIntoLevel: remaining, xpForNext: xpForNextLevel(level) };
}

export function progressionSummary(totalXp, currentStreak, longestStreak) {
  return {
    totalXp,
    ...levelForXp(totalXp),
    currentStreak,
    longestStreak: Math.max(longestStreak ?? 0, currentStreak ?? 0),
  };
}

/**
 * Awards XP once. Returns `awarded: false` when the key was already spent or the
 * daily cap is exhausted — in both cases the caller gets a definitive answer
 * without an error, because a rejected award is an expected outcome here.
 */
export async function awardXp(client, { userId, reason, sourceType = null, sourceId = null, amount }) {
  const base = amount ?? XP_REWARDS[reason];
  if (!base) throw new Error(`Unknown XP reason: ${reason}`);

  // A purchased XP boost multiplies what the award is worth. It is applied here,
  // before the journal row, so the daily budget is consumed by the XP actually
  // granted: a boost therefore cannot raise the daily judging ceiling, only
  // convert the same budget into more XP.
  const value = base * await xpMultiplier(client, userId);

  // The key is `<user>:<reason>:<source>`. The user is part of it on purpose:
  // a settlement grants the same reason to both participants from the same
  // challenge, and a shared key would silently drop all but the first.
  const awardKey = sourceId ? `${userId}:${reason}:${sourceId}` : null;
  if (!awardKey) throw new Error(`XP reason ${reason} requires a sourceId`);

  // A single reference to the RETURNING row decides the outcome: one row means
  // the award happened, zero rows means the key was already spent.
  const { rows } = await client.query(
    `WITH inserted AS (
       INSERT INTO xp_awards (user_id, amount, reason, source_type, source_id, award_key)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (award_key) DO NOTHING
       RETURNING amount
     )
     SELECT amount FROM inserted`,
    [userId, value, reason, sourceType, sourceId, awardKey],
  );

  if (rows.length === 0) return { awarded: false, amount: 0, capped: false };
  return { awarded: true, amount: rows[0].amount, capped: false };
}

/**
 * Same as awardXp but enforces the daily budget. Capped reasons go through here;
 * everything else can use awardXp directly.
 */
export async function awardXpCapped(client, options) {
  const { userId, reason } = options;
  if (!CAPPED_REASONS.has(reason)) return awardXp(client, options);

  // Lock today's budget row so two concurrent awards cannot both read the same
  // remaining amount and overshoot the cap.
  await client.query(
    `INSERT INTO xp_daily_caps (user_id, award_date, awarded_xp)
     VALUES ($1, (now() AT TIME ZONE 'UTC')::date, 0)
     ON CONFLICT (user_id, award_date) DO NOTHING`,
    [userId],
  );

  const budget = await client.query(
    `SELECT awarded_xp FROM xp_daily_caps
      WHERE user_id = $1 AND award_date = (now() AT TIME ZONE 'UTC')::date
      FOR UPDATE`,
    [userId],
  );

  const spent = budget.rows[0]?.awarded_xp ?? 0;
  const value = (options.amount ?? XP_REWARDS[options.reason]) * await xpMultiplier(client, userId);
  if (!value) throw new Error(`Unknown XP reason: ${options.reason}`);

  // The ceiling is real: an award that would push the day past the cap is
  // refused outright rather than allowed to overshoot. Checking `spent >= cap`
  // instead would let the final award cross it, which is exactly how a
  // multiplier would smuggle extra judging XP past the anti-farm budget.
  if (spent + value > DAILY_CAP) {
    // The award is not recorded, so the unique award key stays free and this
    // action can be judged again tomorrow.
    return { awarded: false, amount: 0, capped: true };
  }

  const outcome = await awardXp(client, options);
  if (!outcome.awarded) return { ...outcome, capped: false };

  await client.query(
    `UPDATE xp_daily_caps
        SET awarded_xp = awarded_xp + $2
      WHERE user_id = $1 AND award_date = (now() AT TIME ZONE 'UTC')::date`,
    [userId, outcome.amount],
  );

  return { ...outcome, capped: false };
}

/**
 * Records the day's streak activity and returns the new streak. A missed day
 * resets the counter; the longest streak is kept forever.
 */
export async function touchStreak(client, userId, activityDate) {
  const { rows } = await client.query(
    `INSERT INTO user_progression (user_id, current_streak, longest_streak, last_action_date, updated_at)
     VALUES ($1, 1, 1, $2, now())
     ON CONFLICT (user_id) DO UPDATE SET
       current_streak = CASE
         WHEN user_progression.last_action_date = $2 THEN user_progression.current_streak
         WHEN user_progression.last_action_date = $2 - 1 THEN user_progression.current_streak + 1
         ELSE 1
       END,
       longest_streak = GREATEST(
         user_progression.longest_streak,
         CASE
           WHEN user_progression.last_action_date = $2 THEN user_progression.current_streak
           WHEN user_progression.last_action_date = $2 - 1 THEN user_progression.current_streak + 1
           ELSE 1
         END
       ),
       last_action_date = $2,
       updated_at = now()
     RETURNING current_streak, longest_streak`,
    [userId, activityDate],
  );
  return rows[0];
}

/**
 * Awards and projects in one transaction. The projection is rebuilt from the
 * journal, so a lost update can never leave `total_xp` below the real sum.
 */
export async function awardAndProject(client, options) {
  const { userId } = options;
  const outcome = CAPPED_REASONS.has(options.reason)
    ? await awardXpCapped(client, options)
    : await awardXp(client, options);

  if (!outcome.awarded) {
    const existing = await readProgression(client, userId);
    return { ...outcome, progression: existing };
  }

  // The total is always rebuilt from the journal, never incremented.
  //
  // The advisory lock is what makes that safe under concurrency. A plain
  // row lock is not enough: in autocommit each statement is its own transaction,
  // so the lock would be released before a second award could benefit from it,
  // and a single INSERT ... ON CONFLICT DO UPDATE evaluates the SUM under the
  // snapshot taken when the statement began. An advisory transaction lock
  // serialises the recompute, so the last award to finish sees every journal
  // row the earlier ones wrote.
  await client.query(
    `INSERT INTO user_progression (user_id, total_xp, updated_at)
     VALUES ($1, 0, now())
     ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [userId]);
  await client.query(
    `UPDATE user_progression
        SET total_xp = (SELECT COALESCE(SUM(amount), 0)::int FROM xp_awards WHERE user_id = $1),
            updated_at = now()
      WHERE user_id = $1`,
    [userId],
  );

  await touchStreak(client, userId, options.activityDate ?? new Date().toISOString().slice(0, 10));

  return { ...outcome, progression: await readProgression(client, userId) };
}

export async function readProgression(client, userId) {
  const { rows } = await client.query(
    `SELECT total_xp, current_streak, longest_streak FROM user_progression WHERE user_id = $1`,
    [userId],
  );
  if (rows.length === 0) return { ...progressionSummary(0, 0, 0), userId };
  const row = rows[0];
  return { ...progressionSummary(row.total_xp, row.current_streak, row.longest_streak), userId };
}

/** Friends ranking: XP within the viewer's own friend graph. */
export async function friendLeaderboard(client, viewerUserId, { limit = 50, offset = 0 } = {}) {
  const { rows } = await client.query(
    `SELECT f.friend_id AS user_id,
            u.display_name,
            coalesce(p.total_xp, 0)::int AS total_xp,
            coalesce(p.current_streak, 0)::int AS current_streak
       FROM friendships f
       JOIN users u ON u.id = f.friend_id
       LEFT JOIN user_progression p ON p.user_id = f.friend_id
      WHERE f.user_id = $1
      ORDER BY total_xp DESC, u.display_name ASC, f.friend_id ASC
      LIMIT $2 OFFSET $3`,
    [viewerUserId, limit, offset],
  );
  return rows.map((row, index) => ({
    position: offset + index + 1,
    userId: row.user_id,
    displayName: row.display_name,
    ...levelForXp(row.total_xp),
    totalXp: row.total_xp,
    currentStreak: row.current_streak,
  }));
}

/** Global ranking: total XP, ties broken deterministically. */
export async function globalLeaderboard(client, { limit = 50, offset = 0 } = {}) {
  const { rows } = await client.query(
    `SELECT p.user_id,
            u.display_name,
            p.total_xp,
            p.current_streak
       FROM user_progression p
       JOIN users u ON u.id = p.user_id
      WHERE p.total_xp > 0
      ORDER BY p.total_xp DESC,
               (SELECT min(created_at) FROM xp_awards a WHERE a.user_id = p.user_id) ASC,
               p.user_id ASC
      LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return rows.map((row, index) => ({
    position: offset + index + 1,
    userId: row.user_id,
    displayName: row.display_name,
    ...levelForXp(row.total_xp),
    totalXp: row.total_xp,
    currentStreak: row.current_streak,
  }));
}

/** Weekly ranking: XP earned in a rolling 7-day window. */
export async function weeklyLeaderboard(client, { limit = 50, offset = 0 } = {}) {
  const { rows } = await client.query(
    `SELECT a.user_id,
            u.display_name,
            SUM(a.amount)::int AS total_xp,
            MIN(a.created_at) AS first_at
       FROM xp_awards a
       JOIN users u ON u.id = a.user_id
      WHERE a.created_at >= now() - interval '7 days'
      GROUP BY a.user_id, u.display_name
      ORDER BY total_xp DESC, first_at ASC, a.user_id ASC
      LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return rows.map((row, index) => ({
    position: offset + index + 1,
    userId: row.user_id,
    displayName: row.display_name,
    ...levelForXp(row.total_xp),
    totalXp: row.total_xp,
  }));
}
