-- Ties are no longer broken by a random draw.
--
-- A staked outcome decided by chance is the definition of a game of chance, so a
-- duel the votes cannot separate is now a tie: a shared trophy, and both stakes
-- go back. The seed and commitment columns from 0021 have nothing left to do.
--
-- Duels that were already decided by a draw keep their winner and their payout;
-- only the evidence of how the draw was run goes away.

ALTER TABLE challenges
  DROP CONSTRAINT IF EXISTS challenges_draw_commitment_consistent;

ALTER TABLE challenges
  DROP COLUMN IF EXISTS draw_seed,
  DROP COLUMN IF EXISTS draw_commitment,
  DROP COLUMN IF EXISTS draw_used_at;
