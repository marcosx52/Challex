/**
 * The XP award rules, one spec builder per lifecycle event.
 *
 * Read this file to see what each event is worth. Run it through
 * `progression-dispatch.mjs`, which awards after the fact commits.
 *
 * Two properties hold for every spec here:
 *
 * 1. `sourceId` is the row that proves the event, so the award key is unique.
 *    A retried or concurrent call finds the key spent and awards nothing.
 * 2. No spec touches a Stars posting, an escrow account or a wallet. Progression
 *    cannot move money, and a failure to award XP cannot roll back a settlement.
 */

function dayOf(value) {
  return (value ? new Date(value) : new Date()).toISOString().slice(0, 10);
}

/** Publishing a challenge is worth XP to its creator. */
export function publishedChallenge({ challengeId, creatorUserId }) {
  return {
    userId: creatorUserId,
    reason: 'challenge_published',
    sourceType: 'challenge',
    sourceId: challengeId,
  };
}

/** Accepting is participation, so entering a duel earns XP too. */
export function acceptedChallenge({ challengeId, opponentUserId }) {
  return {
    userId: opponentUserId,
    reason: 'challenge_accepted',
    sourceType: 'challenge',
    sourceId: challengeId,
  };
}

/** Community judging. Capped per user per day by the progression service. */
export function castVote({ evidenceId, voterUserId, votedAt }) {
  return {
    userId: voterUserId,
    reason: 'vote_cast',
    sourceType: 'challenge_evidence',
    sourceId: evidenceId,
    activityDate: dayOf(votedAt),
  };
}

/**
 * A proof is worth XP to its owner once it reaches a valid verdict — quorum
 * reached and a strict majority of valid votes. Never called otherwise.
 */
export function validatedProof({ evidenceId, participantUserId, validatedAt }) {
  return {
    userId: participantUserId,
    reason: 'proof_validated',
    sourceType: 'challenge_evidence',
    sourceId: evidenceId,
    activityDate: dayOf(validatedAt),
  };
}

/** Weekly completion is the long game, and the biggest single award. */
export function weeklyCompletion({ evidenceId, userId, completedAt }) {
  return {
    userId,
    reason: 'weekly_completed',
    sourceType: 'challenge_evidence',
    sourceId: evidenceId,
    activityDate: dayOf(completedAt),
  };
}

/**
 * Settlement awards every participant their terminal outcome: the winner
 * `duel_won` (75), the loser `duel_lost` (50), both players `duel_tied` (60)
 * when both showed up and nobody could separate them, and everyone
 * `duel_refunded` (10) when nobody showed up.
 */
export function settledChallenge({ challengeId, userId, winnerUserId, tied = false, settledAt }) {
  return {
    userId,
    reason: winnerUserId
      ? (userId === winnerUserId ? 'duel_won' : 'duel_lost')
      : (tied ? 'duel_tied' : 'duel_refunded'),
    sourceType: 'challenge',
    sourceId: challengeId,
    activityDate: dayOf(settledAt),
  };
}
