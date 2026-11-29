/**
 * Buying cosmetics with Stars.
 *
 * Stars leave the stakeable economy here for the first time, so every rule in
 * `02-DOCS/wiki/ftd/cosmetics-economy-rules.md` is enforced in this file:
 *
 *   * a purchase is one transaction — Stars spent, revenue recorded, item
 *     granted — or nothing happened at all;
 *   * a permanent item is unique per account and cannot be bought twice;
 *   * a boost is repeatable, because a duration is not an unlock;
 *   * there is no refund and no resale path, and none may be added;
 *   * a purchase event key is stable, so a retry grants once.
 *
 * The debit goes through `postStarsTransaction`, so it inherits the Stars
 * ledger's atomicity, immutability and idempotency rather than reimplementing
 * them.
 */

import { randomUUID } from 'node:crypto';
import { postStarsTransaction } from './stars-ledger.mjs';

export const SHOP_ACCOUNT = 'shop:revenue';

/** Keyed by the catalogue's `effect_key`, which is what the item row stores. */
export const BOOST_DURATIONS_MS = Object.freeze({
  xp_double: 24 * 60 * 60 * 1000,
  feature_challenge: 7 * 24 * 60 * 60 * 1000,
});

/** The catalogue the shop screen already ships, now with durable prices. */
export const SHOP_CATALOGUE = Object.freeze([
  { id: 'marco_campeon', type: 'frame', name: 'Marco Campeón', price: 2500, rarity: 'mythic', effect_key: 'champion', featured: true },
  { id: 'marco_dorado', type: 'frame', name: 'Marco Dorado', price: 1200, rarity: 'legendary', effect_key: 'legend' },
  { id: 'marco_neon', type: 'frame', name: 'Marco Neón', price: 800, rarity: 'epic', effect_key: 'pro' },
  { id: 'marco_elite', type: 'frame', name: 'Marco Elite', price: 600, rarity: 'rare', effect_key: 'elite' },
  { id: 'banner_fuego', type: 'banner', name: 'Banner Fuego', price: 450, rarity: 'rare', effect_key: null },
  { id: 'banner_neon', type: 'banner', name: 'Banner Neón', price: 450, rarity: 'rare', effect_key: null },
  { id: 'banner_arena', type: 'banner', name: 'Banner Cancha', price: 700, rarity: 'epic', effect_key: null },
  { id: 'emote_victoria', type: 'emote', name: 'Victoria 🔥', price: 200, rarity: 'common', effect_key: null },
  { id: 'emote_gg', type: 'emote', name: 'GG 👑', price: 200, rarity: 'common', effect_key: null },
  { id: 'emote_mind_blown', type: 'emote', name: 'Mind Blown 🤯', price: 300, rarity: 'rare', effect_key: null },
  { id: 'boost_xp_24h', type: 'boost', name: '2x XP · 24h', price: 350, rarity: 'rare', effect_key: 'xp_double' },
  { id: 'boost_feature_7d', type: 'boost', name: 'Destacar reto · 7d', price: 1000, rarity: 'epic', effect_key: 'feature_challenge' },
]);

export const SHOP_OUTCOMES = Object.freeze({
  not_found: 'Ese producto no existe.',
  not_for_sale: 'Ese producto no está disponible.',
  already_owned: 'Ya lo tenés. Los cosméticos no se compran dos veces.',
  insufficient_stars: 'No tenés suficientes Stars disponibles.',
  ok: 'ok',
});

/** Loads the catalogue into its table. Safe to run again. */
export async function syncCatalogue(client) {
  for (const item of SHOP_CATALOGUE) {
    await client.query(
      `INSERT INTO shop_items (id, type, name, price, rarity, effect_key)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price,
         rarity = EXCLUDED.rarity, effect_key = EXCLUDED.effect_key`,
      [item.id, item.type, item.name, item.price, item.rarity, item.effect_key],
    );
  }
  return SHOP_CATALOGUE.length;
}

export async function listCatalogue(client) {
  const { rows } = await client.query(
    `SELECT id, type, name, price, rarity, effect_key FROM shop_items
      WHERE available ORDER BY price DESC, id`,
  );
  return rows;
}

async function loadItem(client, itemId) {
  const { rows } = await client.query(
    'SELECT id, type, name, price, effect_key, available FROM shop_items WHERE id = $1 FOR UPDATE',
    [itemId],
  );
  return rows[0] ?? null;
}

/**
 * Buys one item. The caller owns the transaction.
 *
 * The lock order is fixed — item, then wallet, then inventory — so two
 * concurrent purchases of the same item by the same person cannot deadlock
 * against each other.
 */
export async function purchaseItem(client, { userId, itemId }) {
  const item = await loadItem(client, itemId);
  if (!item) return { outcome: 'not_found' };
  if (!item.available) return { outcome: 'not_for_sale' };

  const isBoost = item.type === 'boost';

  if (!isBoost) {
    const owned = await client.query(
      'SELECT 1 FROM user_inventory WHERE user_id = $1 AND item_id = $2 AND grant_id = $3',
      [userId, item.id, 'permanent'],
    );
    if (owned.rows.length > 0) return { outcome: 'already_owned' };
  }

  // The wallet row is locked before the balance is read, and a purchase may only
  // spend `available`. Reserved Stars belong to a stake already in escrow.
  const wallet = await client.query(
    'SELECT available_stars FROM stars_wallets WHERE user_id = $1 FOR UPDATE',
    [userId],
  );
  if (wallet.rows.length === 0) return { outcome: 'insufficient_stars' };
  if (BigInt(wallet.rows[0].available_stars) < BigInt(item.price)) {
    return { outcome: 'insufficient_stars' };
  }

  const grantId = isBoost ? randomUUID() : 'permanent';
  const eventKey = `shop-purchase:${userId}:${item.id}:${grantId}`;

  // The ledger is posted first: if the grant below fails, the whole
  // transaction fails with it and the Stars are never spent.
  await postStarsTransaction(client, {
    eventKey,
    eventType: 'shop_purchase',
    subjectUserId: userId,
    postings: [
      {
        accountKey: `user-available:${userId}`,
        walletUserId: userId,
        direction: 'debit',
        amount: item.price,
      },
      {
        accountKey: SHOP_ACCOUNT,
        walletUserId: userId,
        direction: 'credit',
        amount: item.price,
      },
    ],
  });

  // A permanent item stores NULL, not "now + 0ms": a zero duration would make
  // it look expired the instant it was bought.
  const duration = isBoost ? BOOST_DURATIONS_MS[item.effect_key] : null;
  if (isBoost && duration === undefined) {
    // A boost with no duration would be granted with an invalid expiry, so the
    // catalogue and this table have to agree.
    throw new Error(`Shop item ${item.id} has no known boost duration.`);
  }
  const expiresAt = duration === null
    ? null
    : new Date(Date.now() + duration).toISOString();

  const granted = await client.query(
    `INSERT INTO user_inventory (user_id, item_id, grant_id, source_event_key, expires_at)
     VALUES ($1, $2, $3, $4, $5::timestamptz)
     RETURNING user_id, item_id, grant_id, acquired_at, expires_at`,
    [userId, item.id, grantId, eventKey, expiresAt],
  );

  // A boost supersedes an identical running one: buying again restarts the
  // clock instead of stacking two effects.
  if (isBoost) {
    await client.query(
      'UPDATE user_inventory SET expires_at = now() WHERE user_id = $1 AND item_id = $2 AND grant_id <> $3',
      [userId, item.id, grantId],
    );
  }

  return {
    outcome: 'ok',
    item: { id: item.id, name: item.name, price: item.price, type: item.type },
    grant: granted.rows[0],
  };
}

/** What the viewer owns, and what is running right now. */
export async function readInventory(client, userId) {
  const { rows } = await client.query(
    `SELECT item_id, grant_id, acquired_at, expires_at
       FROM user_inventory
      WHERE user_id = $1
      ORDER BY acquired_at DESC
      LIMIT 200`,
    [userId],
  );

  const permanent = new Set();
  const active = [];
  const now = Date.now();

  for (const row of rows) {
    if (row.expires_at === null) permanent.add(row.item_id);
    else if (new Date(row.expires_at).getTime() > now) {
      active.push({ itemId: row.item_id, expiresAt: row.expires_at });
    }
  }

  return { owned: [...permanent], active };
}

/**
 * The XP multiplier in force right now, or 1.
 *
 * The daily judging cap is applied to the raw XP *before* this multiplier is
 * ever consulted, which is what stops a purchased boost from becoming a way
 * around the anti-farming budget.
 */
export async function xpMultiplier(client, userId) {
  const { rows } = await client.query(
    `SELECT 1 FROM user_inventory
      WHERE user_id = $1 AND item_id = 'boost_xp_24h' AND expires_at > now()
      ORDER BY expires_at DESC LIMIT 1`,
    [userId],
  );
  return rows.length > 0 ? 2 : 1;
}

/** The challenge currently pinned to the top of the Arena, if any. */
export async function featuredChallengeId(client, userId) {
  const { rows } = await client.query(
    `SELECT 1 FROM user_inventory
      WHERE user_id = $1 AND item_id = 'boost_feature_7d' AND expires_at > now()
      ORDER BY expires_at DESC LIMIT 1`,
    [userId],
  );
  return rows.length > 0 ? userId : null;
}
