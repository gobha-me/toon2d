import assert from 'node:assert/strict';
import test from 'node:test';
import { hash } from '../skills/toon2d-runtime-animation/scripts/lib/img.mjs';
import { analyzeVisualReview } from '../skills/toon2d-runtime-animation/scripts/visual-review.mjs';
import { image, pose, recording, view } from './fixtures/visual-review.mjs';

const signal = (rec, id) => analyzeVisualReview(rec, view).signals.find((s) => s.id === id);

test('a dense sequence of frame indices cannot mask missing, duplicated or skipped runtime ticks', () => {
  for (const tick of [undefined, 18, 19.5, 20]) {
    const rec = recording();
    rec.run.states[19].tick = tick;
    assert.throws(() => analyzeVisualReview(rec, view), /run.*tick/);
  }
  const rec = recording();
  rec.stop.states.forEach((s) => { s.tick += 400; });
  assert.equal(analyzeVisualReview(rec, view).warning_count, 0);
});

test('silhouettes touching any viewport edge inside a padded crop are clipped', () => {
  // The clear fixture spans [18,45] by [5,54]. Crops that contain a
  // transparent border between the silhouette and viewport still pass.
  const rec = recording();
  const f = rec.run.frames[23];
  f.view = { ...view, W: 200, H: 100 };
  for (const [x, y, count] of [[-17, -4, 0], [-18, 0, 1], [154, 0, 1], [0, -5, 1], [0, 45, 1], [153, 44, 0]]) {
    f.box = { x, y, w: 72, h: 72 };
    const s = signal(rec, 'silhouette');
    assert.equal(s.metrics.clipped_frames, count, JSON.stringify(f.box));
    if (count) assert.deepEqual(s.evidence[0], { segment: 'run', tick: 23 });
  }
});

test('a brief burst of reversals cannot be diluted by stationary samples', () => {
  const rec = recording();
  for (const [i, s] of rec.run.states.entries()) {
    s.joints[2].ey = s.root.y - 55 + (i >= 13 && i <= 18 && i % 2 ? 2 : 0);
  }
  const j = signal(rec, 'jitter');
  assert.equal(j.status, 'warn');
  assert.equal(j.metrics.reversal_fraction, 1);
  assert.equal(j.metrics.samples, 5);
  assert.equal(j.metrics.worst_joint_samples, 5);
  assert.equal(j.metrics.worst_joint, 'armLF');
  assert.deepEqual(j.evidence.slice(0, 3).map((e) => e.tick), [12, 13, 14]);
});

test('the stop evidence includes the precise sample responsible for a settling warning', () => {
  const rec = recording();
  rec.stop.states[42] = pose({ tick: 42, pitch: 7 });
  const s = signal(rec, 'overshoot');
  assert.equal(s.status, 'warn');
  assert.equal(s.metrics.tail_range_degrees, 5.6);
  assert.ok(s.evidence.some((e) => e.segment === 'stop' && e.tick === 42));
});

test('a matching 32-bit fingerprint cannot turn alternating rasters into one long hold', () => {
  const a = image(), b = image();
  const offset = (29 * a.w + 28) * 4;
  a.data.set([117, 201, 0, 255, 23, 27, 253, 255], offset);
  b.data.set([197, 109, 1, 255, 103, 149, 202, 255], offset);
  assert.notDeepEqual(a.data, b.data);
  assert.equal(hash(a), hash(b));
  const rec = recording();
  for (const f of rec.run.frames) f.img = f.i % 2 ? a : b;
  const s = signal(rec, 'holds');
  assert.equal(s.status, 'pass');
  assert.equal(s.metrics.pose_runs, 60);
  assert.equal(s.metrics.max_hold_ticks, 1);
});
