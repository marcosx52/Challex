import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

import { getTestDatabaseUrl } from '../scripts/test-db-config.mjs';

process.env.DATABASE_URL = getTestDatabaseUrl();

const { app, pool } = await import('../server/index.mjs');
const { deleteTestUsers } = await import('./helpers/cleanup.js');
const { syncCatalogue } = await import('../server/shop.mjs');

let server;
let baseUrl;
const created = [];

async function signUp(label, startingStars = 5000) {
  const email = `shop-${randomUUID()}@integration.test`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: label, email, password: 'test-only-password-2026' }),
  });
  assert.equal(response.status, 201);
  const session = await response.json();
  created.push(session.user.id);

  // The signup grant is 500, so a richer balance is topped up through the
  // ledger rather than by editing a balance directly.
  if (startingStars > 500) {
    const { postStarsTransaction } = await import('../server/stars-ledger.mjs');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await postStarsTransaction(client, {
        eventKey: `shop-test-topup:${session.user.id}`,
        eventType: 'signup_grant',
        subjectUserId: session.user.id,
        postings: [
          { accountKey: 'platform:issuance', direction: 'debit', amount: startingStars - 500 },
          {
            accountKey: `user-available:${session.user.id}`,
            walletUserId: session.user.id,
            direction: 'credit',
            amount: startingStars - 500,
          },
        ],
      });
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  }

  return { id: session.user.id, headers: { Authorization: `Bearer ${session.token}` } };
}

const get = (user, route) => fetch(`${baseUrl}${route}`, { headers: user.headers });

function buy(user, itemId) {
  return fetch(`${baseUrl}/api/shop/purchase`, {
    method: 'POST',
    headers: { ...user.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ itemId }),
  });
}

async function balanceOf(userId) {
  const { rows } = await pool.query(
    'SELECT available_stars::text AS available, reserved_stars::text AS reserved FROM stars_wallets WHERE user_id = $1',
    [userId],
  );
  return rows[0];
}

before(async () => {
  await pool.query('SELECT 1');
  const { rows } = await pool.query(
    'SELECT id FROM users WHERE email LIKE ANY($1)',
    [['shop-%']],
  );
  await deleteTestUsers(pool, rows.map((row) => row.id));
  server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  await syncCatalogue(pool);
});

after(async () => {
  await deleteTestUsers(pool, created);
  if (server) await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('the shop requires a session', async () => {
  assert.equal((await fetch(`${baseUrl}/api/shop`)).status, 401);
  assert.equal(
    (await fetch(`${baseUrl}/api/shop/purchase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: 'marco_dorado' }),
    })).status,
    401,
  );
});

test('the catalogue carries real prices and states the policy', async () => {
  const user = await signUp('Shop Catalogue');
  const body = await (await get(user, '/api/shop')).json();

  assert.equal(body.items.length, 12, 'the spec catalogue is served from the database');
  const marco = body.items.find((item) => item.id === 'marco_dorado');
  assert.equal(marco.price, 1200);
  assert.equal(marco.type, 'frame');
  assert.equal(body.availableStars, 5000, 'the real ledger balance is reported');
  assert.deepEqual(body.owned, []);
  assert.deepEqual(body.policy, { refundable: false, resellable: false, expires: false });
});

test('a purchase spends exactly the price and grants the item', async () => {
  const user = await signUp('Shop Buyer');
  const before = await balanceOf(user.id);

  const response = await buy(user, 'marco_dorado');
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.item.price, 1200);

  const after = await balanceOf(user.id);
  assert.equal(Number(after.available), Number(before.available) - 1200, 'the price left the balance');
  assert.equal(after.reserved, '0', 'a purchase never touches reserved Stars');

  const shop = await (await get(user, '/api/shop')).json();
  assert.ok(shop.owned.includes('marco_dorado'), 'the item is owned');
  assert.equal(shop.availableStars, Number(before.available) - 1200);
});

test('a purchase is a real ledger transaction, balanced and recorded', async () => {
  const user = await signUp('Shop Ledger');
  await buy(user, 'emote_gg');

  const { rows: events } = await pool.query(
    'SELECT event_key, event_type FROM stars_ledger_transactions WHERE subject_user_id = $1 AND event_type = $2',
    [user.id, 'shop_purchase'],
  );
  assert.equal(events.length, 1, 'the purchase is in the journal');
  assert.match(events[0].event_key, /^shop-purchase:/);

  // The money reached the shop account rather than vanishing.
  const { rows: revenue } = await pool.query(
    `SELECT coalesce(sum(CASE WHEN direction = 'credit' THEN amount ELSE -amount END), 0)::int AS total
       FROM stars_ledger_postings WHERE account_id = (
         SELECT id FROM stars_ledger_accounts WHERE account_key = 'shop:revenue'
       )`,
  );
  assert.ok(Number(revenue[0].total) > 0, 'the shop revenue is a visible account');

  // And the journal still balances.
  const { rows: imbalance } = await pool.query(`
    SELECT abs(sum(delta))::int AS n FROM (
      SELECT CASE WHEN direction = 'debit' THEN amount ELSE -amount END AS delta
        FROM stars_ledger_postings
    ) x
  `);
  assert.equal(imbalance[0].n, 0, 'the ledger is still balanced');
});

test('a permanent item cannot be bought twice', async () => {
  const user = await signUp('Shop Unique');
  assert.equal((await buy(user, 'marco_elite')).status, 201);

  const balanceBefore = Number((await balanceOf(user.id)).available);
  const second = await buy(user, 'marco_elite');
  assert.equal(second.status, 409);
  assert.match((await second.json()).error, /Ya lo tenés/);
  assert.equal(
    Number((await balanceOf(user.id)).available),
    balanceBefore,
    'the refused purchase did not spend anything',
  );
});

test('a purchase with too few Stars is refused and spends nothing', async () => {
  const user = await signUp('Shop Broke', 500);
  const before = await balanceOf(user.id);

  const response = await buy(user, 'marco_campeon');
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /suficientes Stars/);
  assert.deepEqual(await balanceOf(user.id), before, 'the balance is untouched');

  const shop = await (await get(user, '/api/shop')).json();
  assert.deepEqual(shop.owned, [], 'and nothing was granted');
});

test('an unknown or retired product is refused', async () => {
  const user = await signUp('Shop Unknown');
  const unknown = await buy(user, 'marco_inexistente');
  assert.equal(unknown.status, 404);
  assert.match((await unknown.json()).error, /no existe/);

  await pool.query("UPDATE shop_items SET available = false WHERE id = 'banner_arena'");
  try {
    const retired = await buy(user, 'banner_arena');
    assert.equal(retired.status, 409);
    assert.match((await retired.json()).error, /no está disponible/);
  } finally {
    await pool.query("UPDATE shop_items SET available = true WHERE id = 'banner_arena'");
  }
});

test('reserved Stars cannot be spent', async () => {
  // A 550-Star balance, and 500 of it already reserved in a live stake. 450 is
  // not a valid stake: the supported set is 50, 100, 250 and 500.
  const user = await signUp('Shop Reserved', 550);
  const challenge = await (await fetch(`${baseUrl}/api/challenges`, {
    method: 'POST',
    headers: { ...user.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `Shop stake ${randomUUID().slice(0, 6)}`,
      description: 'Un reto cuyo stake queda reservado.',
      category: 'fitness',
      stakeStars: 500,
      timingPreset: 'immediate',
      creatorTimezone: 'America/Argentina/Buenos_Aires',
    }),
  })).json();

  assert.equal(challenge.id.length > 0, true);
  const wallet = await balanceOf(user.id);
  assert.equal(wallet.reserved, '500');

  // Only 50 are spendable, and the cheapest item costs 200.
  const response = await buy(user, 'emote_gg');
  assert.equal(response.status, 409, 'reserved Stars are not spendable');
  const after = await balanceOf(user.id);
  assert.equal(after.reserved, '500', 'the reservation is intact');
  assert.equal(Number(after.available), 50);
});

test('a boost is repeatable and restarts its own clock', async () => {
  const user = await signUp('Shop Boost');
  assert.equal((await buy(user, 'boost_xp_24h')).status, 201);

  const first = await (await get(user, '/api/shop')).json();
  assert.equal(first.active.filter((entry) => entry.itemId === 'boost_xp_24h').length, 1);

  // Boosts are a duration, not an unlock, so a second purchase is allowed.
  assert.equal((await buy(user, 'boost_xp_24h')).status, 201);

  const second = await (await get(user, '/api/shop')).json();
  const running = second.active.filter((entry) => entry.itemId === 'boost_xp_24h');
  assert.equal(running.length, 1, 'the effects do not stack');
  assert.ok(
    new Date(running[0].expiresAt).getTime() >= new Date(first.active[0].expiresAt).getTime(),
    'the clock restarted rather than adding a second effect',
  );
});

test('a permanent item never expires and a boost does', async () => {
  const user = await signUp('Shop Expiry');
  await buy(user, 'banner_fuego');
  const { rows } = await pool.query(
    'SELECT item_id, expires_at FROM user_inventory WHERE user_id = $1',
    [user.id],
  );
  assert.equal(rows.find((row) => row.item_id === 'banner_fuego').expires_at, null);

  await buy(user, 'boost_feature_7d');
  const { rows: boostRows } = await pool.query(
    "SELECT expires_at FROM user_inventory WHERE user_id = $1 AND item_id = 'boost_feature_7d'",
    [user.id],
  );
  assert.ok(boostRows[0].expires_at !== null, 'a boost carries an expiry');
  const days = (new Date(boostRows[0].expires_at) - Date.now()) / 86_400_000;
  assert.ok(days > 6.9 && days < 7.1, `the boost lasts seven days, got ${days}`);
});

test('an XP boost doubles the award and is charged to the daily budget', async () => {
  const user = await signUp('Shop Multiplier');
  const { awardAndProject, readProgression } = await import('../server/progression.mjs');

  const award = () => {
    const client = pool;
    return awardAndProject(client, {
      userId: user.id, reason: 'challenge_published', sourceId: randomUUID(),
    });
  };

  const plain = await award();
  assert.equal(plain.amount, 25, 'without a boost the award is the base value');

  await buy(user, 'boost_xp_24h');
  const boosted = await award();
  assert.equal(boosted.amount, 50, 'a purchased boost doubles the award');

  const summary = await readProgression(pool, user.id);
  assert.equal(summary.totalXp, 75, 'both awards are in the total');
});

test('an XP boost cannot raise the daily judging ceiling', async () => {
  // This is the anti-abuse rule: a multiplier applied after the cap would let a
  // booster collect 300 XP/day from judging while everyone else collects 150.
  const user = await signUp('Shop Cap');

  const { awardAndProject, readProgression } = await import('../server/progression.mjs');
  const { xpMultiplier } = await import('../server/shop.mjs');

  // Spend the signup grant on the boost, leaving 150.
  assert.equal((await buy(user, 'boost_xp_24h')).status, 201);
  const wallet = await balanceOf(user.id);
  assert.equal(Number(wallet.available), 5000 - 350, 'the boost was paid for with real Stars');
  assert.equal(await xpMultiplier(pool, user.id), 2);

  // Judging awards 10 base XP. With the boost each one is 20, so the 150 XP
  // daily budget only stretches to seven votes — it does not become 300.
  const results = [];
  for (let index = 0; index < 12; index += 1) {
    results.push(await awardAndProject(pool, {
      userId: user.id, reason: 'vote_cast', sourceId: randomUUID(),
    }));
  }

  const granted = results.filter((entry) => entry.awarded);
  const refused = results.filter((entry) => entry.capped);
  assert.ok(refused.length > 0, 'the budget still stops the farming');
  assert.equal(granted.length, 7, 'seven boosted votes fit inside 150 XP');
  assert.equal(granted.length * 20, 140, 'and they stop just under the ceiling');

  const { rows: budget } = await pool.query(
    'SELECT awarded_xp FROM xp_daily_caps WHERE user_id = $1',
    [user.id],
  );
  assert.ok(budget[0].awarded_xp <= 150, 'the daily budget was never exceeded');
});

test('there is no refund and no resale endpoint', async () => {
  // The rules say purchases are terminal. Rather than trust that, the routes
  // themselves are checked: nothing exists that would move a purchased item or
  // return its Stars.
  const user = await signUp('Shop Terminal');
  await buy(user, 'marco_neon');

  for (const route of ['/api/shop/refund', '/api/shop/sell', `/api/shop/items/marco_neon`]) {
    const response = await fetch(`${baseUrl}${route}`, {
      method: 'POST', headers: { ...user.headers, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 404, `${route} must not exist`);
  }

  const { rows } = await pool.query(
    "SELECT count(*)::int AS n FROM stars_ledger_transactions WHERE subject_user_id = $1 AND event_type = 'shop_purchase'",
    [user.id],
  );
  assert.equal(rows[0].n, 1, 'the purchase stands as a single terminal movement');
});
