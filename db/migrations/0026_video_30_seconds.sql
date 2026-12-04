-- The MVP proof is a video of up to 30 seconds (decided 2026-12-03, PR #10).
--
-- 1. The duration check follows server/evidence-media.mjs: 30 s plus the same
--    0.5 s grace, because a clip recorded with a 30 s cap often lasts 30.02 s.
--    The check stays validated: a database holding longer videos fails here
--    loudly instead of keeping rows the API would no longer accept.
-- 2. The seeded weekly challenge asked for 60 seconds. Its slug is an internal
--    key (0015 and the tests use it), so only the visible title changes.
--
-- The migration runner wraps this file in one transaction.

ALTER TABLE challenge_evidence DROP CONSTRAINT challenge_evidence_check;

ALTER TABLE challenge_evidence
  ADD CONSTRAINT challenge_evidence_check
  CHECK (
    (media_type = 'video/mp4' AND duration_ms BETWEEN 1 AND 30500)
    OR (media_type <> 'video/mp4' AND duration_ms IS NULL)
  );

UPDATE challenges
SET title = '30 flexiones en 30 segundos'
WHERE slug = 'weekly-30-pushups-60-seconds'
  AND title = '30 flexiones en 60 segundos';
