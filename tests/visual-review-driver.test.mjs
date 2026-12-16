import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { followBox, record } from '../skills/toon2d-runtime-animation/scripts/lib/drive.mjs';
import { analyzeVisualReview } from '../skills/toon2d-runtime-animation/scripts/visual-review.mjs';
import { pose, recording, view } from './fixtures/visual-review.mjs';

function capture(scale, pixels) {
  const adapter = {
    setInput() {}, tick() {},
    state: () => ({ ...pose({ tick: 1 }), root: { x: 100, y: 90 } }),
    view: () => ({ ...view, s: scale, camX: 0, camY: 0 }),
    pixels,
  };
  const page = { eval: (src) => runInNewContext(src, { window: { __toon: adapter } }) };
  return record(page, [{ name: 'run', ticks: 1, every: 1 }]);
}

test('fractional scale requests whole pixels and matches the full-buffer fallback', async () => {
  const full = Buffer.alloc(view.W * view.H * 4);
  full.set([90, 80, 70, 255], (108 * view.W + 120) * 4);
  const r = await capture(1.2, () => ({ w: view.W, h: view.H, data: full.toString('base64') }));
  const frame = r.run.frames[0];
  const expected = { x: 77, y: 34, w: 86, h: 86 };
  assert.deepEqual({ ...frame.box }, expected);
  assert.deepEqual(followBox(frame.view, frame.root), expected);
  const index = (74 * expected.w + 43) * 4;
  assert.deepEqual([...frame.img.data.subarray(index, index + 4)], [90, 80, 70, 255]);
  const cropped = await capture(1.2, (_, box) => {
    assert.deepEqual({ ...box }, expected);
    return { ...box, data: Buffer.from(frame.img.data).toString('base64') };
  });
  assert.deepEqual(cropped.run.frames[0].img, frame.img);
});

test('a malformed full layer cannot become a valid zero-filled raster by cropping', async () => {
  for (const bytes of [0, view.W * view.H * 4 - 1, view.W * view.H * 4 + 1]) {
    await assert.rejects(capture(1, () => ({
      w: view.W, h: view.H, data: Buffer.alloc(bytes).toString('base64'),
    })), /RGBA/);
  }
});

test('fractional per-frame buffer or display scale is reported and shown in evidence', () => {
  for (const scale of [{ s: 1.2 }, { k: 1.5 }]) {
    const rec = recording();
    rec.run.frames[27].view = { ...view, ...scale };
    const grid = analyzeVisualReview(rec, view).signals.find((s) => s.id === 'pixel_grid');
    assert.equal(grid.status, 'warn');
    assert.equal(grid.metrics.integer_scales, false);
    assert.ok(grid.evidence.some((e) => e.segment === 'run' && e.tick === 27));
  }
});

test('a joint absent throughout the run cannot hide behind a different moving limb', () => {
  const rec = recording();
  for (const state of rec.run.states) state.joints[2].name = 'armLB';
  const report = analyzeVisualReview(rec, view);
  for (const id of ['spacing', 'jitter']) {
    const s = report.signals.find((item) => item.id === id);
    assert.equal(s.status, 'warn');
    assert.equal(s.metrics.complete, false);
  }
});
