/**
 * Screenshots every onboarding slide, for checking the copy in place.
 *
 * The slides are reached by clicking the real button rather than by poking state
 * from outside, so what gets captured is what a first-time user actually sees —
 * including whether a line fits or gets clipped, which is the whole reason for
 * looking.
 *
 * Chrome is driven over the debugging protocol directly instead of through a
 * library, for the same reason `scripts/shot.mjs` does: a dev tool should not add
 * a dependency to the app's tree. The browser profile goes on disk under
 * `~/.cache` rather than in `/tmp`, which is a small tmpfs where Chrome starts
 * and then silently does nothing.
 *
 * Usage: node scripts/onboarding-shots.mjs [outDir]
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.SHOT_BASE || 'http://localhost:8081';
const OUT = process.argv[2] || '/tmp/opencode';
const PROFILE_ROOT = join(process.env.HOME || '', '.cache/challex-shots');
const PORT = 9357;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
mkdirSync(PROFILE_ROOT, { recursive: true });
const profile = mkdtempSync(join(PROFILE_ROOT, 'onb-'));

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
    '--window-size=390,844',
    'about:blank',
  ],
  { stdio: 'ignore', detached: true },
);
chrome.unref();

let ws;
const restore = [];

try {
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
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
  const target = targets.find((entry) => entry.type === 'page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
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

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      id += 1;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression) => {
    const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return answer.result?.result?.value;
  };

  const goto = async (url) => {
    await send('Page.navigate', { url });
    await sleep(9000);
  };

  await send('Page.enable');
  await send('Runtime.enable');

  await goto(`${BASE}/`);

  // Remember whatever the gate was, so this script cannot quietly change what the
  // next person to open the app sees.
  const seenKey = await evaluate(
    "Object.keys(localStorage).find((k) => k.toLowerCase().includes('seen')) || null",
  );
  const seenValue = seenKey ? await evaluate(`localStorage.getItem(${JSON.stringify(seenKey)})`) : null;
  restore.push(async () => {
    if (seenKey) await evaluate(`localStorage.setItem(${JSON.stringify(seenKey)}, ${JSON.stringify(seenValue)})`);
    else await evaluate(
      "(() => { const k = Object.keys(localStorage).find((k) => k.toLowerCase().includes('seen')); if (k) localStorage.removeItem(k); })()",
    );
  });

  const onOnboarding = await evaluate(
    "document.body.innerText.toUpperCase().includes('SALTAR')",
  );
  if (!onOnboarding) {
    // The gate is already behind us, so the slides are only reachable by undoing it.
    await evaluate(`localStorage.setItem(${JSON.stringify(seenKey)}, 'false')`);
    await goto(`${BASE}/`);
  }

  // The walk stops when the "Siguiente" button is gone, which is how the last
  // slide is recognised: it says "Empezar" instead, and it is also the one slide
  // with no "Saltar" in the corner. Keying off "Saltar" cut the run one slide
  // short and quietly lost the one with the gift in it.
  const clickNext = `(() => {
    const button = [...document.querySelectorAll('div,span')]
      .filter((el) => el.textContent.trim().toUpperCase() === 'SIGUIENTE')
      .pop();
    if (!button) return false;
    button.click();
    return true;
  })()`;

  const slides = [];
  for (let index = 0; index < 8; index += 1) {
    const text = await evaluate('document.body.innerText.replace(/\\n+/g, " | ")');
    if (!text) break;

    const file = join(OUT, `onboarding-${index + 1}.png`);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
    slides.push({ index: index + 1, file, text });

    if (!(await evaluate(clickNext))) break;
    await sleep(1500);
  }

  for (const slide of slides) console.log(`slide ${slide.index}: ${slide.text}`);
  console.log(`capturas: ${slides.length} en ${OUT}`);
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
  // Chrome flushes its profile as it exits, so deleting it straight away races the
  // write and leaves a directory behind. It is a scratch directory in a cache, but
  // a leftover one per run eventually becomes a pile.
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
