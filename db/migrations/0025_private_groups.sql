-- Private groups: the group of friends is the product.
--
-- A group is 2 to 12 people who already know each other. Nobody finds a group by
-- searching: the only way in is the invite link one of its members shares, which
-- carries a code. A challenge can belong to a group, and then only its members
-- can see it, accept it or judge it.

CREATE TABLE groups (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL CHECK (length(trim(name)) BETWEEN 3 AND 40),
  created_by   uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  -- The secret in the invite link. Rotating it invalidates every old link.
  invite_code  text NOT NULL UNIQUE CHECK (invite_code ~ '^[A-Z2-9]{8}$'),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE group_members (
  group_id   uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  joined_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX group_members_user_idx ON group_members (user_id, joined_at);

-- Exactly one owner per group.
CREATE UNIQUE INDEX group_members_one_owner_idx ON group_members (group_id) WHERE role = 'owner';

ALTER TABLE challenges
  ADD COLUMN group_id uuid REFERENCES groups(id) ON DELETE RESTRICT;

-- A group challenge is always squad-visible, and a squad challenge always has a group.
ALTER TABLE challenges
  ADD CONSTRAINT challenges_group_visibility_consistent CHECK (
    (visibility = 'squad' AND group_id IS NOT NULL)
    OR (visibility <> 'squad' AND group_id IS NULL)
  );

CREATE INDEX challenges_group_idx ON challenges (group_id, created_at DESC) WHERE group_id IS NOT NULL;
