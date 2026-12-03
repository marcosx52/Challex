/**
 * The text a member shares when a group duel is over: who won (or the shared
 * trophy), which reto, which group, and the link to the app.
 *
 * Pure on purpose: no React Native imports, so `test/duel-share.test.mjs`
 * runs it straight in Node (which strips the types).
 */
export type DuelShareInput = {
  status: string;
  tied?: boolean;
  title: string;
  groupName?: string | null;
  creatorId?: string | null;
  creatorName?: string | null;
  acceptedBy?: string | null;
  opponentName?: string | null;
  winnerUserId?: string | null;
};

/**
 * Only a group duel with a real result can be shared: a winner, or a tie.
 * A settled duel always has a winner, even when the API does not say who to
 * this viewer (it only tells the two players), so the jury can share it too.
 */
export function canShareDuelResult(duel: DuelShareInput & { groupId?: string | null }) {
  if (!duel.groupId) return false;
  if (duel.status === 'settled') return true;
  return duel.status === 'refunded' && Boolean(duel.tied);
}

function nameOf(duel: DuelShareInput, userId: string | null | undefined) {
  if (userId && userId === duel.creatorId) return duel.creatorName || null;
  if (userId && userId === duel.acceptedBy) return duel.opponentName || null;
  return null;
}

/** Returns null when there is nothing to share (no result yet, nobody played). */
export function duelResultMessage(duel: DuelShareInput, appLink: string): string | null {
  const reto = `"${duel.title}"`;
  const group = duel.groupName ? ` en ${duel.groupName}` : '';
  const invite = `Armá tu grupo y retá a tus amigos en Challex: ${appLink}`;

  if (duel.status === 'settled') {
    // No claim about the vote: a duel is also won when the rival never uploaded a proof.
    const winner = nameOf(duel, duel.winnerUserId);
    const headline = winner
      ? `🏆 ${winner} ganó el duelo ${reto}${group}.`
      : `🏆 Terminó el duelo ${reto}${group} y ya hay ganador.`;
    return `${headline}\n\n${invite}`;
  }

  if (duel.status === 'refunded' && duel.tied) {
    const a = duel.creatorName;
    const b = duel.opponentName;
    const who = a && b ? ` entre ${a} y ${b}` : '';
    return `🤝 Empate en el duelo ${reto}${group}: trofeo compartido${who}. Se viene la revancha.\n\n${invite}`;
  }

  return null;
}
