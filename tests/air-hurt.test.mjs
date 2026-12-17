import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const level = { floorY: 150, minX: 0, maxX: 640, platforms: [{ x0: 230, x1: 300, y: 104 }] };

for (const copy of ['docs/play', 'skills/toon2d-runtime-animation/templates/starter']) {
  const root = new URL('../' + copy + '/', import.meta.url);
  const read = file => JSON.parse(readFileSync(new URL(file + '.json', root)));
  const { createCharacter, stepCharacter, worldFeet } = await import(new URL('engine/character.js', root));

  // The earlier hit fades out in flight. The later hit is still active at touchdown.
  for (const hit of [null, 15, 8, 20]) {
    test(copy + ' held jump ' + (hit ? 'hit on tick ' + hit : 'without a hit'), () => {
      const ch = createCharacter(read('rig'), read('expressions'), { x: 80, y: 150 });
      let landedAs;
      let fadedToFall = false;
      for (let tick = 1; tick <= 60; tick++) {
        stepCharacter(ch, { jump: true }, 1 / 60, level, tick === hit ? ['hurt'] : []);
        if (tick === hit) {
          assert.equal(ch.sm.state, 'hurt');
          assert.ok(ch.sm.fade && !ch.body.grounded);
        }
        if (tick === 22) {
          assert.equal(ch.body.y, 104);
          assert.equal(ch.sm.state, hit ? 'hurt' : 'jump');
        }
        if (hit && tick === hit + 7) {
          assert.ok(ch.pose.angles.spine < 0, 'hurt still recoils');
          assert.ok(ch.face.params.eyeShut > 0, 'hurt still reacts');
        }
        const feet = worldFeet(ch);
        assert.equal(feet.length, 2);
        if (!ch.body.grounded) {
          if (ch.sm.prev === 'hurt' && ch.sm.state === 'fall' && ch.sm.fade) fadedToFall = true;
          for (const foot of feet) {
            const at = foot.side + ' at tick ' + tick;
            assert.equal(foot.planted, false, at);
            assert.equal(ch.pose.feet[foot.side].planted, false, at);
            assert.equal(ch.feetState[foot.side].lock, null, at);
            assert.equal(ch.feetState[foot.side].step, null, at);
          }
        }
        if (ch.events.includes('land')) {
          landedAs = ch.sm.state;
          if (hit === 20) assert.ok(feet.every(f => f.planted), 'grounded hurt can plant');
        }
      }
      if (hit === 8) assert.ok(fadedToFall, 'expected an airborne hurt-to-fall crossfade');
      assert.equal(landedAs, hit === 20 ? 'hurt' : 'land');
      assert.ok(ch.body.grounded);
      for (const foot of worldFeet(ch)) {
        assert.ok(foot.planted && ch.feetState[foot.side].lock, 'feet replant after landing');
      }
    });
  }

  test(copy + ' walking off a ledge cancels a hurt correction step', () => {
    const ch = createCharacter(read('rig'), read('expressions'), { x: 251, y: 104 });
    for (let tick = 1; tick <= 30; tick++) {
      const correcting = Object.values(ch.feetState).some(f => f.step);
      stepCharacter(ch, { left: true }, 1 / 60, level, tick === 2 ? ['hurt'] : []);
      if (!ch.events.includes('walkoff')) continue;
      assert.ok(correcting, 'exercise an in-progress ground step');
      assert.equal(ch.sm.state, 'hurt');
      assert.equal(ch.body.grounded, false);
      for (const foot of worldFeet(ch)) {
        assert.equal(foot.planted, false);
        assert.equal(ch.feetState[foot.side].lock, null);
        assert.equal(ch.feetState[foot.side].step, null);
      }
      return;
    }
    assert.fail('expected to leave the platform');
  });
}
