import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

const engines = {
  'docs/play': new URL('../docs/play/', import.meta.url),
  'portable starter': new URL('../skills/toon2d-runtime-animation/templates/starter/', import.meta.url),
};
const level = { floorY: 100, platforms: [] };
const dt = 1 / 60;
const ticks = 110;
const fixtures = {
  short: { legSegment: 7, runFrom: 10, runUntil: 62 },
  tall: {
    legSegment: 15, runFrom: 27, runUntil: 83,
    // Deliberately not the values implied by 30px legs.
    body: { hipY: -25, ankleY: -5, stride: 9.5, lift: 7.25, stanceW: 5 },
  },
  stock: { runFrom: 16, runUntil: 70 },
};

function rigFor(stock, { legSegment, body }) {
  const rig = structuredClone(stock);
  if (legSegment !== undefined) {
    for (const bone of rig.bones) {
      if (bone.name.startsWith('leg')) bone.len = legSegment;
      if (bone.name.startsWith('legL')) bone.at[0] = legSegment;
    }
  }
  if (body) rig.body = { ...body };
  return rig;
}

function close(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${label}: expected ${expected}, got ${actual}`);
}

function hip({ joints }) {
  return joints.find(({ name }) => name === 'hip');
}

for (const [label, path] of Object.entries(engines)) {
  const { createCharacter, stepCharacter, worldFeet, worldJoints } =
    await import(new URL('engine/character.js', path));
  const stock = JSON.parse(readFileSync(new URL('rig.json', path), 'utf8'));
  const expressions = JSON.parse(readFileSync(new URL('expressions.json', path), 'utf8'));

  function make(name) {
    return createCharacter(rigFor(stock, fixtures[name]), expressions, {
      y: level.floorY, seed: 47, flags: { ap: false },
    });
  }

  function tick(ch, name, i) {
    const { runFrom, runUntil } = fixtures[name];
    stepCharacter(ch, { right: i >= runFrom && i < runUntil }, dt, level);
    return { joints: worldJoints(ch), feet: worldFeet(ch) };
  }

  function alone(name) {
    const ch = make(name);
    return Array.from({ length: ticks }, (_, i) => tick(ch, name, i));
  }

  test(`${label}: isolated rigs honor derived proportions, custom hip/ankle and stock defaults`, () => {
    const expected = {
      short: { hipY: -14.95, ankleY: -2 },
      tall: { hipY: -25, ankleY: -5 },
      stock: { hipY: -20.5, ankleY: -2 },
    };
    for (const [name, { hipY, ankleY }] of Object.entries(expected)) {
      const frames = alone(name);
      close(hip(frames[0]).y, level.floorY + hipY, `${name} standing hip`);
      for (const foot of frames[0].feet) {
        assert.ok(foot.planted, `${name} standing foot ${foot.side} must be planted`);
        close(foot.y, level.floorY + ankleY, `${name} standing ankle ${foot.side}`);
      }
      assert.ok(hip(frames.at(-1)).x > hip(frames[0]).x + 30, `${name} must actually run`);
      assert.ok(frames.some(({ feet }) => feet.some(({ planted }) => !planted)),
        `${name} must cycle through swing`);
      close(hip(frames.at(-1)).y, level.floorY + hipY, `${name} returns to idle`);
    }
  });

  for (const order of [['short', 'tall'], ['tall', 'short'], ['stock', 'tall'], ['tall', 'stock']]) {
    const [first, second] = order;
    test(`${label}: ${first} then ${second} match solo poses while interleaved`, () => {
      // Run each control to completion alone, never creating another rig during its trace.
      const expected = Object.fromEntries(order.map((name) => [name, alone(name)]));
      const characters = Object.fromEntries(order.map((name) => [name, make(name)]));
      const mismatches = new Map();
      for (let i = 0; i < ticks; i++) {
        // Alternate scheduling order, with different run/idle timing for each rig.
        for (const name of i % 2 ? [second, first] : order) {
          const actual = tick(characters[name], name, i);
          const { runFrom, runUntil } = fixtures[name];
          const input = i >= runFrom && i < runUntil ? 'run' : 'idle';
          for (const part of ['joints', 'feet']) {
            const key = `${name}/${input}/${part}`;
            const want = expected[name][i][part];
            const got = actual[part];
            if (mismatches.has(key) || isDeepStrictEqual(got, want)) continue;
            const index = got.findIndex((value, j) => !isDeepStrictEqual(value, want[j]));
            mismatches.set(key, {
              pose: key, tick: i, expected: want[index] ?? want, actual: got[index] ?? got,
            });
          }
        }
      }
      assert.equal(mismatches.size, 0, JSON.stringify([...mismatches.values()], null, 2));
    });
  }
}
