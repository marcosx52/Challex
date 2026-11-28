import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Client } from 'pg';
import {
  XP_REWARDS,
  awardAndProject,
  globalLeaderboard,
  levelForXp,
  progressionSummary,
  readProgression,
  weeklyLeaderboard,
  xpForNextLevel,
} from '../server/progression.mjs';
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

const db = new Client({ connectionString: getTestDatabaseUrl() });

before(async () => db.connect());

const created = new Set();

async function createUser(displayName) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users (id, email, display_name, password_hash, password_salt, stars_balance)
     VALUES ($1, $2, $3, 'not-a-login-hash', 'test-salt', 500)`,
    [id, `progression-${id.slice(0, 8)}@example.test`, displayName],
  );
  created.add(id);
  return { id };
}

// One hook: the rows are removed before the connection closes, otherwise the
// cleanup would run against a closed client.
after(async () => {
  try {
    if (created.size > 0) {
      await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[...created]]);
    }
  } finally {
    await db.end();
  }
});

/** Runs `fn` inside a transaction that is always rolled back. */
async function rolled(fn) {
  await db.query('BEGIN');
  try {
    const result = await fn(db);
    await db.query('ROLLBACK');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

/** Commits, because leaderboards are read across the shared connection. */
async function committed(fn) {
  try {
    return await fn(db);
  } finally {
    // The after() hook removes the users and their progression rows.
  }
}

test('level curve is derived, monotonic and has no cap', () => {
  assert.equal(levelForXp(0).level, 1);
  assert.equal(levelForXp(0).xpIntoLevel, 0);

  for (let level = 1; level < 60; level += 1) {
    assert.ok(
      xpForNextLevel(level + 1) > xpForNextLevel(level),
      `level ${level + 1} must cost more XP than level ${level}`,
    );
  }

  const cost = xpForNextLevel(1);
  assert.deepEqual(levelForXp(cost - 1), { level: 1, xpIntoLevel: cost - 1, xpForNext: cost });
  assert.deepEqual(levelForXp(cost), { level: 2, xpIntoLevel: 0, xpForNext: xpForNextLevel(2) });

  assert.ok(levelForXp(1_000_000).level > 40, 'there is no level ceiling');
});

test('losing a duel is never worthless and winning beats it', () => {
  assert.equal(XP_REWARDS.duel_lost, 50);
  assert.equal(XP_REWARDS.duel_won, 75);
  assert.ok(XP_REWARDS.duel_lost >= 40, 'losing must stay worth real XP');
});

test('a retried award with the same key is granted exactly once', async () => {
  const user = await createUser('Retry Progression');
  const sourceId = randomUUID();

  await rolled(async (client) => {
    const first = await awardAndProject(client, { userId: user.id, reason: 'duel_won', sourceId });
    assert.equal(first.awarded, true);
    assert.equal(first.progression.totalXp, 75);

    const second = await awardAndProject(client, { userId: user.id, reason: 'duel_won', sourceId });
    assert.equal(second.awarded, false, 'a retry must not award again');

    assert.equal((await readProgression(client, user.id)).totalXp, 75);

    const { rows } = await client.query('SELECT count(*)::int AS n FROM xp_awards WHERE user_id = $1', [user.id]);
    assert.equal(rows[0].n, 1, 'exactly one journal row per award key');
  });
});

test('different sources of the same reason each count', async () => {
  const user = await createUser('Two Duels');
  await rolled(async (client) => {
    await awardAndProject(client, { userId: user.id, reason: 'duel_won', sourceId: randomUUID() });
    await awardAndProject(client, { userId: user.id, reason: 'duel_won', sourceId: randomUUID() });
    assert.equal((await readProgression(client, user.id)).totalXp, 150);
  });
});

test('the daily budget stops XP farming without touching the rest of the rules', async () => {
  const user = await createUser('Farm Guard');

  await rolled(async (client) => {
    for (let index = 0; index < 15; index += 1) {
      const outcome = await awardAndProject(client, { userId: user.id, reason: 'vote_cast', sourceId: randomUUID() });
      assert.equal(outcome.awarded, true, 'the budget covers the first 150 XP');
    }

    const overflow = await awardAndProject(client, { userId: user.id, reason: 'vote_cast', sourceId: randomUUID() });
    assert.equal(overflow.awarded, false);
    assert.equal(overflow.capped, true, 'the refusal says it was the budget');

    assert.equal((await readProgression(client, user.id)).totalXp, 150);

    // The budget table and the journal can never disagree.
    const { rows } = await client.query(
      `SELECT (SELECT COALESCE(SUM(amount), 0)::int FROM xp_awards WHERE user_id = $1) AS journal,
              (SELECT awarded_xp FROM xp_daily_caps WHERE user_id = $1) AS budget`,
      [user.id],
    );
    assert.equal(rows[0].journal, 150);
    assert.equal(rows[0].budget, 150);
  });
});

test('uncapped reasons are never blocked by the daily budget', async () => {
  const user = await createUser('Builder');
  await rolled(async (client) => {
    for (let index = 0; index < 20; index += 1) {
      const outcome = await awardAndProject(client, {
        userId: user.id,
        reason: 'challenge_published',
        sourceId: randomUUID(),
      });
      assert.equal(outcome.awarded, true);
    }
    assert.equal((await readProgression(client, user.id)).totalXp, 20 * XP_REWARDS.challenge_published);
  });
});

test('an award can never move a single Star', async () => {
  const user = await createUser('Purse Watch');

  await rolled(async (client) => {
    const before = await client.query('SELECT stars_balance FROM users WHERE id = $1', [user.id]);
    const ledgerBefore = await client.query('SELECT count(*)::int AS n FROM stars_ledger_transactions WHERE subject_user_id = $1', [user.id]);

    await awardAndProject(client, { userId: user.id, reason: 'duel_won', sourceId: randomUUID() });
    await awardAndProject(client, { userId: user.id, reason: 'weekly_completed', sourceId: randomUUID() });

    const after = await client.query('SELECT stars_balance FROM users WHERE id = $1', [user.id]);
    const ledgerAfter = await client.query('SELECT count(*)::int AS n FROM stars_ledger_transactions WHERE subject_user_id = $1', [user.id]);

    assert.equal(after.rows[0].stars_balance, before.rows[0].stars_balance, 'the Stars balance must not move');
    assert.equal(ledgerAfter.rows[0].n, ledgerBefore.rows[0].n, 'progression must not write to the Stars journal');
  });
});

test('total XP is recoverable from the journal alone', async () => {
  const user = await createUser('Rebuild Check');
  await rolled(async (client) => {
    for (const reason of ['challenge_published', 'challenge_accepted', 'duel_lost']) {
      await awardAndProject(client, { userId: user.id, reason, sourceId: randomUUID() });
    }

    const { rows } = await client.query(
      'SELECT COALESCE(SUM(amount), 0)::int AS total FROM xp_awards WHERE user_id = $1',
      [user.id],
    );
    assert.equal((await readProgression(client, user.id)).totalXp, 25 + 25 + 50);
    assert.equal(rows[0].total, 100);
  });
});

test('a streak advances daily, holds on repeat activity and resets after a miss', async () => {
  const user = await createUser('Streak Keeper');

  await rolled(async (client) => {
    const vote = (activityDate) =>
      awardAndProject(client, { userId: user.id, reason: 'vote_cast', sourceId: randomUUID(), activityDate });

    assert.equal((await vote('2026-03-01')).progression.currentStreak, 1);
    assert.equal((await vote('2026-03-01')).progression.currentStreak, 1, 'one day counts once');

    assert.equal((await vote('2026-03-02')).progression.currentStreak, 2);
    assert.equal((await vote('2026-03-03')).progression.currentStreak, 3);

    const afterGap = await vote('2026-03-06');
    assert.equal(afterGap.progression.currentStreak, 1, 'a missed day resets the streak');
    assert.equal(afterGap.progression.longestStreak, 3, 'the record is kept forever');
  });
});

test('leaderboards rank by real XP with contiguous positions', async () => {
  const top = await createUser('Top Of Board');
  const second = await createUser('Second Place');

  // The leaderboard is a read model: it must reflect committed data, so this
  // test commits and cleans up in the after() hook rather than rolling back.
  await committed(async (client) => {
    for (let index = 0; index < 3; index += 1) {
      await awardAndProject(client, { userId: top.id, reason: 'duel_won', sourceId: randomUUID() });
    }
    await awardAndProject(client, { userId: second.id, reason: 'duel_won', sourceId: randomUUID() });
  });

  const board = await committed((client) => globalLeaderboard(client, { limit: 100 }));
  const mine = board.filter((row) => row.userId === top.id || row.userId === second.id);
  assert.equal(mine[0].userId, top.id, 'the higher XP comes first');
  assert.equal(mine[0].totalXp, 225);
  assert.ok(mine[0].level >= 1, 'the board reports a derived level');
  // The board may legitimately contain other users' rows, so the assertion is
  // about this pair's relative order, not about an absolute position.
  assert.ok(mine[0].position < mine[1].position, 'more XP means a better position');

  const positions = board.map((row) => row.position);
  assert.deepEqual(positions, positions.map((_, index) => index + 1), 'positions are contiguous');

  const weekly = await committed((client) => weeklyLeaderboard(client, { limit: 100 }));
  assert.ok(
    weekly.some((row) => row.userId === top.id),
    'today awards belong to the current week',
  );
});

test('a user with no XP reports level 1 rather than failing', async () => {
  const user = await createUser('Brand New');
  await rolled(async (client) => {
    const summary = await readProgression(client, user.id);
    // The summary carries userId so the API can locate the row on a board; the
    // progression numbers themselves are the zero case.
    assert.deepEqual(
      { ...summary, userId: null },
      { ...progressionSummary(0, 0, 0), userId: null },
    );
    assert.equal(summary.userId, user.id);
    assert.equal(summary.level, 1);
  });
});

test('the projection is rebuilt from the journal, so it cannot drift', async () => {
  const user = await createUser('Drift Check');
  await rolled(async (client) => {
    await awardAndProject(client, { userId: user.id, reason: 'duel_won', sourceId: randomUUID() });

    // Simulate a corrupted projection; the next award repairs it from the journal.
    await client.query('UPDATE user_progression SET total_xp = 0 WHERE user_id = $1', [user.id]);
    assert.equal((await readProgression(client, user.id)).totalXp, 0, 'the corruption is visible');

    await awardAndProject(client, { userId: user.id, reason: 'duel_won', sourceId: randomUUID() });
    assert.equal((await readProgression(client, user.id)).totalXp, 150, 'rebuilt from the journal');
  });
});

test('concurrent awards to the same user serialise and keep the total exact', async () => {
  // The projection is rebuilt from the journal, so two awards running at once
  // could each see only their own row and leave the total short. The row lock is
  // what makes the total exact, and this is the test that holds it in place.
  const user = await createUser('Concurrent Awards');

  // Two separate connections, because a single one would serialise the queries
  // and prove nothing about the row lock. `db` is a Client, so the second one
  // is opened from the same URL rather than from the shared client.
  const second = new Client({ connectionString: getTestDatabaseUrl() });
  await second.connect();
  const clients = [db, second];
  try {
    const outcomes = await Promise.all(
      clients.map((client) => awardAndProject(client, {
        userId: user.id, reason: 'challenge_published', sourceId: randomUUID(),
      })),
    );
    assert.equal(outcomes.every((outcome) => outcome.awarded), true, 'each award is its own fact');
  } finally {
    await clients[1].end();
  }

  const { rows } = await db.query(
    'SELECT COALESCE(SUM(amount), 0)::int AS journal FROM xp_awards WHERE user_id = $1',
    [user.id],
  );
  const summary = await readProgression(db, user.id);
  assert.equal(rows[0].journal, 2 * XP_REWARDS.challenge_published);
  assert.equal(
    summary.totalXp,
    rows[0].journal,
    'the projection equals the journal exactly, with nothing lost',
  );
});

test('an unknown reason is a programming error, not a silent zero', async () => {
  const user = await createUser('Strict Reasons');
  await rolled(async (client) => {
    await assert.rejects(
      () => awardAndProject(client, { userId: user.id, reason: 'make_it_up', sourceId: randomUUID() }),
      /Unknown XP reason/,
    );
  });
});

test('an award without a source id is refused, because it could never be de-duplicated', async () => {
  const user = await createUser('No Source');
  await rolled(async (client) => {
    await assert.rejects(
      () => awardAndProject(client, { userId: user.id, reason: 'duel_won' }),
      /requires a sourceId/,
    );
  });
});
