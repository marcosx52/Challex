-- Friendships: mutual, consent-based, with blocking.
--
-- There is no follower model on purpose. Every edge here exists because two
-- people agreed, and blocking is part of the same migration because a friend
-- request is a channel to a stranger, so it needs a way out.
--
-- Additive: it touches no Stars object, no ledger and no challenge lifecycle.

CREATE TABLE friend_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  addressee_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ,
  CHECK (requester_id <> addressee_id)
);

-- One live request per direction and pair; a declined request can be retried.
CREATE UNIQUE INDEX friend_requests_pending_unique
  ON friend_requests (requester_id, addressee_id)
  WHERE status = 'pending';

CREATE INDEX friend_requests_addressee_pending_idx
  ON friend_requests (addressee_id, created_at DESC)
  WHERE status = 'pending';

-- The edge is stored in both directions so "my friends" is a single index
-- lookup, and `invited_by` keeps the credit for the invitation bonus.
CREATE TABLE friendships (
  user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  friend_id  UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  invited_by UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, friend_id),
  CHECK (user_id <> friend_id)
);

CREATE INDEX friendships_friend_idx ON friendships (friend_id);

-- A block is one-directional and always wins: it hides the user, drops any
-- friendship and refuses any new request in either direction.
CREATE TABLE user_blocks (
  blocker_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
