DROP TRIGGER IF EXISTS users_capture_legacy_stars_balance ON users;
DROP FUNCTION IF EXISTS import_new_legacy_stars_balance();

ALTER TABLE users ALTER COLUMN stars_balance DROP DEFAULT;

CREATE OR REPLACE PROCEDURE import_legacy_stars_balances()
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO stars_ledger_accounts (account_key, account_type, user_id)
  SELECT 'user-available:' || snapshot.user_id::text, 'user_available', snapshot.user_id
  FROM stars_legacy_balance_snapshot snapshot
  ON CONFLICT (account_key) DO NOTHING;

  INSERT INTO stars_wallets (user_id)
  SELECT snapshot.user_id FROM stars_legacy_balance_snapshot snapshot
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
