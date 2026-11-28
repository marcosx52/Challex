ALTER TABLE challenges
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'open';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'challenges_status_check'
      AND conrelid = 'challenges'::regclass
  ) THEN
    ALTER TABLE challenges
      ADD CONSTRAINT challenges_status_check CHECK (status IN ('open', 'cancelled'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS challenges_status_window_idx
  ON challenges (status, visibility, starts_at, ends_at);
