CREATE TABLE IF NOT EXISTS challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 140),
  description text NOT NULL DEFAULT '',
  category text NOT NULL CHECK (category IN ('sport', 'trivia', 'creative', 'photo')),
  visibility text NOT NULL DEFAULT 'open' CHECK (visibility IN ('open', 'squad', 'private')),
  reward_stars integer NOT NULL CHECK (reward_stars >= 0),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS challenges_window_idx ON challenges (starts_at, ends_at);

INSERT INTO challenges (slug, title, description, category, visibility, reward_stars, starts_at, ends_at)
VALUES (
  'weekly-30-pushups-60-seconds',
  '30 flexiones en 60 segundos',
  'Subí tu prueba y retá a la comunidad.',
  'sport', 'open', 250,
  date_trunc('week', now()),
  date_trunc('week', now()) + interval '7 days'
)
ON CONFLICT (slug) DO NOTHING;
