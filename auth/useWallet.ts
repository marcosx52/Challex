import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthContext';

export type WalletMovement = {
  id: string;
  eventType: string;
  challengeId: string | null;
  challengeTitle: string | null;
  createdAt: string;
  availableDelta: number;
  reservedDelta: number;
};

export type WalletSnapshot = {
  availableStars: number;
  reservedStars: number;
  history: WalletMovement[];
};

export function useWallet() {
  const { user, apiFetch } = useAuth();
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setWallet(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch('/api/wallet?limit=30');
      const result = await response.json() as WalletSnapshot & { error?: string };
      if (!response.ok) throw new Error(result.error || 'No pudimos cargar tu wallet.');
      setWallet(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cargar tu wallet.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { wallet, loading, error, refresh };
}
