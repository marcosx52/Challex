CREATE TABLE IF NOT EXISTS stars_legacy_balance_snapshot (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  stars_balance integer NOT NULL CHECK (stars_balance >= 0),
  captured_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE OR REPLACE FUNCTION reject_stars_snapshot_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Legacy Stars snapshots are immutable' USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS stars_legacy_snapshot_immutable ON stars_legacy_balance_snapshot;
CREATE TRIGGER stars_legacy_snapshot_immutable
  BEFORE UPDATE OR DELETE ON stars_legacy_balance_snapshot
  FOR EACH ROW EXECUTE FUNCTION reject_stars_snapshot_mutation();
DROP TRIGGER IF EXISTS stars_legacy_snapshot_no_truncate ON stars_legacy_balance_snapshot;
CREATE TRIGGER stars_legacy_snapshot_no_truncate
  BEFORE TRUNCATE ON stars_legacy_balance_snapshot
  FOR EACH STATEMENT EXECUTE FUNCTION reject_stars_snapshot_mutation();

CREATE OR REPLACE PROCEDURE import_legacy_stars_balances()
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO stars_legacy_balance_snapshot (user_id, stars_balance)
  SELECT id, stars_balance FROM users
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO stars_ledger_accounts (account_key, account_type, user_id)
  SELECT 'user-available:' || user_id::text, 'user_available', user_id
  FROM stars_legacy_balance_snapshot
  ON CONFLICT (account_key) DO NOTHING;

  INSERT INTO stars_wallets (user_id)
  SELECT user_id FROM stars_legacy_balance_snapshot
  ON CONFLICT (user_id) DO NOTHING;

  WITH new_transactions AS (
    INSERT INTO stars_ledger_transactions (event_key, event_type, subject_user_id)
    SELECT 'legacy-opening:' || snapshot.user_id::text,
           'legacy_opening_import', snapshot.user_id
    FROM stars_legacy_balance_snapshot snapshot
    WHERE snapshot.stars_balance > 0
    ON CONFLICT (event_key) DO NOTHING
    RETURNING id, subject_user_id
  ), postings AS (
    SELECT tx.id AS transaction_id, source.id AS account_id,
           NULL::uuid AS wallet_user_id, 'debit'::text AS direction,
           snapshot.stars_balance::bigint AS amount
    FROM new_transactions tx
    JOIN stars_legacy_balance_snapshot snapshot ON snapshot.user_id = tx.subject_user_id
    CROSS JOIN stars_ledger_accounts source
    WHERE source.account_key = 'platform:issuance'
    UNION ALL
    SELECT tx.id, user_account.id, tx.subject_user_id, 'credit', snapshot.stars_balance::bigint
    FROM new_transactions tx
    JOIN stars_legacy_balance_snapshot snapshot ON snapshot.user_id = tx.subject_user_id
    JOIN stars_ledger_accounts user_account
      ON user_account.account_key = 'user-available:' || tx.subject_user_id::text
  )
  INSERT INTO stars_ledger_postings (transaction_id, account_id, wallet_user_id, direction, amount)
  SELECT transaction_id, account_id, wallet_user_id, direction, amount FROM postings;
END;
$$;

CALL import_legacy_stars_balances();
