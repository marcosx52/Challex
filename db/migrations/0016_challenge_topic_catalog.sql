ALTER TABLE challenges
  DROP CONSTRAINT challenges_category_check;

ALTER TABLE challenges
  ADD CONSTRAINT challenges_category_check
  CHECK (category IN (
    'sport', 'trivia', 'creative', 'photo',
    'gaming', 'social', 'work', 'explore'
  ));
