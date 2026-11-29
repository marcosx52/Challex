/**
 * Per-user activity counts that back the badge conditions.
 *
 * Every count is derived from rows the app already writes, so a badge is never a
 * stored flag that can drift. `readProgressionStats` returns a complete object
 * even when nothing matches, so the client can always tell "zero" apart from
 * "unknown".
 */

export async function readProgressionStats(database, userId) {
  const { rows } = await database.query(`
    SELECT
      (SELECT count(*) FROM challenges WHERE created_by = $1)::int AS challenges_published,
      (SELECT count(*) FROM challenges WHERE accepted_by = $1)::int AS challenges_accepted,
      (SELECT count(*) FROM challenges
        WHERE status = 'settled' AND winner_user_id = $1)::int AS duels_won,
      (SELECT count(*) FROM challenge_evidence_votes
        WHERE voter_user_id = $1)::int AS votes_cast,
      -- Both showed up and nobody could separate them: a shared trophy.
      (SELECT count(*) FROM challenges c
        WHERE c.status = 'refunded' AND $1 IN (c.created_by, c.accepted_by)
          AND (SELECT count(*) FROM challenge_evidence e WHERE e.challenge_id = c.id) >= 2
      )::int AS duels_tied,
      -- Every win is on the evidence now: there is no draw any more.
      (SELECT count(*) FROM challenges
        WHERE status = 'settled' AND winner_user_id = $1)::int AS duels_won_judged,
      (SELECT count(*) FROM challenge_evidence_votes v
        WHERE v.is_valid AND NOT EXISTS (
          SELECT 1 FROM challenge_evidence_votes other
           WHERE other.evidence_id = v.evidence_id AND other.is_valid = false
        )
        AND 3 <= (SELECT count(*) FROM challenge_evidence_votes t
                    WHERE t.evidence_id = v.evidence_id)
        AND (SELECT count(*) FROM challenge_evidence_votes t
              WHERE t.evidence_id = v.evidence_id AND t.is_valid)::numeric
          > (SELECT count(*) FROM challenge_evidence_votes t
              WHERE t.evidence_id = v.evidence_id) / 2)::int AS proofs_validated
  `, [userId]);

  const row = rows[0];
  return {
    challengesPublished: row.challenges_published,
    challengesAccepted: row.challenges_accepted,
    duelsWon: row.duels_won,
    votesCast: row.votes_cast,
    duelsTied: row.duels_tied,
    duelsWonJudged: row.duels_won_judged,
    proofsValidated: row.proofs_validated,
  };
}

/**
 * Consecutive wins, counting back from the most recent settled duel.
 * A loss or a refund resets the count. Returns 0 when the user has never won.
 */
export async function readWinStreak(database, userId) {
  const { rows } = await database.query(`
    SELECT status, winner_user_id
      FROM challenges
     WHERE (winner_user_id = $1 OR created_by = $1 OR accepted_by = $1)
       AND status IN ('settled', 'refunded')
     ORDER BY settled_at DESC NULLS LAST
  `, [userId]);

  let streak = 0;
  for (const duel of rows) {
    if (duel.status === 'settled' && duel.winner_user_id === userId) streak += 1;
    else break;
  }
  return streak;
}
