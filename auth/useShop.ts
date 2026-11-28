import { useCallback, useEffect, useState } from 'react';
import { useAuth } from './AuthContext';

export interface ShopItem {
  id: string;
  type: 'frame' | 'banner' | 'emote' | 'boost';
  name: string;
  price: number;
  rarity: 'common' | 'rare' | 'epic' | 'legendary' | 'mythic';
  effect_key: string | null;
}

export interface ShopPayload {
  items: ShopItem[];
  /** null while the real balance is unknown — nothing may be called affordable. */
  availableStars: number | null;
  owned: string[];
  active: { itemId: string; expiresAt: string }[];
  policy: { refundable: boolean; resellable: boolean; expires: boolean };
}

/**
 * The shop spends real Stars, so the client only ever reflects what the server
 * says. There is no local price, no optimistic balance and no fake success: a
 * purchase is confirmed by the ledger or it did not happen.
 */
export function useShop() {
  const { user, apiFetch } = useAuth();
  const [shop, setShop] = useState<ShopPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [buyingId, setBuyingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!user) {
      setShop(null);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const response = await apiFetch('/api/shop');
      if (!response.ok) throw new Error('No pudimos cargar la tienda.');
      setShop((await response.json()) as ShopPayload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos cargar la tienda.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user]);

  /** Returns the server's answer, including its refusal message. */
  const purchase = useCallback(
    async (itemId: string): Promise<{ ok: boolean; message?: string }> => {
      setBuyingId(itemId);
      setError(null);
      try {
        const response = await apiFetch('/api/shop/purchase', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ itemId }),
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null;
          const message = body?.error ?? 'No pudimos completar la compra.';
          setError(message);
          return { ok: false, message };
        }
        await refresh();
        return { ok: true };
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'No pudimos completar la compra.';
        setError(message);
        return { ok: false, message };
      } finally {
        setBuyingId(null);
      }
    },
    [apiFetch, refresh],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { shop, loading, error, buyingId, purchase, refresh };
}
