ALTER TABLE challenges
  DROP CONSTRAINT challenges_status_check,
  ADD CONSTRAINT challenges_status_check
    CHECK (status IN ('open', 'cancelled', 'expired', 'matched'));
