import { ensureUserStarsAccount, postStarsTransaction } from './stars-ledger.mjs';

const REQUIRED_VOTES = 3;
const REWARD_STARS = 250;
const VOTING_WINDOW_SQL = "interval '24 hours'";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function evaluateWeeklyChallenge(client, challengeId) {
  const { rows } = await client.query(`
    SELECT id, ends_at, status, participation_mode, clock_timestamp() AS current_time
    FROM challenges WHERE id = $1 FOR UPDATE
  `, [challengeId]);
  const challenge = rows[0];
  if (!challenge || challenge.status !== 'open' || challenge.participation_mode !== 'weekly') return [];
  if (new Date(challenge.ends_at).getTime() + 24 * 60 * 60 * 1000 > new Date(challenge.current_time).getTime()) return [];

  const { rows: proofs } = await client.query(`
    SELECT evidence.id, evidence.participant_user_id
    FROM challenge_evidence evidence
    WHERE evidence.challenge_id = $1
      AND evidence.submitted_at <= $2
      AND NOT EXISTS (
        SELECT 1 FROM weekly_challenge_results result WHERE result.evidence_id = evidence.id
      )
    ORDER BY evidence.id
    FOR UPDATE
  `, [challenge.id, challenge.ends_at]);

  const evaluated = [];
  for (const proof of proofs) {
    const { rows: counts } = await client.query(`
      SELECT count(*)::int AS vote_count,
             count(*) FILTER (WHERE is_valid)::int AS valid_count
      FROM challenge_evidence_votes WHERE evidence_id = $1
    `, [proof.id]);
    const voteCount = counts[0].vote_count;
    const validCount = counts[0].valid_count;
    const validated = voteCount >= REQUIRED_VOTES && validCount > voteCount / 2;
    let rewardEventKey = null;
    if (validated) {
      const account = await ensureUserStarsAccount(client, proof.participant_user_id);
      await client.query('SELECT user_id FROM stars_wallets WHERE user_id = $1 FOR UPDATE', [proof.participant_user_id]);
      rewardEventKey = `weekly-reward:${challenge.id}:${proof.participant_user_id}`;
      await postStarsTransaction(client, {
        eventKey: rewardEventKey,
        eventType: 'weekly_reward',
        subjectUserId: proof.participant_user_id,
        challengeId: challenge.id,
        postings: [
          { accountKey: 'platform:issuance', direction: 'debit', amount: REWARD_STARS },
          { accountKey: account.accountKey, walletUserId: proof.participant_user_id, direction: 'credit', amount: REWARD_STARS },
        ],
      });
    }
    await client.query(`
      INSERT INTO weekly_challenge_results (evidence_id, outcome, reward_event_key)
      VALUES ($1, $2, $3)
    `, [proof.id, validated ? 'validated' : 'inconclusive', rewardEventKey]);
    evaluated.push({ evidenceId: proof.id, outcome: validated ? 'validated' : 'inconclusive', rewardStars: validated ? REWARD_STARS : 0 });
  }
  return evaluated;
}

export async function awardDueWeeklyChallengeRewards(database, { limit = 50, challengeIds } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new RangeError('Weekly reward batch must be between 1 and 500.');
  if (challengeIds !== undefined && (!Array.isArray(challengeIds) || challengeIds.some((id) => typeof id !== 'string' || !UUID_PATTERN.test(id)))) {
    throw new TypeError('Challenge IDs must be UUIDs.');
  }

  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const scope = challengeIds === undefined ? '' : 'AND challenge.id = ANY($2::uuid[])';
    const parameters = challengeIds === undefined ? [limit] : [limit, challengeIds];
    const { rows: dueChallenges } = await client.query(`
      SELECT challenge.id
      FROM challenges challenge
      WHERE challenge.participation_mode = 'weekly'
        AND challenge.status = 'open'
        AND challenge.ends_at + ${VOTING_WINDOW_SQL} <= clock_timestamp()
        AND EXISTS (
          SELECT 1 FROM challenge_evidence evidence
          WHERE evidence.challenge_id = challenge.id AND evidence.submitted_at <= challenge.ends_at
            AND NOT EXISTS (SELECT 1 FROM weekly_challenge_results result WHERE result.evidence_id = evidence.id)
        )
        ${scope}
      ORDER BY challenge.ends_at, challenge.id
      LIMIT $1 FOR UPDATE OF challenge SKIP LOCKED
    `, parameters);
    const results = [];
    for (const { id } of dueChallenges) results.push(...await evaluateWeeklyChallenge(client, id));
    await client.query('COMMIT');
    return results;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function startWeeklyChallengeRewardWorker(database, { intervalMs = 60_000, batchSize = 50, logger = console } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const results = await awardDueWeeklyChallengeRewards(database, { limit: batchSize });
      const count = results.filter((result) => result.outcome === 'validated').length;
      if (count) logger.info(`Issued ${count} weekly challenge reward(s).`);
    } catch (error) {
      logger.error('Weekly challenge reward sweep failed:', error);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
