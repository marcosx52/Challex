const EVENT_TYPES = new Set([
  'legacy_opening_import',
  'signup_grant',
  'stake_reservation',
  'stake_release',
  'duel_payout',
  'weekly_reward',
  // Stars leaving the stakeable economy for a cosmetic. Terminal by rule: there
  // is no refund or resale event type, and none may be added.
  'shop_purchase',
  // Stars a duel grants for playing and winning. Issued by the platform: no
  // player ever pays another.
  'duel_reward',
]);

export async function ensureUserStarsAccount(client, userId) {
  if (typeof userId !== 'string' || userId.length === 0) {
    throw new TypeError('A user ID is required to create a Stars account.');
  }

  const accountKey = `user-available:${userId}`;
  await client.query('INSERT INTO stars_wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
  await client.query(`
    INSERT INTO stars_ledger_accounts (account_key, account_type, user_id)
    VALUES ($1, 'user_available', $2)
    ON CONFLICT (account_key) DO NOTHING
  `, [accountKey, userId]);
  const { rows } = await client.query(
    'SELECT id, account_key FROM stars_ledger_accounts WHERE account_key = $1 AND user_id = $2',
    [accountKey, userId],
  );
  if (!rows[0]) throw new Error('Could not create the Stars account for this user.');

  return { id: rows[0].id, accountKey: rows[0].account_key };
}

export async function postStarsTransaction(client, transaction) {
  const { eventKey, eventType, subjectUserId = null, challengeId = null, postings } = transaction ?? {};
  if (typeof eventKey !== 'string' || eventKey.trim().length === 0 || eventKey.length > 200) {
    throw new TypeError('A stable Stars ledger event key is required.');
  }
  if (!EVENT_TYPES.has(eventType)) {
    throw new TypeError('Unsupported Stars ledger event type.');
  }
  if (!Array.isArray(postings) || postings.length < 2) {
    throw new TypeError('A Stars ledger transaction requires at least two postings.');
  }
  for (const posting of postings) {
    if (!posting || typeof posting.accountKey !== 'string'
        || !['debit', 'credit'].includes(posting.direction)
        || !Number.isSafeInteger(posting.amount) || posting.amount <= 0) {
      throw new TypeError('Each Stars ledger posting needs an account, direction, and positive safe integer amount.');
    }
  }

  const inserted = await client.query(`
    INSERT INTO stars_ledger_transactions (event_key, event_type, subject_user_id, challenge_id)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (event_key) DO NOTHING
    RETURNING id
  `, [eventKey, eventType, subjectUserId, challengeId]);

  if (inserted.rowCount === 0) {
    const existing = await client.query(`
      SELECT id, event_type, subject_user_id, challenge_id
      FROM stars_ledger_transactions WHERE event_key = $1
    `, [eventKey]);
    const prior = existing.rows[0];
    if (!prior || prior.event_type !== eventType
        || prior.subject_user_id !== subjectUserId || prior.challenge_id !== challengeId) {
      throw new Error('Stars ledger event key was already used for a different event.');
    }
    const priorPostings = await client.query(`
      SELECT account.account_key, posting.wallet_user_id, posting.direction, posting.amount::text AS amount
      FROM stars_ledger_postings posting
      JOIN stars_ledger_accounts account ON account.id = posting.account_id
      WHERE posting.transaction_id = $1
    `, [prior.id]);
    const signature = (items) => items
      .map(({ accountKey, walletUserId = null, direction, amount }) => [
        accountKey, walletUserId, direction, String(amount),
      ].join('|'))
      .sort();
    const storedSignature = priorPostings.rows
      .map(({ account_key: accountKey, wallet_user_id: walletUserId, direction, amount }) =>
        [accountKey, walletUserId, direction, amount].join('|'))
      .sort();
    if (JSON.stringify(storedSignature) !== JSON.stringify(signature(postings))) {
      throw new Error('Stars ledger event key was retried with different postings.');
    }
    return { id: prior.id, created: false };
  }

  const id = inserted.rows[0].id;
  for (const posting of postings) {
    const result = await client.query(`
      INSERT INTO stars_ledger_postings (transaction_id, account_id, wallet_user_id, direction, amount)
      SELECT $1, account.id, $3, $4, $5
      FROM stars_ledger_accounts account
      WHERE account.account_key = $2
      RETURNING id
    `, [id, posting.accountKey, posting.walletUserId ?? null, posting.direction, posting.amount]);
    if (result.rowCount !== 1) {
      throw new Error(`Stars ledger account not found: ${posting.accountKey}`);
    }
  }

  return { id, created: true };
}
