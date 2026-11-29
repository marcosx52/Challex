import type { RankFrame } from '@/components/ui/AvatarFrame';
import type { IconName } from '@/components/ui/Icon';

/**
 * Shop catalog — UX/UI spec 7.12, rarities from spec 4.3.
 *
 * Prices are in Stars. Nothing in this file is bought yet: there is no purchase
 * API, so the screen only ever *reads* these prices and the real balance.
 */

export type RarityKey = 'common' | 'rare' | 'epic' | 'legendary' | 'mythic';

export interface Rarity {
  key: RarityKey;
  /** es-AR display name, e.g. "Legendaria". */
  label: string;
  color: string;
  /** rgba box-shadow colour for the rarity (spec 4.3). */
  glow: string;
}

export const RARITIES: Record<RarityKey, Rarity> = {
  common: { key: 'common', label: 'Común', color: '#8A95A5', glow: 'rgba(138,149,165,0.3)' },
  rare: { key: 'rare', label: 'Rara', color: '#3DCFFF', glow: 'rgba(61,207,255,0.4)' },
  epic: { key: 'epic', label: 'Épica', color: '#8A4DFF', glow: 'rgba(138,77,255,0.45)' },
  legendary: { key: 'legendary', label: 'Legendaria', color: '#FFC93D', glow: 'rgba(255,201,61,0.5)' },
  mythic: { key: 'mythic', label: 'Mítica', color: '#FF2E66', glow: 'rgba(255,46,102,0.6)' },
};

export type ShopItemType = 'frame' | 'banner' | 'emote' | 'boost';

export interface ShopItem {
  id: string;
  type: ShopItemType;
  name: string;
  /** Price in Stars. */
  price: number;
  rarity: RarityKey;
  /** `frame` items — which avatar ring to preview (spec 7.12 preview per type). */
  frame?: RankFrame;
  /** `emote` items. */
  emoji?: string;
  /** `boost` items. */
  icon?: IconName;
  featured?: boolean;
}

/** Spec 7.12, last line. */
export const SHOP_ITEMS: readonly ShopItem[] = [
  { id: 'frame-dorado', type: 'frame', name: 'Marco Dorado', price: 1200, rarity: 'legendary', frame: 'legend' },
  { id: 'frame-neon', type: 'frame', name: 'Marco Neón', price: 800, rarity: 'epic', frame: 'pro' },
  { id: 'frame-campeon', type: 'frame', name: 'Marco Campeón', price: 2500, rarity: 'mythic', frame: 'champion', featured: true },
  { id: 'frame-elite', type: 'frame', name: 'Marco Elite', price: 600, rarity: 'rare', frame: 'elite' },
  { id: 'banner-fuego', type: 'banner', name: 'Banner Fuego', price: 450, rarity: 'rare' },
  { id: 'banner-neon', type: 'banner', name: 'Banner Neón', price: 450, rarity: 'rare' },
  { id: 'banner-arena', type: 'banner', name: 'Banner Cancha', price: 700, rarity: 'epic' },
  { id: 'emote-victoria', type: 'emote', name: 'Victoria 🔥', price: 200, rarity: 'common', emoji: '🔥' },
  { id: 'emote-gg', type: 'emote', name: 'GG 👑', price: 200, rarity: 'common', emoji: '👑' },
  { id: 'emote-mind-blown', type: 'emote', name: 'Mind Blown 🤯', price: 300, rarity: 'rare', emoji: '🤯' },
  { id: 'boost-2x-xp', type: 'boost', name: '2x XP · 24h', price: 350, rarity: 'rare', icon: 'bolt' },
  { id: 'boost-destacar', type: 'boost', name: 'Destacar reto · 7d', price: 1000, rarity: 'epic', icon: 'fire' },
];

export type ShopFilterKey = 'all' | ShopItemType;

/** Spec 7.12: Todo · Marcos · Banners · Emotes · Boosts (spec 5.17 chips). */
export const SHOP_FILTERS: readonly { key: ShopFilterKey; label: string }[] = [
  { key: 'all', label: 'Todo' },
  { key: 'frame', label: 'Marcos' },
  { key: 'banner', label: 'Banners' },
  { key: 'emote', label: 'Emotes' },
  { key: 'boost', label: 'Boosts' },
];

/** The single `featured` item, rendered only under the "Todo" chip. */
export const FEATURED_ITEM: ShopItem | undefined = SHOP_ITEMS.find((item) => item.featured);

/** The id of the highlighted item; the catalogue itself now comes from the API. */
export const FEATURED_ITEM_ID = 'marco_campeon';

export function filterShopItems(
  filter: ShopFilterKey,
  catalogue: readonly ShopItem[] = SHOP_ITEMS,
): ShopItem[] {
  return filter === 'all' ? [...catalogue] : catalogue.filter((item) => item.type === filter);
}

/**
 * Affordability is always computed from the real `wallet.availableStars`.
 * There is no purchase flow yet, so this only styles the price and the button.
 */
export function canAfford(item: ShopItem, availableStars: number): boolean {
  return availableStars >= item.price;
}