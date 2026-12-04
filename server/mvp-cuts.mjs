/**
 * The server's copy of `constants/mvpCuts.ts`: what the MVP cut is hidden,
 * never deleted. The API does not import TypeScript, so the flags it needs are
 * mirrored here; `test/mvp-cuts.test.mjs` fails if the two ever disagree.
 */
export const MVP_SHOW = Object.freeze({
  /** The global weekly challenge: hidden from the open challenges list. */
  weeklyChallenge: false,
});
