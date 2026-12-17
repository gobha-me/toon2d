import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const dt = 1 / 60;
const level = { floorY: 100, platforms: [] };
const degrees = 180 / Math.PI;
const copies = ['docs/play', 'skills/toon2d-runtime-animation/templates/starter'];

for (const copy of copies) {
  const root = new URL('../' + copy + '/', import.meta.url);
  const read = file => JSON.parse(readFileSync(new URL(file + '.json', root)));
  const { createCharacter, stepCharacter, worldJoints } = await import(new URL('engine/character.js', root));
  const { createOverlap, stepOverlap, faceYaw } = await import(new URL('engine/antipuppet.js', root));
  const { drawPixelFace } = await import(new URL('engine/face-pixel.js', root));
  const rig = read('rig');
  const start = () => createCharacter(rig, read('expressions'), { x: 150, y: 100 });

  test(copy + ' keeps head and chest ahead of hips when gaining speed', () => {
    for (const facing of [-1, 1]) {
      const ch = start();
      ch.facing = facing;
      stepCharacter(ch, {}, dt, level);
      for (let tick = 1; tick <= 24; tick++) {
        stepCharacter(ch, { right: facing === 1, left: facing === -1 }, dt, level);
        const joints = worldJoints(ch);
        const hip = joints.find(j => j.name === 'hip');
        const spine = joints.find(j => j.name === 'spine');
        const head = joints.find(j => j.name === 'head');
        if (tick < 6) continue; // Allow the idle-to-run crossfade.
        assert.equal(ch.sm.state, 'run');
        assert.ok((spine.ex - hip.x) * facing > 0, 'backward chest at tick ' + tick);
        assert.ok(((head.x + head.ex) / 2 - hip.x) * facing > 0, 'backward head at tick ' + tick);
      }
    }
  });

  test(copy + ' preserves secondary motion without overwhelming the running pose', () => {
    // The fast platformer accelerates for seven ticks, then cruises at 264 px/s.
    for (const sign of [-1, 1]) {
      let o = createOverlap();
      let peak = 0;
      for (let i = 0; i < 60; i++) {
        const a = i < 6 ? 2450 : i === 6 ? 1140 : 0;
        o = stepOverlap(o, a * sign, 0, dt);
        peak = Math.max(peak, -sign * o.spine.x * degrees);
        assert.ok(Math.abs(o.spine.x * degrees) < 6, 'spine lag exceeds the launch lean');
        assert.ok(Math.abs(o.head.x * degrees) < 9, 'head rotates away from the path');
        assert.ok(Math.abs(o.arms.x * degrees) < 32, 'arm lag overwhelms arm swing');
        if (i === 6) assert.ok(o.arms.x * sign > 0 && o.head.x * sign < 0);
      }
      assert.ok(peak > 0.5, 'lag should still be visible');
      assert.ok(Math.abs(o.spine.x * degrees) < 0.2, 'lag should settle at constant speed');
    }
  });

  test(copy + ' shows a profile when running and keeps the blink and turn', () => {
    const ch = start();
    stepCharacter(ch, {}, dt, level);
    function eyeCount() {
      // A wide-open normal eye gets one white glint. Count the actual pixel draws.
      let count = 0;
      const ctx = { fillRect() { if (this.fillStyle === rig.palette.white) count++; } };
      drawPixelFace(ctx, (x, y) => ({ x, y }), ch.face.params, rig.palette, ch.yaw);
      return count;
    }
    assert.equal(eyeCount(), 2);
    for (let i = 0; i < 24; i++) stepCharacter(ch, { right: true }, dt, level);
    assert.ok(ch.yaw > 0, 'yaw should face the path');
    assert.equal(eyeCount(), 1, 'do not expose the far eye during a sprint');
    ch.face.params.eyeShut = 1;
    assert.equal(eyeCount(), 0);
    assert.ok(faceYaw(1, 1) < 0, 'a genuine turn still leads the torso');
  });
}
