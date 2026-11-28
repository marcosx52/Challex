ALTER TABLE challenges
  DROP CONSTRAINT challenges_status_check,
  ADD CONSTRAINT challenges_status_check
    CHECK (status IN ('open', 'cancelled', 'expired', 'matched', 'settled', 'refunded')),
  DROP CONSTRAINT challenges_match_state_consistent;

ALTER TABLE challenges
  ADD COLUMN winner_user_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN settled_at timestamptz,
  ADD COLUMN settlement_event_key text UNIQUE REFERENCES stars_ledger_transactions(event_key) ON DELETE RESTRICT;

ALTER TABLE challenges
  ADD CONSTRAINT challenges_match_state_consistent
    CHECK (
      (status IN ('matched', 'settled', 'refunded') AND accepted_by IS NOT NULL
        AND matched_at IS NOT NULL AND accepted_by <> created_by)
      OR
      (status NOT IN ('matched', 'settled', 'refunded')
        AND accepted_by IS NULL AND matched_at IS NULL)
    ),
  ADD CONSTRAINT challenges_settlement_state_consistent
    CHECK (
      (status = 'settled' AND winner_user_id IN (created_by, accepted_by)
        AND settled_at IS NOT NULL AND settlement_event_key IS NOT NULL)
      OR
      (status = 'refunded' AND winner_user_id IS NULL
        AND settled_at IS NOT NULL AND settlement_event_key IS NOT NULL)
      OR
      (status NOT IN ('settled', 'refunded') AND winner_user_id IS NULL
        AND settled_at IS NULL AND settlement_event_key IS NULL)
    );

CREATE INDEX challenges_due_settlement_idx
  ON challenges (ends_at, id)
  WHERE status = 'matched';
