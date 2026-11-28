CREATE TABLE IF NOT EXISTS stars_ledger_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_key text NOT NULL UNIQUE,
  account_type text NOT NULL CHECK (account_type IN ('platform_issuance', 'user_available', 'challenge_escrow')),
  user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  challenge_id uuid REFERENCES challenges(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (account_type = 'platform_issuance' AND user_id IS NULL AND challenge_id IS NULL)
    OR (account_type = 'user_available' AND user_id IS NOT NULL AND challenge_id IS NULL)
    OR (account_type = 'challenge_escrow' AND user_id IS NULL AND challenge_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS stars_ledger_user_available_account_uq
  ON stars_ledger_accounts (user_id) WHERE account_type = 'user_available';
CREATE UNIQUE INDEX IF NOT EXISTS stars_ledger_challenge_escrow_account_uq
  ON stars_ledger_accounts (challenge_id) WHERE account_type = 'challenge_escrow';

CREATE TABLE IF NOT EXISTS stars_wallets (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  available_stars bigint NOT NULL DEFAULT 0,
  reserved_stars bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stars_ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE CHECK (length(trim(event_key)) BETWEEN 1 AND 200),
  event_type text NOT NULL CHECK (event_type IN (
    'legacy_opening_import', 'signup_grant', 'stake_reservation', 'stake_release',
    'duel_payout', 'weekly_reward'
  )),
  subject_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  challenge_id uuid REFERENCES challenges(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS stars_ledger_transactions_subject_idx
  ON stars_ledger_transactions (subject_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS stars_ledger_transactions_challenge_idx
  ON stars_ledger_transactions (challenge_id, created_at DESC);

CREATE TABLE IF NOT EXISTS stars_ledger_postings (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transaction_id uuid NOT NULL REFERENCES stars_ledger_transactions(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES stars_ledger_accounts(id) ON DELETE RESTRICT,
  wallet_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  direction text NOT NULL CHECK (direction IN ('debit', 'credit')),
  amount bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS stars_ledger_postings_transaction_idx
  ON stars_ledger_postings (transaction_id);
CREATE INDEX IF NOT EXISTS stars_ledger_postings_account_idx
  ON stars_ledger_postings (account_id, id);
CREATE INDEX IF NOT EXISTS stars_ledger_postings_wallet_user_idx
  ON stars_ledger_postings (wallet_user_id, id) WHERE wallet_user_id IS NOT NULL;

INSERT INTO stars_ledger_accounts (account_key, account_type)
VALUES ('platform:issuance', 'platform_issuance')
ON CONFLICT (account_key) DO NOTHING;

CREATE OR REPLACE FUNCTION reject_stars_ledger_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Stars ledger records are immutable' USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS stars_ledger_transactions_immutable ON stars_ledger_transactions;
CREATE TRIGGER stars_ledger_transactions_immutable
  BEFORE UPDATE OR DELETE ON stars_ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION reject_stars_ledger_mutation();
DROP TRIGGER IF EXISTS stars_ledger_transactions_no_truncate ON stars_ledger_transactions;
CREATE TRIGGER stars_ledger_transactions_no_truncate
  BEFORE TRUNCATE ON stars_ledger_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_stars_ledger_mutation();

DROP TRIGGER IF EXISTS stars_ledger_postings_immutable ON stars_ledger_postings;
CREATE TRIGGER stars_ledger_postings_immutable
  BEFORE UPDATE OR DELETE ON stars_ledger_postings
  FOR EACH ROW EXECUTE FUNCTION reject_stars_ledger_mutation();
DROP TRIGGER IF EXISTS stars_ledger_postings_no_truncate ON stars_ledger_postings;
CREATE TRIGGER stars_ledger_postings_no_truncate
  BEFORE TRUNCATE ON stars_ledger_postings
  FOR EACH STATEMENT EXECUTE FUNCTION reject_stars_ledger_mutation();

DROP TRIGGER IF EXISTS stars_ledger_accounts_immutable ON stars_ledger_accounts;
CREATE TRIGGER stars_ledger_accounts_immutable
  BEFORE UPDATE OR DELETE ON stars_ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION reject_stars_ledger_mutation();
DROP TRIGGER IF EXISTS stars_ledger_accounts_no_truncate ON stars_ledger_accounts;
CREATE TRIGGER stars_ledger_accounts_no_truncate
  BEFORE TRUNCATE ON stars_ledger_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION reject_stars_ledger_mutation();

CREATE OR REPLACE FUNCTION validate_stars_posting_account()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  account_kind text;
  account_user uuid;
  transaction_created_at timestamptz;
BEGIN
  SELECT account_type, user_id INTO account_kind, account_user
  FROM stars_ledger_accounts WHERE id = NEW.account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stars ledger account does not exist' USING ERRCODE = '23503';
  END IF;

  IF account_kind = 'user_available' AND NEW.wallet_user_id IS DISTINCT FROM account_user THEN
    RAISE EXCEPTION 'Available posting wallet owner must match its account' USING ERRCODE = '23514';
  ELSIF account_kind = 'challenge_escrow' AND NEW.wallet_user_id IS NULL THEN
    RAISE EXCEPTION 'Escrow posting must identify its wallet owner' USING ERRCODE = '23514';
  ELSIF account_kind = 'platform_issuance' AND NEW.wallet_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'Platform posting cannot identify a user wallet' USING ERRCODE = '23514';
  END IF;

  SELECT created_at INTO transaction_created_at
  FROM stars_ledger_transactions WHERE id = NEW.transaction_id;
  IF transaction_created_at IS DISTINCT FROM transaction_timestamp() THEN
    RAISE EXCEPTION 'Postings must be created with their ledger transaction' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stars_ledger_postings_validate_account ON stars_ledger_postings;
CREATE TRIGGER stars_ledger_postings_validate_account
  BEFORE INSERT ON stars_ledger_postings
  FOR EACH ROW EXECUTE FUNCTION validate_stars_posting_account();

CREATE OR REPLACE FUNCTION apply_stars_posting_to_wallet()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  account_kind text;
  signed_amount bigint;
BEGIN
  SELECT account_type INTO account_kind
  FROM stars_ledger_accounts WHERE id = NEW.account_id;
  signed_amount := CASE WHEN NEW.direction = 'credit' THEN NEW.amount ELSE -NEW.amount END;

  IF account_kind = 'user_available' THEN
    UPDATE stars_wallets
      SET available_stars = available_stars + signed_amount, updated_at = now()
      WHERE user_id = NEW.wallet_user_id;
  ELSIF account_kind = 'challenge_escrow' THEN
    UPDATE stars_wallets
      SET reserved_stars = reserved_stars + signed_amount, updated_at = now()
      WHERE user_id = NEW.wallet_user_id;
  END IF;

  IF account_kind IN ('user_available', 'challenge_escrow') AND NOT FOUND THEN
    RAISE EXCEPTION 'Stars wallet must exist before posting' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stars_ledger_postings_update_wallet ON stars_ledger_postings;
CREATE TRIGGER stars_ledger_postings_update_wallet
  AFTER INSERT ON stars_ledger_postings
  FOR EACH ROW EXECUTE FUNCTION apply_stars_posting_to_wallet();

CREATE OR REPLACE FUNCTION assert_stars_transaction_balanced(transaction_id uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  posting_count bigint;
  debits numeric;
  credits numeric;
BEGIN
  SELECT count(*),
         coalesce(sum(amount) FILTER (WHERE direction = 'debit'), 0),
         coalesce(sum(amount) FILTER (WHERE direction = 'credit'), 0)
  INTO posting_count, debits, credits
  FROM stars_ledger_postings WHERE stars_ledger_postings.transaction_id = assert_stars_transaction_balanced.transaction_id;

  IF posting_count < 2 OR debits <> credits THEN
    RAISE EXCEPTION 'Stars ledger transaction % is unbalanced or has fewer than two postings', transaction_id
      USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION check_stars_transaction_balanced()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_TABLE_NAME = 'stars_ledger_transactions' THEN
    PERFORM assert_stars_transaction_balanced(NEW.id);
  ELSE
    PERFORM assert_stars_transaction_balanced(NEW.transaction_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS stars_ledger_transactions_balanced ON stars_ledger_transactions;
CREATE CONSTRAINT TRIGGER stars_ledger_transactions_balanced
  AFTER INSERT ON stars_ledger_transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_stars_transaction_balanced();
DROP TRIGGER IF EXISTS stars_ledger_postings_balanced ON stars_ledger_postings;
CREATE CONSTRAINT TRIGGER stars_ledger_postings_balanced
  AFTER INSERT ON stars_ledger_postings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_stars_transaction_balanced();

CREATE OR REPLACE FUNCTION assert_stars_wallet_nonnegative()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  wallet_available bigint;
  wallet_reserved bigint;
BEGIN
  IF NEW.wallet_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT available_stars, reserved_stars INTO wallet_available, wallet_reserved
  FROM stars_wallets WHERE user_id = NEW.wallet_user_id;
  IF wallet_available < 0 OR wallet_reserved < 0 THEN
    RAISE EXCEPTION 'Stars wallet cannot have a negative Stars balance for user %', NEW.wallet_user_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS stars_ledger_postings_wallet_nonnegative ON stars_ledger_postings;
CREATE CONSTRAINT TRIGGER stars_ledger_postings_wallet_nonnegative
  AFTER INSERT ON stars_ledger_postings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_stars_wallet_nonnegative();
