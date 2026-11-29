/**
 * Fixture cleanup for tests that go through the real HTTP API.
 *
 * Registering a user and publishing challenges leaves rows in every table the
 * product writes. Integration tests that do not clean up make the leaderboard
 * assertions order-dependent, so this deletes a test user's whole footprint.
 *
 * Order matters, and it is the same order that bit us in development:
 *
 * 1. Evidence children first, because weekly results reference the evidence.
 * 2. Each challenge is stepped back to a state holding no settlement reference,
 *    because `challenges.settlement_event_key` RESTRICTs the ledger row while
 *    the escrow account RESTRICTs the challenge. Deleting either first fails.
 * 3. Postings are reachable from the doomed accounts as well as from the doomed
 *    transactions, so both sides are collected before anything is deleted.
 *
 * The Stars immutability and projection triggers are lifted for the duration of
 * this one transaction and restored before it commits.
 */

const TRIGGERS = [
  ['stars_ledger_transactions', 'stars_ledger_transactions_immutable'],
  ['stars_ledger_postings', 'stars_ledger_postings_immutable'],
  ['stars_ledger_accounts', 'stars_ledger_accounts_immutable'],
  ['stars_wallets', 'stars_wallets_projection_guard'],
];

/**
 * A cross-file advisory lock. `ALTER TABLE … DISABLE TRIGGER` takes an
 * ACCESS EXCLUSIVE lock, and the runner executes test files in parallel, so two
 * cleanups racing each other deadlock — and the lock also blocks the API
 * process running in the same test. Serialising cleanups removes both.
 */
const CLEANUP_LOCK_ID = 8412_0019;

export async function deleteTestUsers(database, userIds) {
  if (userIds.length === 0) return;

  const client = await database.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [CLEANUP_LOCK_ID]);
    await client.query('BEGIN');
    // A background dispatch may still hold a row lock on a fixture. Waiting
    // forever would hang the suite, so a blocked cleanup fails fast and loudly
    // instead of timing out the whole file.
    await client.query("SET LOCAL lock_timeout = '30s'");
    for (const [table, trigger] of TRIGGERS) {
      await client.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    }

    await client.query('CREATE TEMP TABLE doomed (id uuid) ON COMMIT DROP');
    await client.query('INSERT INTO doomed SELECT unnest($1::uuid[])', [userIds]);

    await client.query(`
      CREATE TEMP TABLE doomed_challenges (id uuid) ON COMMIT DROP;
      INSERT INTO doomed_challenges
        SELECT id FROM challenges WHERE created_by IN (SELECT id FROM doomed);
    `);

    await client.query(`
      CREATE TEMP TABLE doomed_evidence (id uuid) ON COMMIT DROP;
      INSERT INTO doomed_evidence
        SELECT id FROM challenge_evidence WHERE challenge_id IN (SELECT id FROM doomed_challenges);
    `);

    await client.query(`
      CREATE TEMP TABLE doomed_accounts (id uuid) ON COMMIT DROP;
      INSERT INTO doomed_accounts
        SELECT id FROM stars_ledger_accounts
         WHERE user_id IN (SELECT id FROM doomed)
            OR challenge_id IN (SELECT id FROM doomed_challenges);
    `);

    await client.query(`
      CREATE TEMP TABLE doomed_transactions (id uuid) ON COMMIT DROP;
      INSERT INTO doomed_transactions
        SELECT id FROM stars_ledger_transactions
         WHERE subject_user_id IN (SELECT id FROM doomed)
            OR challenge_id IN (SELECT id FROM doomed_challenges);
    `);

    await client.query('DELETE FROM weekly_challenge_results WHERE evidence_id IN (SELECT id FROM doomed_evidence)');
    await client.query('DELETE FROM challenge_evidence_votes WHERE evidence_id IN (SELECT id FROM doomed_evidence)');
    await client.query('DELETE FROM challenge_evidence WHERE id IN (SELECT id FROM doomed_evidence)');

    await client.query(`
      UPDATE challenges
         SET status = CASE WHEN accepted_by IS NOT NULL THEN 'matched' ELSE 'cancelled' END,
             winner_user_id = NULL, settled_at = NULL, settlement_event_key = NULL
       WHERE id IN (SELECT id FROM doomed_challenges)
    `);

    await client.query(`
      DELETE FROM stars_ledger_postings
       WHERE account_id IN (SELECT id FROM doomed_accounts)
          OR transaction_id IN (SELECT id FROM doomed_transactions)
    `);
    await client.query('DELETE FROM stars_ledger_transactions WHERE id IN (SELECT id FROM doomed_transactions)');
    await client.query('DELETE FROM stars_ledger_accounts WHERE id IN (SELECT id FROM doomed_accounts)');
    await client.query('DELETE FROM challenges WHERE id IN (SELECT id FROM doomed_challenges)');
    // Groups the doomed users created go with them (members cascade). A group
    // challenge by a surviving user would block this, which no test creates.
    await client.query('DELETE FROM groups WHERE created_by IN (SELECT id FROM doomed)');

    await client.query('DELETE FROM xp_awards WHERE user_id IN (SELECT id FROM doomed)');
    await client.query('DELETE FROM xp_daily_caps WHERE user_id IN (SELECT id FROM doomed)');
    await client.query('DELETE FROM user_progression WHERE user_id IN (SELECT id FROM doomed)');
    await client.query('DELETE FROM stars_wallets WHERE user_id IN (SELECT id FROM doomed)');
    await client.query('DELETE FROM user_sessions WHERE user_id IN (SELECT id FROM doomed)');
    await client.query('DELETE FROM users WHERE id IN (SELECT id FROM doomed)');

    for (const [table, trigger] of TRIGGERS) {
      await client.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [CLEANUP_LOCK_ID]).catch(() => {});
    client.release();
  }
}
