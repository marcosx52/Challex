-- Stars stop being staked.
--
-- A duel used to require both players to lock Stars into an escrow, and the
-- winner took the pot. Something of value at stake plus a prize is too close to
-- gambling for an app between friends, so Stars become reputation: they are
-- earned by playing and winning, granted by the platform, and never put at risk.
--
-- What changes in the schema:
--   * A duel is now identified by its timing preset, not by a stake. New duels
--     carry stake_stars = 0.
--   * No new row may carry a stake. Duels published before this migration keep
--     theirs, and the server releases it to each owner when they close.
--   * A new ledger event type, duel_reward, for the Stars a duel grants.

ALTER TABLE challenges DROP CONSTRAINT challenges_stake_timing_consistent;
ALTER TABLE challenges
  ADD CONSTRAINT challenges_stake_timing_consistent
    CHECK (
      (timing_preset IS NULL AND stake_stars = 0 AND creator_timezone IS NULL
        AND acceptance_expires_at IS NULL AND evidence_starts_at IS NULL)
      OR
      (timing_preset IS NOT NULL AND creator_timezone IS NOT NULL
        AND acceptance_expires_at IS NOT NULL
        AND (timing_preset <> 'next_hour' OR evidence_starts_at = acceptance_expires_at))
    );

CREATE OR REPLACE FUNCTION reject_new_challenge_stakes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.stake_stars <> 0 THEN
    RAISE EXCEPTION 'Challenges no longer take a Stars stake'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER challenges_no_new_stakes
BEFORE INSERT ON challenges
FOR EACH ROW
EXECUTE FUNCTION reject_new_challenge_stakes();

ALTER TABLE stars_ledger_transactions DROP CONSTRAINT stars_ledger_transactions_event_type_check;
ALTER TABLE stars_ledger_transactions
  ADD CONSTRAINT stars_ledger_transactions_event_type_check
  CHECK (event_type IN (
    'legacy_opening_import', 'signup_grant', 'stake_reservation', 'stake_release',
    'duel_payout', 'weekly_reward', 'shop_purchase', 'duel_reward'
  ));

-- A finished duel used to always move Stars (a payout or a refund), so its
-- settlement pointed at that ledger event. A duel nobody played now moves
-- nothing, so the pointer becomes optional for a closed duel.
ALTER TABLE challenges
  DROP CONSTRAINT challenges_settlement_state_consistent,
  ADD CONSTRAINT challenges_settlement_state_consistent
    CHECK (
      (status = 'settled' AND winner_user_id IN (created_by, accepted_by)
        AND settled_at IS NOT NULL)
      OR
      (status = 'refunded' AND winner_user_id IS NULL
        AND settled_at IS NOT NULL)
      OR
      (status NOT IN ('settled', 'refunded') AND winner_user_id IS NULL
        AND settled_at IS NULL AND settlement_event_key IS NULL)
    );
