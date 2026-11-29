import { useCallback, useEffect, useState } from 'react';
import * as Linking from 'expo-linking';
import { useAuth } from '@/auth/AuthContext';

export interface GroupSummary {
  id: string;
  name: string;
  role: 'owner' | 'member';
  memberCount: number;
  activeChallenges: number;
  joinedAt: string;
}

export interface GroupMember {
  userId: string;
  displayName: string;
  role: 'owner' | 'member';
  joinedAt: string;
}

export interface GroupDetail {
  id: string;
  name: string;
  inviteCode: string;
  createdAt: string;
  viewerRole: 'owner' | 'member';
  maxMembers: number;
  members: GroupMember[];
}

export interface GroupChallenge {
  id: string;
  title: string;
  category: string;
  status: 'open' | 'matched' | 'settled' | 'refunded' | 'cancelled' | 'expired';
  timingPreset: string | null;
  startsAt: string;
  endsAt: string;
  creatorId: string | null;
  creatorName: string | null;
  acceptedBy: string | null;
  opponentName: string | null;
  winnerUserId: string | null;
}

/**
 * The link a member shares. It opens the join screen in the app; on the web
 * build it is a normal https page on the same origin.
 */
export function inviteLink(code: string) {
  return Linking.createURL(`/unirse/${code}`);
}

/** The groups the signed-in person belongs to. Empty, not an error, when signed out. */
export function useMyGroups() {
  const { user, apiFetch } = useAuth();
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setGroups([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const response = await apiFetch('/api/groups');
      const body = await response.json() as { items?: GroupSummary[]; error?: string };
      if (!response.ok) throw new Error(body.error || 'No pudimos cargar tus grupos.');
      setGroups(body.items ?? []);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cargar tus grupos.');
    } finally {
      setLoading(false);
    }
  }, [user, apiFetch]);

  useEffect(() => {
    // State changes happen only after the request settles.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  return { groups, loading, error, refresh };
}
