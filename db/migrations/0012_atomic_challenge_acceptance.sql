ALTER TABLE challenges
  ADD COLUMN accepted_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN matched_at timestamptz;

ALTER TABLE challenges
  ADD CONSTRAINT challenges_match_state_consistent
    CHECK (
      (status = 'matched' AND accepted_by IS NOT NULL AND matched_at IS NOT NULL
        AND accepted_by <> created_by)
      OR
      (status <> 'matched' AND accepted_by IS NULL AND matched_at IS NULL)
    );

CREATE INDEX challenges_accepted_by_idx
  ON challenges (accepted_by, matched_at DESC)
  WHERE accepted_by IS NOT NULL;
