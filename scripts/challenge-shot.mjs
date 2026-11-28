/**
 * Screenshot one challenge detail screen, past the onboarding gate.
 *
 * Separate from `onboarding-shots.mjs` because this one has to get through three
 * things in order: the dev bundle has to build on first visit (slow enough to blow
 * a naive 30 s navigation timeout), the onboarding gate has to be dismissed, and
 * then the page has to be scrolled to the section under inspection — the risk
 * notice lives near the bottom, below the fold.
 *
 * Usage: node scripts/challenge-shot.mjs <challengeId> <outfile> [email] [password]
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.SHOT_BASE || 'http://localhost:8081';
const [, , challengeId, out = '/tmp/opencode/challenge.png', email, password = 'test-only-password-2026'] =
  process.argv;

if (!challengeId) throw new Error('Usage: node scripts/challenge-shot.mjs <challengeId> <out> [email]');

const PROFILE_ROOT = join(process.env.HOME || '', '.cache/challex-shots');
const PORT = 9359;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

mkdirSync(PROFILE_ROOT, { recursive: true });
const profile = mkdtempSync(join(PROFILE_ROOT, 'chal-'));

const chrome = spawn(
  'google-chrome',
  [
    '--headless=old',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--hide-scrollbars',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--window-size=390,1400',
    'about:blank',
  ],
  { stdio: 'ignore', detached: true },
);
chrome.unref();

let ws;
const restore = [];

try {
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      ready = true;
      break;
    } catch {
      await sleep(500);
    }
  }
  if (!ready) throw new Error('Chrome did not expose a debugging port.');

  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  ws = new WebSocket(targets.find((entry) => entry.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve));

  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  });

  // Generous: the first visit to a route makes Metro build it, which has taken
  // well over 30 s here and silently timed the navigation out.
  const send = (method, params = {}, timeout = 180000) =>
    new Promise((resolve) => {
      id += 1;
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ error: { message: `timeout: ${method}` } });
      }, timeout);
      pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression) => {
    const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return answer.result?.result?.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: `${BASE}/challenge/${challengeId}` });
  await sleep(45000);

  // On a fresh profile nothing is stored yet, so there is no key to find — and
  // writing to a key literally called "null" leaves the gate shut. The name is the
  // one in auth/OnboardingGate.tsx.
  const ONBOARDING_KEY = 'challex:onboarding-seen:v1';
  const seenKey =
    (await evaluate("Object.keys(localStorage).find((k) => k.toLowerCase().includes('seen')) || null")) ||
    ONBOARDING_KEY;
  const seenValue = await evaluate(`localStorage.getItem(${JSON.stringify(seenKey)})`);
  const hadSeenKey = await evaluate(`localStorage.getItem(${JSON.stringify(seenKey)}) !== null`);
  restore.push(async () => {
    await evaluate(
      hadSeenKey
        ? `localStorage.setItem(${JSON.stringify(seenKey)}, ${JSON.stringify(seenValue)})`
        : `localStorage.removeItem(${JSON.stringify(seenKey)})`,
    );
  });

  // Sign in through the app's own login screen rather than by calling the endpoint
  // directly: the token has to land in the place the app reads it from on reload,
  // and a bare fetch leaves nothing behind, so the screen comes back logged out.
  const onOnboarding = await evaluate("document.body.innerText.toUpperCase().includes('SALTAR')");
  if (onOnboarding) {
    await evaluate(`localStorage.setItem(${JSON.stringify(seenKey)}, 'true')`);
  }

  if (email) {
    const signedIn = await evaluate(`fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)} }),
    }).then((r) => r.json()).then((b) => b.token ? b.token : null)`);
    if (!signedIn) console.log('aviso: el login directo no devolvió token; la captura saldrá como visitante.');
    else {
      // The web build keeps the session token in localStorage under this key.
      await evaluate(`localStorage.setItem('challex.session.token', ${JSON.stringify(signedIn)})`);
    }
  }

  await send('Page.reload');
  await sleep(40000);

  // The risk notice sits under the accept button, well below the fold, so the
  // page is scrolled to the bottom rather than captured wherever it lands.
  await evaluate('window.scrollTo(0, document.body.scrollHeight)');
  await sleep(1500);
  await evaluate(`(() => {
    const nodes = [...document.querySelectorAll('div')].filter((el) =>
      el.children.length === 0 && /reservan/i.test(el.textContent || ''));
    if (nodes[0]) nodes[0].scrollIntoView({ block: 'center' });
  })()`);
  await sleep(2500);

  const text = await evaluate('document.body.innerText.replace(/\\n+/g, " | ")');
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot.error) throw new Error(shot.error.message);
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log(`pantalla: ${text}`);
  console.log(`captura: ${out}`);
} finally {
  for (const undo of restore.reverse()) {
    try {
      await undo();
    } catch {
      /* the browser is going away regardless */
    }
  }
  try {
    ws?.close();
  } catch {
    /* already closed */
  }
  try {
    process.kill(chrome.pid);
  } catch {
    /* already gone */
  }
  await sleep(1500);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      break;
    } catch {
      await sleep(700);
    }
  }
}
