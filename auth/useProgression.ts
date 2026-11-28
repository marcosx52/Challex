import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';

/**
 * Where the API lives.
 *
 * A relative URL on purpose. Hardcoding a host here meant that on a phone browser
 * the app asked the *phone* for its API, because `localhost` on a device is the
 * device — which is why a LAN preview showed an empty Arena with nothing wrong
 * with the data. Metro proxies `/api` to the real API, so the app and the API
 * share an origin and the same URL works on a dev machine, on a phone, and in a
 * deployed build.
 *
 * `EXPO_PUBLIC_API_URL` still wins when it is set, which is what a real
 * deployment would do.
 */
import { apiBaseUrl } from '@/constants/apiBase';

export type BadgeRarity = 'common' | 'rare' | 'epic' | 'legendary' | 'mythic';

export interface ProgressionBadge {
  id: string;
  name: string;
  description: string;
  icon: string;
  rarity: { key: BadgeRarity; label: string; color: string; glow: string };
  required: number;
  current: number;
  earned: boolean;
}

export interface Progression {
  totalXp: number;
  level: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  currentStreak: number;
  longestStreak: number;
  rank: { key: string; label: string; color: string; glow: string; minLevel: number };
  badges: ProgressionBadge[];
}

export interface LeaderboardEntry {
  position: number;
  userId: string;
  displayName: string;
  totalXp: number;
  level: number;
}

export interface Leaderboard {
  scope: 'global' | 'weekly' | 'amigos';
  availableScopes: ('global' | 'weekly' | 'amigos')[];
  entries: LeaderboardEntry[];
  me: { totalXp: number; level: number; position: number | null };
}

/**
 * Progression is a score, never a wallet. Nothing here is a Stars amount, and
 * the XP returned by the API can never be spent.
 */
export function useProgression() {
  const { user, apiFetch } = useAuth();
  const [progression, setProgression] = useState<Progression | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setProgression(null);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const response = await apiFetch('/api/progression');
      if (!response.ok) throw new Error('No pudimos cargar tu progreso.');
      setProgression((await response.json()) as Progression);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cargar tu progreso.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user]);

  useEffect(() => {
    setLoading(true);
    void refresh();
  }, [refresh]);

  return { progression, loading, error, refresh };
}

export function useLeaderboard(scope: 'global' | 'weekly' | 'amigos') {
  const { user, apiFetch } = useAuth();
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setBoard(null);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const response = await apiFetch(`/api/leaderboard?scope=${scope}`);
      if (!response.ok) throw new Error('No pudimos cargar el ranking.');
      setBoard((await response.json()) as Leaderboard);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cargar el ranking.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, scope, user]);

  useEffect(() => {
    setLoading(true);
    void refresh();
  }, [refresh]);

  return { board, loading, error, refresh };
}

export { apiBaseUrl };
