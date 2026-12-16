import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { launch } from '../skills/toon2d-runtime-animation/scripts/lib/cdp.mjs';

// A real local WebSocket peer drops the first request. Keep the child alive
// until launch() has stopped it so profile removal cannot hide a process leak.
const browser = `#!/usr/bin/env node
const { createHash } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const profile = process.argv.find(a => a.startsWith('--user-data-dir=')).split('=')[1];
const server = createServer((req, res) => {
  res.end(JSON.stringify([{type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:' + server.address().port}]));
});
server.on('upgrade', (req, socket) => {
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(['HTTP/1.1 101 Switching Protocols', 'Connection: Upgrade', 'Upgrade: websocket',
    'Sec-WebSocket-Accept: ' + accept, '', ''].join('\\r\\n'));
  socket.once('data', () => {
    writeFileSync(join(__dirname, 'requested'), 'yes');
    socket.end(Buffer.from([0x88, 0]));
  });
});
server.listen(0, '127.0.0.1', () => {
  writeFileSync(join(__dirname, 'info'), JSON.stringify({pid:process.pid, profile}));
  writeFileSync(join(profile, 'DevToolsActivePort'), String(server.address().port));
});
setTimeout(() => process.exit(1), 15000);
`;

function stopFixture(root) {
  const info = join(root, 'info');
  if (!existsSync(info)) return;
  const { pid } = JSON.parse(readFileSync(info));
  try { process.kill(pid, 'SIGKILL'); } catch (err) { if (err.code !== 'ESRCH') throw err; }
}

test('a browser without a port cannot keep the calling Node process or profile alive', () => {
  const root = mkdtempSync(join(tmpdir(), 'cdp-no-port-'));
  const path = join(root, 'browser.cjs');
  const info = join(root, 'info');
  const launcher = new URL('../skills/toon2d-runtime-animation/scripts/lib/cdp.mjs', import.meta.url);
  let reaped = false;
  try {
    writeFileSync(path, `#!/usr/bin/env node
const profile = process.argv.find(a => a.startsWith('--user-data-dir=')).split('=')[1];
require('node:fs').writeFileSync(require('node:path').join(__dirname, 'info'), JSON.stringify({pid:process.pid, profile}));
setTimeout(() => process.exit(1), 45000);
`, { mode: 0o755 });
    // No process.exit in the caller. A retained browser handle will prevent
    // natural termination and the outer deadline will fail the test.
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { launch } from '${launcher.href}';
      try { await launch(); } catch (error) {
        console.error(error.message);
        process.exitCode = 11;
      }
    `], { env: { ...process.env, CHROME_PATH: path, TMPDIR: root }, encoding: 'utf8', timeout: 25000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status, 11, result.stderr);
    assert.equal(result.stderr.trim(), 'Chrome did not open a DevTools port');
    const { pid, profile } = JSON.parse(readFileSync(info));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    reaped = true;
    assert.equal(existsSync(profile), false);
  } finally {
    if (!reaped) stopFixture(root);
    rmSync(root, { recursive: true, force: true });
  }
});

test('disconnect during the first CDP command rejects startup and cleans the child and profile', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cdp-test-'));
  const path = join(root, 'browser.cjs');
  const previous = process.env.CHROME_PATH;
  const previousTemp = process.env.TMPDIR;
  let reaped = false;
  let timer;
  try {
    writeFileSync(path, browser, { mode: 0o755 });
    process.env.CHROME_PATH = path;
    process.env.TMPDIR = root;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('startup hung after socket close')), 5000);
    });
    await assert.rejects(Promise.race([launch(), deadline]), /DevTools connection (closed|failed)/);
    assert.ok(existsSync(join(root, 'requested')));
    const { pid, profile } = JSON.parse(readFileSync(join(root, 'info')));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    reaped = true;
    assert.equal(existsSync(profile), false);
  } finally {
    clearTimeout(timer);
    if (previous === undefined) delete process.env.CHROME_PATH;
    else process.env.CHROME_PATH = previous;
    if (previousTemp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previousTemp;
    if (!reaped) stopFixture(root);
    rmSync(root, { recursive: true, force: true });
  }
});
