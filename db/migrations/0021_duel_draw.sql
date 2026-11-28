-- A duel can end in a draw, and a draw has to be provable.
--
-- When two players both show proof and the votes do not separate them, somebody
-- has to take the pot and it cannot be the server's mood at settlement time.
-- So the tie is broken by a random draw whose seed is committed the moment the
-- duel is matched — before anybody could know a draw would be needed — and only
-- revealed when it is used.
--
-- The two columns make that checkable: the commitment is published with the
-- duel, and the seed is revealed at settlement. Anyone can confirm that
-- sha256(seed) equals the commitment, which proves the seed was fixed before the
-- outcome was known. Changing the seed afterwards would not match.

ALTER TABLE challenges
  ADD COLUMN draw_seed text,
  ADD COLUMN draw_commitment text,
  ADD COLUMN draw_used_at timestamptz;

-- A commitment belongs to a matched duel and is written exactly once, in the
-- same statement that matches it.
ALTER TABLE challenges
  ADD CONSTRAINT challenges_draw_commitment_consistent CHECK (
    (draw_seed IS NULL AND draw_commitment IS NULL AND draw_used_at IS NULL)
    OR (draw_seed IS NOT NULL AND draw_commitment IS NOT NULL)
  );

COMMENT ON COLUMN challenges.draw_commitment IS
  'sha256 of the draw seed, published when the duel is matched so the seed cannot be swapped later.';
COMMENT ON COLUMN challenges.draw_used_at IS
  'When the draw actually decided this duel. Null when it was not needed.';