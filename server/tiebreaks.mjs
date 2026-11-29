/**
 * The public tiebreak feed.
 *
 * When a duel reaches the community round, it is shown here so that people who
 * were not in the duel can settle it. Two rules shape everything below.
 *
 * **Names are hidden until someone votes.** A duel between two friends with a
 * 500-Star pot is not something either of them agreed to publish, and a feed
 * that named them before they had a say would be a betrayal of the duel itself.
 * So a tieback arrives as "Desafío" and "Reto", and the names appear the moment
 * the first community vote lands — at which point the duel is public by
 * definition, because a stranger just acted on it.
 *
 * **The community is the last word before chance, not the only word.** A duel
 * that nobody votes on still resolves: it ends as a tie and both stakes are refunded. This feed
 * can therefore only ever improve a tiebreak, never stall it.
 */

import { COMMUNITY_MAJORITY, COMMUNITY_MIN_VOTES, duelWindows, remainingMs } from './duel-phases.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Lists the duels currently in their community round.
 *
 * The phase is derived in SQL from `ends_at` rather than stored, so a duel can
 * never be stranded in a tiebreak state because a sweep did not run.
 */
export async function listOpenTiebreaks(database, { limit = 30, challengeId = null } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError('Tiebreak limit must be between 1 and 100.');
  }
  if (challengeId !== null && !UUID_PATTERN.test(challengeId)) {
    throw new TypeError('A tieback challenge id must be a UUID.');
  }

  // Asking about one duel is not a test convenience: a duel sitting in the
  // community window has to be able to tell that from its own screen, without
  // paging through a global feed to find itself.
  const scope = challengeId === null ? '' : 'AND c.id = $2';
  const parameters = challengeId === null ? [limit * 2] : [limit * 2, challengeId];

  const { rows } = await database.query(`
    SELECT c.id, c.title, c.slug, c.category, c.stake_stars, c.ends_at,
           c.created_by, c.accepted_by, c.draw_used_at,
           creator.display_name AS creator_name,
           opponent.display_name AS opponent_name,
           evidence.id AS evidence_id,
           evidence.participant_user_id,
           user_account.display_name AS participant_name,
           (SELECT count(*) FROM challenge_evidence_votes v
             WHERE v.evidence_id = evidence.id
               AND v.created_at >= c.ends_at + interval '24 hours')::int AS tiebreak_votes,
           (SELECT count(*) FROM challenge_evidence_votes v
             WHERE v.evidence_id = evidence.id AND v.is_valid
               AND v.created_at >= c.ends_at + interval '24 hours')::int AS tiebreak_valid
    FROM challenges c
    JOIN challenge_evidence evidence ON evidence.challenge_id = c.id
    JOIN users user_account ON user_account.id = evidence.participant_user_id
    JOIN users creator ON creator.id = c.created_by
    JOIN users opponent ON opponent.id = c.accepted_by
    WHERE c.status = 'matched'
      AND c.ends_at + interval '24 hours' <= clock_timestamp()
      AND c.ends_at + interval '48 hours' > clock_timestamp()
      AND evidence.media_delete_after > clock_timestamp()
      ${scope}
    ORDER BY c.ends_at
    LIMIT $1
  `, parameters);

  // Both sides of the same duel arrive as two rows; group them so the client
  // gets one entry with two proofs.
  const byChallenge = new Map();
  for (const row of rows) {
    if (!byChallenge.has(row.id)) byChallenge.set(row.id, []);
    byChallenge.get(row.id).push(row);
  }

  const now = Date.now();
  const items = [];
  for (const [id, sides] of byChallenge) {
    if (sides.length !== 2) continue;
    const [first] = sides;
    const window = duelWindows(first.ends_at);
    const totalCast = sides.reduce((sum, side) => sum + side.tiebreak_votes, 0);

    // A duel that is already decided by the community should not still be in the
    // feed asking for more votes.
    const [leader, runnerUp] = [...sides].sort((a, b) => b.tiebreak_valid - a.tiebreak_valid);
    const decided = totalCast >= COMMUNITY_MIN_VOTES
      && leader.tiebreak_valid / totalCast >= COMMUNITY_MAJORITY
      && leader.tiebreak_valid > leader.tiebreak_votes / 2;
    if (decided) continue;

    const revealNames = totalCast > 0;
    const nameOf = (side) => (revealNames ? side.participant_name : null);

    items.push({
      id,
      title: first.title,
      category: first.category,
      // The whole pot, because that is what the vote is really about.
      pot: Number(first.stake_stars) * 2,
      closesAt: new Date(window.tiebreakClosesAt).toISOString(),
      remainingMs: remainingMs(first.ends_at, now),
      // Why the duel is here at all, in words the feed can show verbatim.
      reason: 'Los votos del duelo no separaron las dos pruebas, así que decide la comunidad.',
      // Whether the names are still hidden. The client shows "Desafío" and
      // "Reto" while this is false.
      namesRevealed: revealNames,
      // What the community would have to achieve for a side to win.
      majorityPercent: Math.round(COMMUNITY_MAJORITY * 100),
      minVotes: COMMUNITY_MIN_VOTES,
      totalVotes: totalCast,
      sides: sides.map((side) => ({
        evidenceId: side.evidence_id,
        participantUserId: side.participant_user_id,
        displayName: nameOf(side),
        role: side.participant_user_id === first.created_by ? 'challenger' : 'opponent',
        validVotes: side.tiebreak_valid,
        votes: side.tiebreak_votes,
      })),
    });
    if (items.length >= limit) break;
  }

  return items;
}