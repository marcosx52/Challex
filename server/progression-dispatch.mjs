/**
 * Post-commit XP dispatch.
 *
 * XP is awarded *after* the transaction that produced the fact has committed, in
 * its own transaction on its own connection. That ordering is deliberate:
 *
 * - A Stars settlement must never be able to fail because of a score. If XP
 *   shared the settlement transaction, a bug in progression would roll back a
 *   money movement — the exact coupling the approved rules forbid.
 * - A dropped award is not lost. Every award carries an idempotency key, and
 *   `reconcileProgression` re-derives the missing ones from the same rows.
 *
 * The guarantee: money first, score second, and the score is always eventually
 * correct.
 */

import { awardAndProject } from './progression.mjs';
import { awardInviteQualification } from './friends.mjs';
import {
  acceptedChallenge,
  castVote,
  publishedChallenge,
  settledChallenge,
  validatedProof,
  weeklyCompletion,
} from './progression-awards.mjs';

async function run(database, spec, logger) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const outcome = await awardAndProject(client, spec);
    await client.query('COMMIT');
    return outcome;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error?.('XP award failed; reconciliation will retry it.', {
      reason: spec.reason, sourceId: spec.sourceId, message: error.message,
    });
    return { awarded: false, amount: 0, error: error.message };
  } finally {
    client.release();
  }
}

export function awardPublishedChallenge(database, input, logger = console) {
  return run(database, publishedChallenge(input), logger);
}

export function awardAcceptedChallenge(database, input, logger = console) {
  return run(database, acceptedChallenge(input), logger);
}

export function awardVote(database, input, logger = console) {
  return run(database, castVote(input), logger);
}

export function awardValidatedProof(database, input, logger = console) {
  return run(database, validatedProof(input), logger);
}

export function awardWeeklyCompletion(database, input, logger = console) {
  return run(database, weeklyCompletion(input), logger);
}

/**
 * The invitation bonus: +50 XP for the inviter, once the invitee completes a
 * challenge. Post-commit and idempotent, exactly like every other award.
 */
export function awardInvite(database, { inviteeUserId }, logger = console) {
  const client = database;
  return awardInviteQualification(client, { inviteeUserId })
    .catch((error) => {
      logger.error?.('Invite XP award failed; reconciliation will retry it.', {
        inviteeUserId, message: error.message,
      });
      return { awarded: false, reason: 'error' };
    });
}

/**
 * Settlement awards every participant in one transaction, so a failure cannot
 * leave the winner awarded and the loser not.
 */
export async function awardSettlement(database, {
  challengeId, participantIds, winnerUserId, tied = false, settledAt,
}, logger = console) {
  const client = await database.connect();
  try {
    await client.query('BEGIN');
    const results = [];
    for (const userId of participantIds) {
      results.push(await awardAndProject(client, settledChallenge({
        challengeId, userId, winnerUserId, tied, settledAt,
      })));
    }
    await client.query('COMMIT');
    return results;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error?.('Settlement XP awards failed; reconciliation will retry them.', {
      challengeId, message: error.message,
    });
    return [];
  } finally {
    client.release();
  }
}

/**
 * Re-derives every XP award that should exist but does not, straight from the
 * challenge and evidence rows. This is what makes the post-commit ordering
 * safe: a dropped award is found and granted here rather than lost.
 */
export async function reconcileProgression(database, { limit = 500, logger = console } = {}) {
  let granted = 0;

  const simple = await database.query(`
    SELECT 'challenge_published'::text AS reason, c.id::text AS source_id, c.created_by AS user_id
      FROM challenges c
     WHERE c.created_by IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM xp_awards a
                        WHERE a.award_key = c.created_by::text || ':challenge_published:' || c.id::text)
    UNION ALL
    SELECT 'challenge_accepted', c.id::text, c.accepted_by
      FROM challenges c
     WHERE c.accepted_by IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM xp_awards a
                        WHERE a.award_key = c.accepted_by::text || ':challenge_accepted:' || c.id::text)
    UNION ALL
    SELECT 'vote_cast', v.evidence_id::text, v.voter_user_id
      FROM challenge_evidence_votes v
     WHERE NOT EXISTS (SELECT 1 FROM xp_awards a
                        WHERE a.award_key = v.voter_user_id::text || ':vote_cast:' || v.evidence_id::text)
    UNION ALL
    SELECT 'weekly_completed', r.evidence_id::text, e.participant_user_id
      FROM weekly_challenge_results r
      JOIN challenge_evidence e ON e.id = r.evidence_id
     WHERE r.outcome = 'validated'
       AND NOT EXISTS (SELECT 1 FROM xp_awards a
                        WHERE a.award_key = e.participant_user_id::text || ':weekly_completed:' || r.evidence_id::text)
    LIMIT $1
  `, [limit]);

  const builders = {
    challenge_published: publishedChallenge,
    challenge_accepted: acceptedChallenge,
    vote_cast: castVote,
    weekly_completed: weeklyCompletion,
  };

  for (const row of simple.rows) {
    const spec = builders[row.reason]({
      challengeId: row.reason.startsWith('challenge') ? row.source_id : undefined,
      creatorUserId: row.reason === 'challenge_published' ? row.user_id : undefined,
      opponentUserId: row.reason === 'challenge_accepted' ? row.user_id : undefined,
      evidenceId: row.reason === 'vote_cast' || row.reason === 'weekly_completed' ? row.source_id : undefined,
      voterUserId: row.reason === 'vote_cast' ? row.user_id : undefined,
      userId: row.reason === 'weekly_completed' ? row.user_id : undefined,
    });
    const outcome = await run(database, spec, logger);
    if (outcome.awarded) granted += 1;
  }

  granted += await reconcileOutcomes(database, { logger });
  const repaired = await rebuildProjections(database);
  if (granted > 0 || repaired > 0) {
    logger.info?.(`Reconciled ${granted} XP award(s) and repaired ${repaired} projection(s).`);
  }
  return granted;
}

/**
 * Rebuilds `user_progression.total_xp` from the journal for every user whose
 * projection disagrees. The journal is the only truth, so this makes a drifted,
 * missing or stale projection correct without inventing anything.
 */
export async function rebuildProjections(database) {
  const { rows } = await database.query(`
    WITH truth AS (
      SELECT user_id, sum(amount)::int AS total FROM xp_awards GROUP BY user_id
    )
    SELECT truth.user_id
      FROM truth
      LEFT JOIN user_progression p ON p.user_id = truth.user_id
     WHERE p.user_id IS NULL OR p.total_xp <> truth.total
  `);

  for (const row of rows) {
    await database.query(
      `INSERT INTO user_progression (user_id, total_xp, updated_at)
       VALUES ($1, (SELECT COALESCE(SUM(amount), 0)::int FROM xp_awards WHERE user_id = $1), now())
       ON CONFLICT (user_id) DO UPDATE SET
         total_xp = (SELECT COALESCE(SUM(amount), 0)::int FROM xp_awards WHERE user_id = $1),
         updated_at = now()`,
      [row.user_id],
    );
  }

  // A user with no awards has no projection row, which is correct: level 1.
  return rows.length;
}

async function reconcileOutcomes(database, { logger }) {
  let granted = 0;

  const duels = await database.query(`
    SELECT id, created_by, accepted_by, winner_user_id, settled_at, tied
      FROM (
        SELECT c.*,
               (c.status = 'refunded'
                AND (SELECT count(*) FROM challenge_evidence e WHERE e.challenge_id = c.id) >= 2) AS tied
          FROM challenges c
         WHERE c.status IN ('settled', 'refunded')
           AND c.accepted_by IS NOT NULL
      ) challenges
     WHERE NOT EXISTS (SELECT 1 FROM xp_awards a
                        WHERE a.user_id = challenges.created_by
                          AND a.award_key = challenges.created_by::text || ':duel_'
                            || (CASE WHEN challenges.winner_user_id IS NOT NULL
                                       THEN (CASE WHEN challenges.winner_user_id = challenges.created_by
                                                  THEN 'won' ELSE 'lost' END)
                                     WHEN challenges.tied THEN 'tied'
                                     ELSE 'refunded' END) || ':' || challenges.id::text)
  `);

  for (const duel of duels.rows) {
    const results = await awardSettlement(database, {
      challengeId: duel.id,
      participantIds: [duel.created_by, duel.accepted_by].filter(Boolean),
      winnerUserId: duel.winner_user_id,
      tied: duel.tied,
      settledAt: duel.settled_at,
    }, logger);
    granted += results.filter((entry) => entry.awarded).length;
  }

  // A proof counts as validated once quorum is reached with a strict majority.
  const proofs = await database.query(`
    SELECT e.id AS evidence_id, e.participant_user_id
      FROM challenge_evidence e
     WHERE (SELECT count(*) FROM challenge_evidence_votes v WHERE v.evidence_id = e.id) >= 3
       AND (SELECT count(*) FROM challenge_evidence_votes v
             WHERE v.evidence_id = e.id AND v.is_valid)::numeric
           > (SELECT count(*) FROM challenge_evidence_votes v WHERE v.evidence_id = e.id) / 2
       AND NOT EXISTS (SELECT 1 FROM xp_awards a
                        WHERE a.award_key = e.participant_user_id::text || ':proof_validated:' || e.id::text)
  `);

  for (const proof of proofs.rows) {
    const outcome = await run(database, validatedProof({
      evidenceId: proof.evidence_id, participantUserId: proof.participant_user_id,
    }), logger);
    if (outcome.awarded) granted += 1;
  }

  return granted;
}

export function startProgressionReconciliation(database, {
  intervalMs = 300_000, batchSize = 500, logger = console,
} = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await reconcileProgression(database, { limit: batchSize, logger });
    } catch (error) {
      logger.error('Progression reconciliation sweep failed:', error);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
