ALTER TABLE challenges
  ADD COLUMN participation_mode text NOT NULL DEFAULT 'duel'
    CHECK (participation_mode IN ('duel', 'weekly'));

UPDATE challenges
SET participation_mode = 'weekly'
WHERE slug = 'weekly-30-pushups-60-seconds';

CREATE TABLE weekly_challenge_results (
  evidence_id uuid PRIMARY KEY REFERENCES challenge_evidence(id) ON DELETE RESTRICT,
  outcome text NOT NULL CHECK (outcome IN ('validated', 'inconclusive')),
  reward_event_key text UNIQUE REFERENCES stars_ledger_transactions(event_key) ON DELETE RESTRICT,
  evaluated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((outcome = 'validated') = (reward_event_key IS NOT NULL))
);

CREATE INDEX weekly_challenges_due_idx
  ON challenges (ends_at, id)
  WHERE participation_mode = 'weekly' AND status = 'open';
