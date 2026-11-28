/**
 * The draw that breaks a tie.
 *
 * A duel can end level: both players show a proof and the votes do not separate
 * them. Somebody has to take the pot, and "the server decided" is not an answer
 * anybody accepts. So the pot goes to a random winner — but a random winner that
 * can be audited afterwards.
 *
 * The trick is *when* the randomness is fixed. The seed is committed the moment
 * the duel is matched, which is before either player knows a draw might be
 * needed, and long before they know whether they are about to lose money. At
 * settlement the seed is revealed and the winner is derived from it by hashing.
 * Both the commitment and the seed end up in the database, so anyone can check
 * that `commitmentFor(seed) === draw_commitment` and re-derive the same winner.
 *
 * If the seed were generated at settlement time instead, the operator choosing
 * the winner would be one bad line of code away, and nobody could prove they had
 * not done it. That is the whole reason this module exists.
 */

import { createHash, randomBytes } from 'node:crypto';

/** The domain separator, so these hashes can never collide with anything else. */
const DOMAIN = 'challex-duel-draw:v1';

/** What a duel tie is now called everywhere: the UI, the ledger and the API. */
export const DRAW_BASIS = 'draw';

/** The public promise, returned with the duel so the client states it verbatim. */
export const DRAW_DISCLOSURE = Object.freeze({
  basis: DRAW_BASIS,
  label: 'Ganador por azar',
  // Why it happened, in the player's own terms.
  explanation:
    'Nadie quedó validado: los votos no separaron las pruebas, así que el bote se define por sorteo entre los dos participantes.',
  // What a random win is not, so nobody mistakes it for a judgement.
  disclaimer: 'Este resultado no significa que su prueba fuera la mejor: se decidió al azar.',
  verified: 'Sorteo verificable',
  verifiedExplanation:
    'La semilla se inscribió cuando se armó el duelo y se revela acá. Cualquiera puede comprobar que no se cambió.',
});

/**
 * Commits a seed for a duel.
 *
 * Called in the same transaction that matches the challenge, so the commitment
 * and the duel becoming real happen together or not at all.
 */
export function createDrawCommitment(challengeId) {
  const seed = randomBytes(32).toString('hex');
  return { seed, commitment: commitmentFor(seed) };
}

/** The published hash of a seed. Both sides can see this before the duel ends. */
export function commitmentFor(seed) {
  return createHash('sha256').update(`${DOMAIN}:${seed}`).digest('hex');
}

/**
 * Derives the winner from a revealed seed.
 *
 * Deterministic and independent of argument order: the same seed and the same
 * duel always give the same winner, on any machine, forever. The participants
 * are sorted first, so "first" and "second" cannot be swapped by passing the
 * players in a different order.
 */
export function winnerFromSeed(challengeId, seed, participantIds) {
  if (participantIds.length !== 2) {
    throw new Error(`A draw needs exactly two participants, got ${participantIds.length}.`);
  }
  const ordered = [...participantIds].sort();
  const digest = createHash('sha256')
    .update(`${DOMAIN}:${seed}:${challengeId}`)
    .digest();
  // 32 bits is plenty for a one-in-two choice and keeps the outcome opaque: the
  // digest of the seed cannot be walked backwards to a different winner.
  const pick = digest.readUInt32BE(0) % ordered.length;
  return { winnerUserId: ordered[pick], participants: ordered };
}

/**
 * Checks a revealed seed against the commitment published when the duel was
 * matched. Exposed so a dispute can be settled without trusting this module.
 */
export function verifyDraw(seed, commitment) {
  return typeof seed === 'string'
    && typeof commitment === 'string'
    && seed.length > 0
    && commitmentFor(seed) === commitment;
}