/**
 * Closes a sentence with a period unless it already ends in final punctuation.
 *
 * es-AR dates end in "a. m." / "p. m.", so a template like `cierra ${date}.`
 * printed "11:50 p. m.." on every screen that put a date at the end of a line.
 */
export function endSentence(text: string): string {
  const trimmed = text.trimEnd();
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
