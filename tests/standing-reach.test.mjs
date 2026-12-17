import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateRig } from '../skills/toon2d-runtime-animation/scripts/validate-rig.mjs';

const floorY = 150;
const level = { floorY, platforms: [] };
const names = {
  F: /\b(?:F|front|near leg|leg[UL]?F)\b/i,
  B: /\b(?:B|back|far leg|leg[UL]?B)\b/i,
};

function leg(rig, side, upper, lower) {
  const bone = name => rig.bones.find(b => b.name === name);
  bone('legU' + side).len = upper;
  const shin = bone('legL' + side);
  shin.len = lower;
  shin.at[0] = upper;
}

const cases = [
  { name: 'stock' },
  { name: 'shorter legs derive a lower standing height', legs: { F: [7, 7], B: [7, 7] } },
  { name: 'reachable custom ankle and stance', body: { hipY: -22, ankleY: -5, stanceW: 6 } },
  { name: 'unreachable standing hip', body: { hipY: -200 }, misses: 'FB' },
  // The front and back targets have different horizontal offsets from their hip sockets.
  { name: 'wider but still reachable stance', body: { stanceW: 7 } },
  { name: 'wide stance misses only in front', body: { stanceW: 8 }, misses: 'F' },
  { name: 'shorter back leg uses its own reach', legs: { B: [9, 9] }, misses: 'B' },
  { name: 'raised front socket', frontAt: [1, -2], misses: 'F' },
  // The unequal front segments cannot fold enough to meet a very close target.
  { name: 'inside the minimum reach', legs: { F: [12, 8] },
    body: { hipY: -10, ankleY: -7, stanceW: 2 }, misses: 'F' },
];

for (const copy of ['docs/play', 'skills/toon2d-runtime-animation/templates/starter']) {
  const root = new URL('../' + copy + '/', import.meta.url);
  const read = file => JSON.parse(readFileSync(new URL(file + '.json', root), 'utf8'));
  const { createCharacter, stepCharacter, worldFeet } = await import(new URL('engine/character.js', root));

  for (const { name, body, legs, frontAt, misses = '' } of cases) {
    test(copy + ' standing reach: ' + name, () => {
      const rig = read('rig');
      if (body) rig.body = { ...body };
      for (const [side, [upper, lower]] of Object.entries(legs ?? {})) leg(rig, side, upper, lower);
      if (frontAt) rig.bones.find(b => b.name === 'legUF').at = [...frontAt];

      // Ask the shipped solver where both ankles end up. Disable breathing for a neutral pose.
      const ch = createCharacter(structuredClone(rig), read('expressions'), {
        x: 80, y: floorY, flags: { ap: false },
      });
      stepCharacter(ch, {}, 1 / 60, level);
      const feet = worldFeet(ch);
      assert.deepEqual(feet.map(f => f.side).sort(), ['B', 'F']);
      for (const foot of feet) {
        const expected = !misses.includes(foot.side);
        assert.equal(foot.planted, true);
        assert.equal(foot.reach, expected, 'runtime reach ' + foot.side);
        assert.equal(Math.abs(foot.y - (floorY + (body?.ankleY ?? -2))) < 1e-7, expected);
      }

      const { errors } = validateRig(rig, { contract: true, baseDir: fileURLToPath(root) });
      if (!misses) {
        assert.deepEqual(errors, []);
        return;
      }
      assert.ok(errors.length, 'validator accepted an unreachable idle pose');
      for (const { side, reach } of feet) {
        const messages = errors.filter(message => names[side].test(message));
        assert.equal(messages.length > 0, !reach, 'wrong leg in ' + errors.join('; '));
        if (reach) continue;

        // Accept coordinates or measured reach, allowing for rounded diagnostic values.
        const hip = ch.local['legU' + side];
        const foot = ch.pose.feet[side];
        const distance = Math.hypot(foot.x - hip.x, foot.y - hip.y);
        const values = messages.join(' ').match(/-?\d+(?:\.\d+)?/g) ?? [];
        const mentions = n => values.some(value => Math.abs(Number(value) - n) <= (value.includes('.') ? 0.051 : 0.5));
        assert.ok(mentions(distance) || (mentions(hip.y) && mentions(foot.y)),
          'expected the measured distance or effective hip and ankle in ' + messages.join('; '));
      }
    });
  }
}
