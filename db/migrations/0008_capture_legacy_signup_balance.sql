CREATE OR REPLACE FUNCTION import_new_legacy_stars_balance()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  transaction_id uuid;
  platform_account_id uuid;
  available_account_id uuid;
BEGIN
  INSERT INTO stars_legacy_balance_snapshot (user_id, stars_balance)
  VALUES (NEW.id, NEW.stars_balance)
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO stars_ledger_accounts (account_key, account_type, user_id)
  VALUES ('user-available:' || NEW.id::text, 'user_available', NEW.id)
  ON CONFLICT (account_key) DO NOTHING;

  INSERT INTO stars_wallets (user_id) VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  IF NEW.stars_balance > 0 THEN
    INSERT INTO stars_ledger_transactions (event_key, event_type, subject_user_id)
    VALUES ('legacy-opening:' || NEW.id::text, 'legacy_opening_import', NEW.id)
    ON CONFLICT (event_key) DO NOTHING
    RETURNING id INTO transaction_id;

    IF transaction_id IS NOT NULL THEN
      SELECT id INTO platform_account_id
      FROM stars_ledger_accounts WHERE account_key = 'platform:issuance';
      SELECT id INTO available_account_id
      FROM stars_ledger_accounts WHERE account_key = 'user-available:' || NEW.id::text;

      INSERT INTO stars_ledger_postings (transaction_id, account_id, direction, amount)
      VALUES (transaction_id, platform_account_id, 'debit', NEW.stars_balance);
      INSERT INTO stars_ledger_postings (transaction_id, account_id, wallet_user_id, direction, amount)
      VALUES (transaction_id, available_account_id, NEW.id, 'credit', NEW.stars_balance);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_capture_legacy_stars_balance ON users;
CREATE TRIGGER users_capture_legacy_stars_balance
  AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION import_new_legacy_stars_balance();
