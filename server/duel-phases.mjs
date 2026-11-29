/**
 * The three windows a duel passes through.
 *
 * A duel used to have one voting window and then a tie. It now has three
 * phases, and the whole point of putting them here is that the settlement, the
 * vote endpoint and the public tiebreak feed all read the same clock. Three
 * copies of "ends_at plus 24 hours" would drift, and a duel that thinks it is in
 * one phase while the screen thinks it is in another is exactly the kind of bug
 * that pays somebody the wrong amount.
 *
 *   running   — the duel is on. Nothing can be voted and nothing is decided.
 *   voting    — participants and the community judge the two proofs.
 *   tiebreak  — the votes did not separate them, so the duel goes public and the
 *               community gets a last word. This is where a tie can still be
 *               settled by people rather than by chance.
 *   final     — the tiebreak closed too. Anything still level is a tie: shared trophy, stakes back.
 */

export const VOTING_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * How long the community has to break a tie.
 *
 * Deliberately equal to the voting window so one rule describes both, and
 * deliberately a constant rather than a number scattered around: if this ever
 * changes it has to change for settlement, voting and the feed at once.
 */
export const TIEBREAK_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * How much of the tiebreak vote one side needs to carry the pot.
 *
 * A plain majority would let three votes decide a duel, which is the reason the
 * quorum of three was removed in the first place. Sixty percent means a small
 * confident group can decide, but a two-vote split cannot — and anything short of
 * that falls through to a tie rather than to whoever happened to vote.
 */
export const COMMUNITY_MAJORITY = 0.6;

/** The smallest number of tiebreak votes that can carry a decision at all. */
export const COMMUNITY_MIN_VOTES = 3;

export const DUEL_PHASE = Object.freeze({
  running: 'running',
  voting: 'voting',
  tiebreak: 'tiebreak',
  final: 'final',
});

/**
 * Every boundary of a duel, derived once so callers cannot disagree.
 *
 * A group duel has no community round: the group is the jury, and its duels are
 * private, so strangers never see them. Its tiebreak window is empty and the
 * duel is final the moment the group's 24 hours run out. Pass
 * `{ group: true }` for those, or read `{ group: challenge.group_id != null }`.
 */
export function duelWindows(endsAt, { group = false } = {}) {
  const runningUntil = new Date(endsAt).getTime();
  const votingOpensAt = runningUntil;
  const votingClosesAt = votingOpensAt + VOTING_WINDOW_MS;
  const tiebreakOpensAt = votingClosesAt;
  const tiebreakClosesAt = tiebreakOpensAt + (group ? 0 : TIEBREAK_WINDOW_MS);
  return { votingOpensAt, votingClosesAt, tiebreakOpensAt, tiebreakClosesAt, closedAt: tiebreakClosesAt };
}

export function duelPhase(endsAt, now = Date.now(), { group = false } = {}) {
  const { votingOpensAt, votingClosesAt, tiebreakClosesAt } = duelWindows(endsAt, { group });
  const at = now instanceof Date ? now.getTime() : now;
  if (at < votingOpensAt) return DUEL_PHASE.running;
  if (at < votingClosesAt) return DUEL_PHASE.voting;
  if (at < tiebreakClosesAt) return DUEL_PHASE.tiebreak;
  return DUEL_PHASE.final;
}

/**
 * Reads a tally of votes and says whether the community settled the duel.
 *
 * Only votes cast inside the tiebreak window count here: the earlier votes were
 * the participants' own verdicts, and mixing them in would let two friends
 * decide a duel they are both parties to.
 *
 * Returns null when the community did not separate them, which is the signal to
 * fall through to a tie.
 */
export function communityDecision(tallies, { tiebreakOpensAt, now = Date.now(), totalCast }) {
  const at = now instanceof Date ? now.getTime() : now;
  const cast = tallies.filter((entry) => entry.tiebreakVotes > 0);
  if (cast.length === 0 || totalCast === 0) return null;
  if (totalCast < COMMUNITY_MIN_VOTES) return null;

  const forSide = (entry) => entry.tiebreakValid;
  const againstSide = (entry) => entry.tiebreakVotes - entry.tiebreakValid;
  const [first, second] = [...cast].sort((a, b) => forSide(b) - forSide(a));

  // A side has to hold at least the majority of everything the community cast,
  // and also to be ahead on its own evidence. Without the second condition, one
  // busy account approving each side in turn could manufacture a winner.
  const firstShare = forSide(first) / totalCast;
  const secondShare = forSide(second) / totalCast;
  if (firstShare < COMMUNITY_MAJORITY) return null;
  if (forSide(first) <= againstSide(first)) return null;
  if (secondShare >= COMMUNITY_MAJORITY) return null;

  return { winnerUserId: first.participantUserId, votes: totalCast, share: firstShare, tiebreakOpenedAt: tiebreakOpensAt, at };
}

/** How long is left, for the countdown on the public feed. */
export function remainingMs(endsAt, now = Date.now()) {
  const { tiebreakClosesAt } = duelWindows(endsAt);
  return Math.max(0, tiebreakClosesAt - now);
}