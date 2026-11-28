CREATE TABLE challenge_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE RESTRICT,
  participant_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  storage_key text UNIQUE,
  media_type text NOT NULL CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp', 'video/mp4')),
  byte_size integer NOT NULL CHECK (byte_size > 0),
  duration_ms integer,
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  media_delete_after timestamptz NOT NULL,
  purged_at timestamptz,
  UNIQUE (challenge_id, participant_user_id),
  CHECK (
    (media_type = 'video/mp4' AND duration_ms BETWEEN 1 AND 60000)
    OR (media_type <> 'video/mp4' AND duration_ms IS NULL)
  ),
  CHECK ((storage_key IS NULL) = (purged_at IS NOT NULL))
);

CREATE INDEX challenge_evidence_challenge_idx
  ON challenge_evidence (challenge_id, submitted_at);
CREATE INDEX challenge_evidence_retention_idx
  ON challenge_evidence (media_delete_after)
  WHERE storage_key IS NOT NULL;

CREATE TABLE challenge_evidence_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evidence_id uuid NOT NULL REFERENCES challenge_evidence(id) ON DELETE RESTRICT,
  voter_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  is_valid boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (evidence_id, voter_user_id)
);

CREATE INDEX challenge_evidence_votes_evidence_idx
  ON challenge_evidence_votes (evidence_id, created_at);
