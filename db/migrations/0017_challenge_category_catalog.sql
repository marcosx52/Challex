-- Category catalog from the CHALLEX UX/UI spec, section 4.1: 14 categories.
--
-- Existing rows are remapped onto the closest new category so no challenge is
-- lost. The check is relaxed, the remap runs, then the check is tightened to the
-- new catalog only. The migration runner already wraps this file in one
-- transaction under an advisory lock, so it must not open its own.

ALTER TABLE challenges DROP CONSTRAINT challenges_category_check;

ALTER TABLE challenges
  ADD CONSTRAINT challenges_category_check
  CHECK (category IN (
    'fitness', 'running', 'dance', 'photo', 'video', 'music', 'art',
    'cook', 'gaming', 'habit', 'study', 'social', 'city', 'trivia',
    -- legacy keys, only legal until the remap below has run
    'sport', 'creative', 'work', 'explore'
  ));

UPDATE challenges SET category = 'fitness'  WHERE category = 'sport';
UPDATE challenges SET category = 'art'      WHERE category = 'creative';
UPDATE challenges SET category = 'study'    WHERE category = 'work';
UPDATE challenges SET category = 'city'     WHERE category = 'explore';

ALTER TABLE challenges DROP CONSTRAINT challenges_category_check;

ALTER TABLE challenges
  ADD CONSTRAINT challenges_category_check
  CHECK (category IN (
    'fitness', 'running', 'dance', 'photo', 'video', 'music', 'art',
    'cook', 'gaming', 'habit', 'study', 'social', 'city', 'trivia'
  ));
