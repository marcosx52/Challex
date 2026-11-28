import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';

export interface TiebreakSide {
  evidenceId: string;
  participantUserId: string;
  /** null while the duel is still anonymous. */
  displayName: string | null;
  role: 'challenger' | 'opponent';
  validVotes: number;
  votes: number;
}

export interface Tiebreak {
  id: string;
  title: string;
  category: string;
  pot: number;
  closesAt: string;
  remainingMs: number;
  reason: string;
  namesRevealed: boolean;
  majorityPercent: number;
  minVotes: number;
  totalVotes: number;
  sides: TiebreakSide[];
}

export interface TiebreaksPayload {
  items: Tiebreak[];
  policy: { majorityPercent: number; minVotes: number; note: string };
}

/**
 * The duels the community can still settle.
 *
 * A tieback decides real Stars, so this never predicts an outcome. The numbers
 * shown are the real tallies from the server and the rule is the real one, so a
 * voter can see whether their vote can still matter before casting it.
 */
export function useTiebreaks(challengeId?: string) {
  const { apiFetch } = useAuth();
  const [data, setData] = useState<TiebreaksPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [votingOn, setVotingOn] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const query = challengeId ? `?challengeId=${encodeURIComponent(challengeId)}` : '';
      const response = await apiFetch(`/api/tiebreaks${query}`);
      if (!response.ok) throw new Error('No pudimos cargar los desempates.');
      setData((await response.json()) as TiebreaksPayload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cargar los desempates.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, challengeId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Casts a community vote. The server decides whether it counts. */
  const vote = useCallback(
    async (challenge: string, evidenceId: string, isValid: boolean) => {
      setVotingOn(evidenceId);
      setError(null);
      try {
        const response = await apiFetch(`/api/challenges/${challenge}/evidence/${evidenceId}/votes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isValid }),
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? 'No pudimos registrar el voto.');
        }
        await refresh();
        return true;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No pudimos registrar el voto.');
        return false;
      } finally {
        setVotingOn(null);
      }
    },
    [apiFetch, refresh],
  );

  return { data, loading, error, votingOn, vote, refresh };
}