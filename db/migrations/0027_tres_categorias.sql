-- Tres categorías: Cuerpo, Ingenio y Bardo.
--
-- Same recipe as 0017: relax the check so it accepts the old and the new keys,
-- remap every row, then tighten the check to the three new keys only. No
-- challenge is lost: each old key lands on a new category. The runner already
-- wraps this file in one transaction under an advisory lock, so it must not
-- open its own.
--
-- Mapping (keep in step with server/categories.mjs):
--   cuerpo:  fitness, running, dance, habit
--   ingenio: trivia, study, photo, video, music, art, cook, gaming
--   bardo:   social, city

ALTER TABLE challenges DROP CONSTRAINT challenges_category_check;

ALTER TABLE challenges
  ADD CONSTRAINT challenges_category_check
  CHECK (category IN (
    'cuerpo', 'ingenio', 'bardo',
    -- old keys, only legal until the remap below has run
    'fitness', 'running', 'dance', 'photo', 'video', 'music', 'art',
    'cook', 'gaming', 'habit', 'study', 'social', 'city', 'trivia'
  ));

UPDATE challenges SET category = 'cuerpo'
  WHERE category IN ('fitness', 'running', 'dance', 'habit');
UPDATE challenges SET category = 'ingenio'
  WHERE category IN ('trivia', 'study', 'photo', 'video', 'music', 'art', 'cook', 'gaming');
UPDATE challenges SET category = 'bardo'
  WHERE category IN ('social', 'city');

ALTER TABLE challenges DROP CONSTRAINT challenges_category_check;

ALTER TABLE challenges
  ADD CONSTRAINT challenges_category_check
  CHECK (category IN ('cuerpo', 'ingenio', 'bardo'));
