-- Cosmetics: a catalogue and an inventory.
--
-- A purchase spends Stars, so it is the first movement in CHALLEX that takes
-- money *out* of the stakeable economy. The rules that make that safe live in
-- 02-DOCS/wiki/ftd/cosmetics-economy-rules.md; the ones this file has to
-- enforce are:
--
--   * the catalogue is versioned by rows, never mutated, so a past purchase
--     can always be explained by the price it was bought at;
--   * a permanent item is unique per account (enforced by the primary key);
--   * a boost may be bought again, so it needs a grant identity of its own;
--   * `expires_at` is bookkeeping for a running effect, never a deletion.

CREATE TABLE shop_items (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL CHECK (type IN ('frame', 'banner', 'emote', 'boost')),
  name        TEXT NOT NULL,
  price       INTEGER NOT NULL CHECK (price > 0),
  rarity      TEXT NOT NULL CHECK (rarity IN ('common', 'rare', 'epic', 'legendary', 'mythic')),
  -- Frames name a rank frame, boosts name their effect. Null for the rest.
  effect_key  TEXT,
  available   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per grant. A permanent item is unique because the primary key is the
-- pair; a boost passes a grant id so buying another one is a new row.
CREATE TABLE user_inventory (
  user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL REFERENCES shop_items (id),
  grant_id    TEXT NOT NULL DEFAULT 'permanent',
  source_event_key TEXT NOT NULL UNIQUE,
  acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- NULL means it never expires. A boost sets it; it is never used to delete.
  expires_at  TIMESTAMPTZ,
  PRIMARY KEY (user_id, item_id, grant_id)
);

CREATE INDEX user_inventory_active_idx ON user_inventory (user_id, expires_at);
CREATE INDEX user_inventory_expires_idx ON user_inventory (expires_at)
  WHERE expires_at IS NOT NULL;

-- The shop's money is a real ledger account, so the revenue is visible in the
-- journal rather than inferred from the inventory. Widening the ledger's own
-- checks is what makes that a first-class account instead of a side table.
ALTER TABLE stars_ledger_accounts DROP CONSTRAINT stars_ledger_accounts_account_type_check;
ALTER TABLE stars_ledger_accounts DROP CONSTRAINT stars_ledger_accounts_check;

ALTER TABLE stars_ledger_accounts
  ADD CONSTRAINT stars_ledger_accounts_account_type_check
  CHECK (account_type IN ('platform_issuance', 'user_available', 'challenge_escrow', 'shop_revenue'));

ALTER TABLE stars_ledger_accounts
  ADD CONSTRAINT stars_ledger_accounts_check
  CHECK (
    (account_type = 'platform_issuance' AND user_id IS NULL AND challenge_id IS NULL)
    OR (account_type = 'user_available' AND user_id IS NOT NULL AND challenge_id IS NULL)
    OR (account_type = 'challenge_escrow' AND user_id IS NULL AND challenge_id IS NOT NULL)
    OR (account_type = 'shop_revenue' AND user_id IS NULL AND challenge_id IS NULL)
  );

INSERT INTO stars_ledger_accounts (account_key, account_type)
VALUES ('shop:revenue', 'shop_revenue')
ON CONFLICT (account_key) DO NOTHING;

ALTER TABLE stars_ledger_transactions DROP CONSTRAINT stars_ledger_transactions_event_type_check;
ALTER TABLE stars_ledger_transactions
  ADD CONSTRAINT stars_ledger_transactions_event_type_check
  CHECK (event_type IN (
    'legacy_opening_import', 'signup_grant', 'stake_reservation', 'stake_release',
    'duel_payout', 'weekly_reward', 'shop_purchase'
  ));
