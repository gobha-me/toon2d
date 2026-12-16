import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const skill = new URL('../skills/toon2d-runtime-animation/', import.meta.url);
const scorer = new URL('scripts/score.mjs', skill);
const starter = fileURLToPath(new URL('templates/starter/', skill));

function installHarness(variant, registerHooks, createContext, runInContext) {
  const required = ['hip', 'spine', 'head', 'armUF', 'armLF', 'armUB', 'armLB', 'legUF', 'legLF', 'legUB', 'legLB'];
  const jointPool = required.map((name) => ({ name, x: 48, y: 54, ex: 48, ey: 54 }));
  const reusedJoints = [];
  const expressions = ['neutral', 'grin', 'sad', 'angry'];
  const phases = [[360, 'idle'], [510, 'run'], [516, 'turn'], [555, 'idle'], [584, 'jump'], [590, 'land'], [Infinity, 'idle']];
  let tick = 0;
  let expression = 'neutral';
  let ap = true;
  const harness = {
    manual() {},
    reset({ flags } = {}) {
      tick = 0;
      expression = 'neutral';
      ap = flags?.ap ?? true;
      return this.state();
    },
    setFlags() {},
    setInput() {},
    tick(n) { tick += n; },
    view() { return { mode: 'smooth', W: 48, H: 48, s: 0.5, k: 1, camX: 0, camY: 0 }; },
    state() {
      let names = required;
      if (variant === 'head-only') names = ['head'];
      if (variant === 'later-missing' && tick === 362) names = required.filter((name) => name !== 'armLF');
      if (variant === 'repeated' && tick === 513) names = [...required, 'legLB'];
      if (variant === 'extra') names = [...required, 'tail'];
      let joints;
      if (variant === 'reused') {
        reusedJoints.length = 0;
        // The last run tick is unsampled. Its coordinates are outside the raster crop.
        const x = tick === 510 ? 88 : 48;
        for (const joint of jointPool) {
          joint.x = joint.ex = x;
          // Omit legLB for one tick between run raster samples, then restore it.
          if (tick !== 362 || joint.name !== 'legLB') reusedJoints.push(joint);
        }
        joints = reusedJoints;
      } else {
        joints = names.map((name) => ({ name, x: 48, y: 54, ex: 48, ey: 54 }));
      }
      const [, state] = phases.find(([end]) => tick <= end);
      const eyeOpenL = tick === 30 ? 0 : expression === 'neutral' ? 1 : 0.2;
      return {
        tick, state, facing: tick <= 516 ? 1 : -1,
        root: { x: 48, y: 62 }, feet: [{ side: 'F', x: 48, y: 62, planted: true }],
        joints,
        face: { eyeOpenL, browL: eyeOpenL, mouthOpen: eyeOpenL }, blink: 0,
      };
    },
    expressions() { return expressions; },
    setExpression(name) { expression = name ?? 'neutral'; },
    pixels(_layer, { w = 48, h = 48 } = {}) {
      const red = 40 * expressions.indexOf(expression) + 12 * (tick % 5) + (ap ? 25 : 0);
      const data = Buffer.alloc(w * h * 4, Buffer.from([red, tick % 251, 0, 255])).toString('base64');
      return { w, h, data };
    },
  };
  const context = createContext({ window: { __toon: harness } });
  globalThis.launchScorerTestPage = async () => ({
    errors: [],
    async goto() { return true; },
    async eval(source) { return JSON.parse(JSON.stringify(runInContext(source, context) ?? null)); },
    async close() {},
  });
  const modules = {
    './cdp.mjs': 'export const launch = globalThis.launchScorerTestPage;',
    './serve.mjs': 'export function startServer() { return { url: "http://scorer.test/", close() {} }; }',
  };
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/scripts/lib/drive.mjs') && Object.hasOwn(modules, specifier)) {
        return { url: 'data:text/javascript,' + encodeURIComponent(modules[specifier]), shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
}

async function runScorer(variant) {
  // Keep the real CLI, recorder and raster checks. Replace only the browser and HTTP session.
  const preload = `
    import { registerHooks } from 'node:module';
    import { createContext, runInContext } from 'node:vm';
    (${installHarness})(${JSON.stringify(variant)}, registerHooks, createContext, runInContext);
  `;
  const worker = new Worker(scorer, {
    argv: [starter, '--json'],
    execArgv: ['--import', 'data:text/javascript,' + encodeURIComponent(preload)],
    stdout: true,
    stderr: true,
  });
  let stdout = '';
  let stderr = '';
  worker.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  worker.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const [status] = await once(worker, 'exit');
  assert.equal(stderr, '');
  const summary = stdout.trimEnd().lastIndexOf('\n');
  return { status, report: JSON.parse(stdout.slice(0, summary)) };
}

for (const [label, variant, detail] of [
  ['head-only inventory', 'head-only', /idle tick 1: missing hip, spine, armUF, armLF, armUB, armLB, legUF, legLF, legUB, legLB\b/],
  ['joint missing at a later tick between raster samples', 'later-missing', /run tick 362: missing armLF\b/],
  ['repeated required joint at a later frame', 'repeated', /turn tick 513: duplicate legLB\b/],
]) {
  test(`score CLI rejects ${label}`, async () => {
    const { status, report } = await runScorer(variant);
    assert.equal(report.metrics.gaps.jointCover, 1);
    assert.equal(status, 1, `score exited ${status}; ${report.passed}/${report.total} checks passed`);
    assert.equal(report.pass, false);
    const failures = report.checks.filter((check) => check.required && !check.pass);
    assert.equal(failures.length, 1, JSON.stringify(failures));
    assert.equal(failures[0].id, 'contract.joint_inventory');
    assert.match(failures[0].detail, detail);
  });
}

test('score CLI accepts the complete required inventory plus an optional joint', async () => {
  const { status, report } = await runScorer('extra');
  assert.equal(status, 0, JSON.stringify(report.checks.filter((check) => !check.pass)));
  assert.equal(report.pass, true);
  assert.ok(report.metrics.idle.distinct >= 0.3);
  assert.equal(report.metrics.gaps.jointCover, 1);
});

test('score CLI uses per-tick joints when the harness reuses its array and entries', async () => {
  const { status, report } = await runScorer('reused');
  assert.equal(status, 1);
  assert.equal(report.pass, false);
  const failures = report.checks.filter((check) => check.required && !check.pass);
  assert.deepEqual(failures, [{
    id: 'contract.joint_inventory', pass: false, required: true, detail: 'run tick 362: missing legLB',
  }]);
  assert.equal(report.metrics.gaps.jointCover, 1);
  assert.equal(report.passed, 13);
  assert.equal(report.total, 14);
});
