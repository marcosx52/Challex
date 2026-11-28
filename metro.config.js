/**
 * Metro configuration.
 *
 * The web app and the API are two different servers: Metro serves the app on
 * 8081 and the API listens on 3001. On a phone that is fatal, because the client
 * would otherwise have to know the machine's LAN address — and even if it did,
 * `localhost` on a phone means the phone, not this machine.
 *
 * So the API is proxied through Metro instead. The app then talks to a relative
 * path on its own origin, which works from a browser, from a phone on the LAN,
 * and from a deployed build alike, with no configuration per environment.
 *
 * The proxy is written by hand rather than pulled in as a dependency: it is
 * about thirty lines, and a dev proxy is not the place to add a package.
 */

const { getDefaultConfig } = require('expo/metro-config');
const http = require('node:http');

const config = getDefaultConfig(__dirname);

/** Where the API actually lives. */
const API_TARGET = process.env.API_PROXY_TARGET || 'http://127.0.0.1:3001';

/**
 * The headers the API receives.
 *
 * `host` has to become the upstream's, because the API reads nothing from it but
 * Express uses it for the request's own bookkeeping.
 *
 * `X-Forwarded-For` is the part that matters. Without it, every request that
 * arrives through Metro reaches the API from `127.0.0.1`, so the auth rate
 * limiter sees the whole pilot as one caller and the twelfth person gets locked
 * out on a budget the first eleven spent. Metro is the last hop that knows who
 * the caller actually is, so it is the one that has to say so.
 *
 * It is *overwritten* rather than appended to, which is the opposite of what the
 * header's convention normally says, and deliberately so. Metro is the edge
 * here: nothing reaches it from a trusted network, so any value already in the
 * header is either a mistake or a forgery, and a proxy that forwarded it would
 * be passing on somebody else's claim.
 *
 * Overwriting is also what makes the API's `trust proxy` setting work. Express
 * walks the list from the right and stops at the first address it does not trust,
 * so an appended entry — this machine's own LAN address, which is never loopback
 * — would be that address, and every caller would collapse back into one. With a
 * single entry the API reads the caller Metro actually saw.
 *
 * If the socket carries no address at all, the header is left out and the API
 * falls back to the peer address it has always used.
 */
function forwardedHeaders(request) {
  const headers = { ...request.headers, host: new URL(API_TARGET).host };
  const caller = request.socket?.remoteAddress;
  if (!caller) return headers;
  headers['x-forwarded-for'] = caller;
  return headers;
}

/**
 * Pipes a request to the API and streams the answer back.
 *
 * Deliberately minimal: this exists so the app can reach the API during
 * development and on a LAN preview. It is not a production proxy and should not
 * be used as one.
 */
function proxyApi(request, response) {
  const options = {
    hostname: new URL(API_TARGET).hostname,
    port: new URL(API_TARGET).port,
    path: request.url,
    method: request.method,
    headers: forwardedHeaders(request),
  };

  const upstream = http.request(options, (answer) => {
    response.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(response);
  });

  upstream.on('error', (error) => {
    // The API being down is normal while developing: the app should see a
    // failed request, not a hung one.
    if (!response.headersSent) {
      response.writeHead(502, { 'Content-Type': 'application/json' });
    }
    response.end(JSON.stringify({ error: `La API no responde: ${error.message}` }));
  });

  request.pipe(upstream);
}

config.server.enhanceMiddleware = (middleware) => (request, response, next) => {
  if (request.url.startsWith('/api/')) {
    proxyApi(request, response);
    return;
  }
  return middleware(request, response, next);
};

module.exports = config;