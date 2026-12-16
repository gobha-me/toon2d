// Minimal Chrome DevTools Protocol driver. Zero deps: uses Node >= 22 global WebSocket + fetch.
// launch() finds Chrome/Chromium (CHROME_PATH, system, or a Playwright cache), starts it headless and
// returns a page session with eval(), screenshot(), close(). Console errors are collected in page.errors.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findChrome() {
  // Any Chromium-based browser that speaks CDP works (Chrome, Chromium, Edge, Brave, headless shell).
  const fixed = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/snap/bin/chromium', '/opt/google/chrome/chrome', '/usr/bin/microsoft-edge', '/opt/brave.com/brave/brave', '/usr/bin/brave-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  for (const p of fixed) if (p && existsSync(p)) return p;
  const pw = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), '.cache/ms-playwright');
  if (existsSync(pw)) {
    const dirs = readdirSync(pw).filter((d) => d.startsWith('chromium')).sort().reverse();
    for (const d of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-headless-shell-linux64/chrome-headless-shell']) {
        const p = join(pw, d, sub);
        if (existsSync(p)) return p;
      }
    }
  }
  throw new Error('No Chrome/Chromium found. Set CHROME_PATH.');
}

export async function launch({ width = 1280, height = 720 } = {}) {
  const exe = findChrome();
  const profile = mkdtempSync(join(tmpdir(), 'toon2d-cdp-'));
  let proc;
  let ws;
  let closing;
  const close = () => (closing ??= closeChrome(proc, profile, ws));
  try {
    proc = spawn(exe, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', `--window-size=${width},${height}`,
      '--force-device-scale-factor=1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
    let spawnError;
    proc.on('error', (error) => { spawnError = error; });
    const portFile = join(profile, 'DevToolsActivePort');
    let port = null;
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(100);
      if (spawnError) throw spawnError;
      if (proc.exitCode !== null || proc.signalCode !== null) {
        throw new Error(`Chrome exited before opening a DevTools port (${proc.signalCode ?? `exit code ${proc.exitCode}`})`);
      }
      if (existsSync(portFile)) port = readFileSync(portFile, 'utf8').split('\n')[0].trim() || null;
    }
    if (!port) throw new Error('Chrome did not open a DevTools port');
    let target = null;
    for (let i = 0; i < 50 && !target; i++) {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
      if (!target) await sleep(100);
    }
    if (!target) throw new Error('Chrome did not expose a DevTools page target');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    return await openPage(ws, width, height, close);
  } catch (error) {
    try { await close(); } catch { /* preserve startup error */ }
    throw error;
  }
}

async function openPage(ws, width, height, close) {
  const waiting = new Map();
  let disconnected;
  await new Promise((ok, bad) => {
    const disconnect = (reason) => {
      if (disconnected) return;
      disconnected = new Error(`DevTools connection ${reason}`);
      bad(disconnected);
      for (const request of waiting.values()) request.bad(disconnected);
      waiting.clear();
    };
    ws.onopen = ok;
    ws.onerror = () => disconnect('failed');
    ws.onclose = () => disconnect('closed');
  });
  let id = 0;
  const listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) {
      const { ok, bad } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) bad(new Error(msg.error.message));
      else ok(msg.result);
    } else if (msg.method) for (const l of listeners) l(msg);
  };
  const send = (method, params = {}) => new Promise((ok, bad) => {
    if (disconnected) throw disconnected;
    const i = ++id;
    ws.send(JSON.stringify({ id: i, method, params }));
    waiting.set(i, { ok, bad });
  });
  const page = { errors: [], send, close };
  listeners.push((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') page.errors.push(`exception: ${msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text}`);
    if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'assert')) {
      page.errors.push(`console.${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') page.errors.push(`log: ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  page.goto = async (url) => {
    await send('Page.navigate', { url });
    for (let i = 0; i < 150; i++) {
      await sleep(100);
      const r = await page.eval('window.__toonReady === true || (window.__toon && typeof window.__toon.tick === "function")').catch(() => false);
      if (r) return true;
    }
    return false;
  };
  /** Evaluate an expression (string) in the page; awaits promises; returns the JSON value. */
  page.eval = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  /** PNG screenshot (Buffer) of a clip {x,y,width,height} in CSS px, or the viewport. */
  page.screenshot = async (clip) => {
    const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}), captureBeyondViewport: false });
    return Buffer.from(r.data, 'base64');
  };
  return page;
}

async function closeChrome(proc, profile, ws) {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  if (proc?.pid) {
    if (proc.exitCode === null && proc.signalCode === null) {
      const exited = once(proc, 'exit', { signal: AbortSignal.timeout(2000) }).catch(() => {});
      try {
        proc.kill('SIGKILL');
        await exited;
      } catch (error) {
        console.warn(`[cdp] could not stop Chrome: ${error.code || error.message}`);
      }
    }
    // Chrome's child processes can still be writing to the profile.
    await sleep(150);
  }
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  } catch (e) {
    console.warn(`[cdp] could not remove temp profile ${profile}: ${e.code || e.message}`);
  }
}
