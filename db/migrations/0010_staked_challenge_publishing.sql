ALTER TABLE challenges
  ADD COLUMN IF NOT EXISTS stake_stars integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS timing_preset text,
  ADD COLUMN IF NOT EXISTS creator_timezone text,
  ADD COLUMN IF NOT EXISTS acceptance_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS evidence_starts_at timestamptz;

ALTER TABLE challenges
  ADD CONSTRAINT challenges_stake_stars_supported
    CHECK (stake_stars IN (0, 50, 100, 250, 500)),
  ADD CONSTRAINT challenges_timing_preset_supported
    CHECK (timing_preset IS NULL OR timing_preset IN ('immediate', 'next_hour', 'daily', 'weekly')),
  ADD CONSTRAINT challenges_stake_timing_consistent
    CHECK (
      (stake_stars = 0 AND timing_preset IS NULL AND creator_timezone IS NULL
        AND acceptance_expires_at IS NULL AND evidence_starts_at IS NULL)
      OR
      (stake_stars > 0 AND timing_preset IS NOT NULL AND creator_timezone IS NOT NULL
        AND acceptance_expires_at IS NOT NULL
        AND (timing_preset <> 'next_hour' OR evidence_starts_at = acceptance_expires_at))
    );

CREATE INDEX challenges_acceptance_expiry_idx
  ON challenges (acceptance_expires_at)
  WHERE acceptance_expires_at IS NOT NULL;

CREATE OR REPLACE FUNCTION reject_published_challenge_stake_changes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.stake_stars IS DISTINCT FROM NEW.stake_stars
    OR OLD.timing_preset IS DISTINCT FROM NEW.timing_preset
    OR OLD.creator_timezone IS DISTINCT FROM NEW.creator_timezone
    OR OLD.acceptance_expires_at IS DISTINCT FROM NEW.acceptance_expires_at THEN
    RAISE EXCEPTION 'Published challenge stake and timing are immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER challenges_stake_timing_immutable
BEFORE UPDATE ON challenges
FOR EACH ROW
EXECUTE FUNCTION reject_published_challenge_stake_changes();
