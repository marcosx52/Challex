/**
 * Where the API lives — the single answer to that question.
 *
 * This used to be written out by hand in six different files, and only one of
 * them was ever fixed. The result was that half the app worked on a dev machine
 * and none of it worked on a phone, because on a phone `localhost` is the phone
 * itself. Nobody found it because every check was done from the machine where
 * `localhost` quietly resolves to the right thing.
 *
 * So: one module, one value, imported everywhere. A relative URL is the default
 * because Metro proxies `/api` to the real API, which means the app and the API
 * share an origin and the same address works on a laptop, on a phone over the
 * LAN, and in a deployed build with nothing configured.
 *
 * `EXPO_PUBLIC_API_URL` still wins when it is set, which is what a real
 * deployment would do.
 */
export const apiBaseUrl = process.env.EXPO_PUBLIC_API_URL || '';