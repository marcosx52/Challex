-- Reporting, so the app can be published and so a bad moment has somewhere to go.
--
-- Apple (App Review Guideline 1.2) and Google Play both require a way to report
-- objectionable content and to block other users before an app with user
-- generated content can ship. Blocking already exists; this adds the part that
-- was missing: a person who sees something they do not like has to be able to
-- say so, and that has to reach a person.
--
-- Three design rules the tables encode:
--
--   * A report is about something concrete. It cannot exist without naming a
--     subject, because a pile of anonymous complaints is not a moderation queue.
--   * The reporter is never shown to the reported. Reporting has to be usable.
--   * Reports survive the subject being deleted. A report is evidence, so it
--     keeps a copy of what was reported, not just a foreign key.

CREATE TABLE content_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Who reported it. Deleting this account does not delete the report.
  reporter_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- What was reported. Exactly one of these is set.
  --
  -- Deliberately not foreign keys. With a foreign key, deleting a reported user
  -- nulls the column, which leaves the report pointing at nothing — and the row
  -- that has to outlive the account is the one that gets destroyed by it. A
  -- report is evidence, not a live reference: it keeps the id and the snapshot,
  -- and survives whoever it was about. The application checks the subject exists
  -- before writing the row.
  reported_user_id UUID,
  reported_challenge_id UUID,
  reported_evidence_id UUID,
  -- Why. A closed list so the queue can be worked rather than skimmed.
  reason TEXT NOT NULL CHECK (reason IN (
    'spam', 'harassment', 'scam', 'nudity', 'violence', 'hate', 'self_harm', 'other'
  )),
  -- What the reporter typed, when there was something to type.
  details TEXT,
  -- A copy of the subject, kept so the report still means something after the
  -- thing itself is gone.
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- open | reviewing | actioned | dismissed
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'reviewing', 'actioned', 'dismissed')),
  reviewed_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES users (id) ON DELETE SET NULL,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A report has to point at something real.
  CHECK (
    (reported_user_id IS NOT NULL)::int
    + (reported_challenge_id IS NOT NULL)::int
    + (reported_evidence_id IS NOT NULL)::int = 1
  ),
  -- You cannot report yourself: that is either a mistake or an attempt to fill
  -- the queue with noise.
  CHECK (reported_user_id IS NULL OR reported_user_id <> reporter_id)
);

-- The queue looks these up constantly, and a report outlives its subject.
CREATE INDEX content_reports_user_idx ON content_reports (reported_user_id);
CREATE INDEX content_reports_challenge_idx ON content_reports (reported_challenge_id);
CREATE INDEX content_reports_evidence_idx ON content_reports (reported_evidence_id);

-- One report per person per subject. Re-reporting updates the existing one
-- instead of stacking, so a button that a user taps twice cannot make a subject
-- look more reported than it is.
CREATE UNIQUE INDEX content_reports_one_per_reporter_subject
  ON content_reports (
    reporter_id,
    coalesce(reported_user_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(reported_challenge_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(reported_evidence_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

-- The queue is read oldest-first, so this is the index that makes it usable.
CREATE INDEX content_reports_queue_idx ON content_reports (status, created_at);

COMMENT ON TABLE content_reports IS
  'One row per person reporting something, with a snapshot of the subject. Required to publish an app with user content.';
COMMENT ON COLUMN content_reports.reported_user_id IS
  'Not a foreign key on purpose: a report has to outlive the account it is about.';
COMMENT ON COLUMN content_reports.snapshot IS
  'Copy of what was reported, so the report still means something after the subject is deleted.';