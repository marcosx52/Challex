import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Client } from 'pg';
import { ensureUserStarsAccount, postStarsTransaction } from '../server/stars-ledger.mjs';
import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

const db = new Client({ connectionString: getTestDatabaseUrl() });
const platformAccountKey = 'platform:issuance';

before(async () => db.connect());
after(async () => db.end());

async function createUserWithWallet(starsBalance = 0) {
  const id = randomUUID();
  await db.query(`
    INSERT INTO users (id, email, display_name, password_hash, password_salt, stars_balance)
    VALUES ($1, $2, 'Ledger Test', 'not-a-login-hash', 'test-salt', $3)
  `, [id, `${id}@ledger.test`, starsBalance]);
  const account = await ensureUserStarsAccount(db, id);
  return { id, account };
}

async function beginIsolated() {
  await db.query('BEGIN');
}

async function rollbackIsolated() {
  await db.query('ROLLBACK');
}

test('a balanced journal event updates the available projection exactly once', async () => {
  await beginIsolated();
  const user = await createUserWithWallet();
  const input = {
    eventKey: `test-grant:${user.id}`,
    eventType: 'signup_grant',
    subjectUserId: user.id,
    postings: [
      { accountKey: platformAccountKey, direction: 'debit', amount: 500 },
      { accountKey: user.account.accountKey, walletUserId: user.id, direction: 'credit', amount: 500 },
    ],
  };

  const first = await postStarsTransaction(db, input);
  const retry = await postStarsTransaction(db, input);
  await assert.rejects(
    postStarsTransaction(db, { ...input, postings: input.postings.map((posting) => ({ ...posting, amount: posting.amount + 1 })) }),
    /retried with different postings/i,
  );
  const wallet = await db.query('SELECT available_stars, reserved_stars FROM stars_wallets WHERE user_id = $1', [user.id]);
  const postingCount = await db.query(`
    SELECT count(*)::int AS count
    FROM stars_ledger_postings p
    JOIN stars_ledger_transactions t ON t.id = p.transaction_id
    WHERE t.event_key = $1
  `, [input.eventKey]);
  await db.query('SET CONSTRAINTS ALL IMMEDIATE');

  assert.equal(first.created, true);
  assert.equal(retry.created, false);
  assert.deepEqual(wallet.rows[0], { available_stars: '500', reserved_stars: '0' });
  assert.equal(postingCount.rows[0].count, 2);
  await rollbackIsolated();
});

test('the database rejects an unbalanced transaction at commit', async () => {
  await beginIsolated();
  const tx = await db.query(`
    INSERT INTO stars_ledger_transactions (event_key, event_type)
    VALUES ($1, 'signup_grant') RETURNING id
  `, [`test-unbalanced:${randomUUID()}`]);
  const platform = await db.query('SELECT id FROM stars_ledger_accounts WHERE account_key = $1', [platformAccountKey]);
  await db.query(`
    INSERT INTO stars_ledger_postings (transaction_id, account_id, direction, amount)
    VALUES ($1, $2, 'debit', 10)
  `, [tx.rows[0].id, platform.rows[0].id]);

  await assert.rejects(db.query('SET CONSTRAINTS ALL IMMEDIATE'), /unbalanced|at least two/i);
  await rollbackIsolated();
});

test('wallets cannot finish a transaction with a negative available balance', async () => {
  await beginIsolated();
  const user = await createUserWithWallet();
  const eventKey = `test-negative:${user.id}`;
  const tx = await db.query(`
    INSERT INTO stars_ledger_transactions (event_key, event_type, subject_user_id)
    VALUES ($1, 'stake_reservation', $2) RETURNING id
  `, [eventKey, user.id]);
  const platform = await db.query('SELECT id FROM stars_ledger_accounts WHERE account_key = $1', [platformAccountKey]);
  await db.query(`
    INSERT INTO stars_ledger_postings (transaction_id, account_id, wallet_user_id, direction, amount)
    VALUES ($1, $2, $3, 'debit', 10), ($1, $4, NULL, 'credit', 10)
  `, [tx.rows[0].id, user.account.id, user.id, platform.rows[0].id]);

  await assert.rejects(db.query('SET CONSTRAINTS ALL IMMEDIATE'), /wallet cannot have a negative Stars balance/i);
  await rollbackIsolated();
});

test('journal transactions and postings cannot be edited or deleted', async () => {
  await beginIsolated();
  const user = await createUserWithWallet();
  const { id } = await postStarsTransaction(db, {
    eventKey: `test-immutable:${user.id}`,
    eventType: 'signup_grant',
    subjectUserId: user.id,
    postings: [
      { accountKey: platformAccountKey, direction: 'debit', amount: 25 },
      { accountKey: user.account.accountKey, walletUserId: user.id, direction: 'credit', amount: 25 },
    ],
  });
  await db.query('SET CONSTRAINTS ALL IMMEDIATE');
  const posting = await db.query(
    'SELECT id FROM stars_ledger_postings WHERE transaction_id = $1 ORDER BY id LIMIT 1',
    [id],
  );

  await db.query('SAVEPOINT transaction_edit');
  await assert.rejects(
    db.query('UPDATE stars_ledger_transactions SET event_type = $2 WHERE id = $1', [id, 'weekly_reward']),
    /immutable/i,
  );
  await db.query('ROLLBACK TO SAVEPOINT transaction_edit');
  await db.query('SAVEPOINT posting_edit');
  await assert.rejects(
    db.query('DELETE FROM stars_ledger_postings WHERE id = $1', [posting.rows[0].id]),
    /immutable/i,
  );
  await db.query('ROLLBACK TO SAVEPOINT posting_edit');
  await db.query('SAVEPOINT projection_edit');
  await assert.rejects(
    db.query('UPDATE stars_wallets SET available_stars = 1 WHERE user_id = $1', [user.id]),
    /only change through ledger postings/i,
  );
  await db.query('ROLLBACK TO SAVEPOINT projection_edit');
  await db.query('ROLLBACK');
});

test('legacy import preserves each captured balance and is safe to rerun', async () => {
  const fixtureId = randomUUID();
  const zeroFixtureId = randomUUID();
  await db.query('BEGIN');
  await db.query(`
    INSERT INTO users (id, email, display_name, password_hash, password_salt, stars_balance)
    VALUES ($1, $2, 'Backfill Fixture', 'fixture', 'fixture', 123)
  `, [fixtureId, `${fixtureId}@ledger.test`]);
  await db.query(`
    INSERT INTO users (id, email, display_name, password_hash, password_salt, stars_balance)
    VALUES ($1, $2, 'Zero Fixture', 'fixture', 'fixture', 0)
  `, [zeroFixtureId, `${zeroFixtureId}@ledger.test`]);
  await db.query(`
    INSERT INTO stars_legacy_balance_snapshot (user_id, stars_balance)
    VALUES ($1, 123), ($2, 0)
  `, [fixtureId, zeroFixtureId]);
  await db.query('CALL import_legacy_stars_balances()');
  await db.query('CALL import_legacy_stars_balances()');

  const result = await db.query(`
    SELECT s.stars_balance AS snapshot,
           u.stars_balance AS legacy,
           w.available_stars AS available,
           w.reserved_stars AS reserved,
           count(DISTINCT t.id)::int AS opening_events
    FROM stars_legacy_balance_snapshot s
    JOIN users u ON u.id = s.user_id
    JOIN stars_wallets w ON w.user_id = s.user_id
    LEFT JOIN stars_ledger_transactions t
      ON t.subject_user_id = s.user_id AND t.event_type = 'legacy_opening_import'
    WHERE s.user_id = $1
    GROUP BY s.user_id, s.stars_balance, u.stars_balance, w.available_stars, w.reserved_stars
  `, [fixtureId]);

  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.rows[0], {
    snapshot: 123,
    legacy: 123,
    available: '123',
    reserved: '0',
    opening_events: 1,
  });

  const zero = await db.query(`
    SELECT s.stars_balance AS snapshot,
           w.available_stars AS available,
           w.reserved_stars AS reserved,
           count(DISTINCT t.id)::int AS opening_events
    FROM stars_legacy_balance_snapshot s
    JOIN stars_wallets w ON w.user_id = s.user_id
    LEFT JOIN stars_ledger_transactions t
      ON t.subject_user_id = s.user_id AND t.event_type = 'legacy_opening_import'
    WHERE s.user_id = $1
    GROUP BY s.user_id, s.stars_balance, w.available_stars, w.reserved_stars
  `, [zeroFixtureId]);
  assert.deepEqual(zero.rows[0], {
    snapshot: 0,
    available: '0',
    reserved: '0',
    opening_events: 0,
  });

  const reconciliation = await db.query(`
    SELECT count(*) FILTER (WHERE u.id IS NULL) AS missing_users,
           count(*) FILTER (WHERE w.user_id IS NULL) AS missing_wallets,
           count(*) FILTER (WHERE s.stars_balance IS DISTINCT FROM u.stars_balance
                              OR s.stars_balance::bigint IS DISTINCT FROM w.available_stars
                              OR w.reserved_stars <> 0) AS mismatches
    FROM stars_legacy_balance_snapshot s
    LEFT JOIN users u ON u.id = s.user_id
    LEFT JOIN stars_wallets w ON w.user_id = s.user_id
  `);
  assert.deepEqual(reconciliation.rows[0], {
    missing_users: '0',
    missing_wallets: '0',
    mismatches: '0',
  });
  await db.query('SAVEPOINT edit_snapshot');
  await assert.rejects(
    db.query('UPDATE stars_legacy_balance_snapshot SET stars_balance = 0 WHERE user_id = $1', [fixtureId]),
    /snapshots are immutable/i,
  );
  await db.query('ROLLBACK TO SAVEPOINT edit_snapshot');
  await db.query('SET CONSTRAINTS ALL IMMEDIATE');
  await db.query('ROLLBACK');
});
