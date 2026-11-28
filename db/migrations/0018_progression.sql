-- Progression: XP, levels, streaks.
--
-- XP is a score, never a currency. It is never staked, transferred, refunded or
-- bought, and it never mixes with the Stars ledger. This migration is additive:
-- it creates tables and does not touch any Stars or challenge object.
--
-- The shape deliberately mirrors the Stars ledger: an append-only award journal
-- with an idempotency key, plus a transactionally maintained projection.

CREATE TABLE user_progression (
  user_id            UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  total_xp           INTEGER NOT NULL DEFAULT 0 CHECK (total_xp >= 0),
  current_streak     INTEGER NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  longest_streak     INTEGER NOT NULL DEFAULT 0 CHECK (longest_streak >= 0),
  last_action_date   DATE,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The journal. `award_key` is the double-award guarantee: the same reason on the
-- same source row can only ever be recorded once, so retries and concurrent
-- callers cannot inflate a total.
CREATE TABLE xp_awards (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  amount       INTEGER NOT NULL CHECK (amount > 0),
  reason       TEXT NOT NULL,
  source_type  TEXT,
  source_id    TEXT,
  award_key    TEXT NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX xp_awards_user_created_idx ON xp_awards (user_id, created_at DESC);

-- Daily budget for the reasons that could otherwise be farmed by repetition.
-- Only capped reasons touch this table.
CREATE TABLE xp_daily_caps (
  user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  award_date   DATE NOT NULL,
  awarded_xp   INTEGER NOT NULL DEFAULT 0 CHECK (awarded_xp >= 0),
  PRIMARY KEY (user_id, award_date)
);

-- The level curve is derived from total_xp, never stored: storing it invites
-- drift between the journal and the display. The service recomputes it.

-- Friend edges are deliberately NOT created here. The Amigos leaderboard stays
-- unavailable until the friend system is actually built; an empty table would
-- only look like a finished feature.
