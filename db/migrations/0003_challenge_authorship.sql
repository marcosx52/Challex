ALTER TABLE challenges
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS challenges_created_by_idx ON challenges (created_by);
