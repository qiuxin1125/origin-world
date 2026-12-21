import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Group, Vector3, Float32BufferAttribute } from '../dist/vendor/three/three.module.js';
import { drape, fitShoes, soleContours } from '../dist/js/spatial/costume.js';
import { createPerformance, express, handTargets } from '../dist/js/spatial/acting.js';
import { createGait } from '../dist/js/spatial/gait.js';
import { faceAtRest, walkPath } from '../dist/js/spatial/locomotion.js';

const sides = ['left', 'right'];
const rigs = [
  ['garden-muse', 1.001],
  ['shore-wanderer', 1.008],
  ['letter-keeper', 1.218],
];

// Read the deployed VRM files' joint offsets directly, without a WebGL context.
// All three rigs have axis-aligned leg bones. Recreate the VRM 0 root correction.
function rig(model, size, soles, originY = 0) {
  const bytes = readFileSync(new URL('../dist/assets/models/' + model + '.vrm', import.meta.url));
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const scene = new Group(),
    group = new Group(),
    nodes = {};
  group.add(scene);
  scene.rotation.y = Math.PI;
  scene.scale.setScalar(size);
  scene.position.y = originY;
  const position = (k) => nodes[k].getWorldPosition(new Vector3());
  function add(name, parent) {
    const entry = gltf.extensions.VRM.humanoid.humanBones.find((b) => b.bone === name);
    const bone = gltf.nodes[entry.node];
    assert.deepEqual(bone.rotation, [0, 0, 0, 1]);
    const node = new Group();
    nodes[name] = node;
    node.position.fromArray(bone.translation);
    parent.add(node);
    return node;
  }
  const hips = add('hips', scene);
  for (const side of sides) {
    let parent = hips;
    for (const bone of ['UpperLeg', 'LowerLeg', 'Foot', 'Toes']) parent = add(side + bone, parent);
  }
  const rest = sides.map((side) => position(side + 'Foot').y);
  const update = createGait({ scene, humanoid: { getNormalizedBoneNode: (k) => nodes[k] } }, soles);
  return {
    group,
    scene,
    position,
    nodes,
    rest,
    step(dt, walking, groundY = 0) {
      return update(group, { walking, groundY }, dt, 0.03);
    },
  };
}

for (const [model, scale] of rigs) {
  test(model + ' plants its supporting shoe and bends both knees forward', () => {
    const { group, step, position, rest } = rig(model, scale);
    const floor = 0.0275;
    const contacts = [0, 0];
    const last = [null, null];
    group.rotation.y = 0.73;
    const forward = new Vector3(Math.sin(0.73), 0, Math.cos(0.73));
    const across = new Vector3(Math.cos(0.73), 0, -Math.sin(0.73));
    step(0, false, floor);
    for (let i = 0; i < 240; i++) {
      group.position.addScaledVector(forward, 1.1 / 60);
      const { feet } = step(1 / 60, true, floor);
      const anchors = feet.map((foot, j) => {
        const side = sides[j];
        const ankle = position(side + 'Foot');
        const knee = position(side + 'LowerLeg');
        const hip = position(side + 'UpperLeg');
        const thigh = hip.distanceTo(knee);
        const mid = hip.lerp(ankle, thigh / (thigh + knee.distanceTo(ankle)));
        assert.ok(knee.sub(mid).dot(forward) > 0.012, side + ' knee reversed');
        assert.ok(ankle.clone().sub(group.position).dot(across) * (j ? -1 : 1) > 0.045);
        const flat = Math.abs(foot.pitch) < 1e-6 && foot.lift < 1e-6;
        if (flat) {
          assert.ok(Math.abs(ankle.y - rest[j] - floor) < 0.0001, 'ankle lost ground contact');
          if (last[j]) {
            assert.ok(ankle.distanceTo(last[j]) < 0.0001, 'shoe slipped');
            contacts[j]++;
          }
        }
        last[j] = flat ? ankle : null;
        return foot.lift < 1e-6;
      });
      assert.ok(anchors.includes(true), 'both feet airborne');
    }
    assert.ok(
      contacts.every((n) => n > 67),
      'insufficient support time',
    );
  });
  test(model + ' recovers from abrupt turns and resets after changing worlds', () => {
    for (const fps of [20, 30, 60, 120]) {
      const { group, step, position, rest } = rig(model, scale);
      const route = {},
        path = [
          [-0.7, 4.2],
          [1, 1.8],
          [-1, 4],
          [1.6, 4],
          [1.6, 2.1],
          [-0.25, 2.1],
        ];
      group.position.set(-0.6, 0, 3);
      group.rotation.y = -3.1;
      const dt = 1 / fps;
      step(0, false);
      const previous = [];
      let height = position('hips').y;
      for (let f = 0; f < 18 * fps; f++) {
        const moving = walkPath(route, group, path, dt, 1.14);
        faceAtRest(route, group, dt, path.length ? null : [2, -5]);
        step(dt, moving);
        const y = position('hips').y;
        assert.ok(Math.abs(y - height) / dt < 0.4, 'pelvis snapped on changing support legs');
        height = y;
        for (const [j, side] of sides.entries()) {
          const knee = position(side + 'LowerLeg');
          const angle = position(side + 'UpperLeg')
            .sub(knee)
            .angleTo(position(side + 'Foot').sub(knee));
          if (previous[j] !== undefined)
            assert.ok(
              Math.abs(previous[j] - angle) / dt < 8.0,
              'sudden knee extension or flexion in a turn',
            );
          previous[j] = angle;
          const ankle = group.worldToLocal(position(side + 'Foot'));
          assert.ok(ankle.x * (j ? -1 : 1) > 0.04, 'legs crossed during a pivot');
          assert.ok(Math.abs(ankle.z) < 0.38, 'ankle left reach envelope');
          assert.ok(ankle.y - rest[j] > -0.003, 'foot below ground');
        }
      }
      assert.equal(path.length, 0);
      group.position.set(12, 0, -8);
      group.rotation.y = 1.44;
      const { feet } = step(dt, false, -0.02);
      for (const [j, side] of sides.entries()) {
        const ankle = group.worldToLocal(position(side + 'Foot'));
        assert.ok(Math.abs(ankle.z + 0.018) < 0.0001);
        assert.ok(Math.abs(ankle.y - rest[j] + 0.02) < 0.0001);
        assert.equal(feet[j].pitch, 0);
      }
    }
  });
}

function performanceRig(id = 'wenxi', fps = 60) {
  const group = new Group();
  const update = createPerformance(id, 1.5);
  const state = { seed: 11, motion: 0, talking: 0, listening: 0, carry: 0, posing: 0, embrace: 0 };
  const weights = new Map();
  const manager = {
    getValue: (key) => weights.get(key),
    setValue: (key, value) => weights.set(key, value),
  };
  let frame = 0;
  const step = (changes = {}, frames = 1) => {
    Object.assign(state, changes);
    let act;
    for (let i = 0; i < frames; i++) {
      act = update(state, group, 1 / fps, ++frame / fps);
      express(manager, act, state, 1 / fps);
    }
    return act;
  };
  return { step, weights, group };
}

test('eyes lead a turn and recover from a change in listener and elevation', () => {
  for (const fps of [20, 30, 60, 120]) {
    const { step, group } = performanceRig('shiyi', fps);
    const first = step({ lookAt: { x: 0.7, y: 1.72, z: 1 } });
    assert.ok(first.eyeX > first.neck && first.eyeY > 0);
    const settled = step({}, fps);
    assert.ok(Math.abs(settled.eyeX + settled.neck + settled.gaze - Math.atan(0.7)) < 0.03);
    group.rotation.y = Math.PI;
    const reset = step({ lookAt: { x: 0.7, y: 1.24, z: -1 } }, fps);
    assert.ok(reset.gaze < 0 && reset.pitch < 0);
    assert.ok(Math.abs(reset.torsion) < 0.001);
  }
});

test('punctuation closes the mouth, and hands stay on a photograph during speech', () => {
  const { step } = performanceRig();
  const opts = { talking: 1, line: '你，回来了。' };
  const open = step(opts, 6);
  assert.ok(open.mouth > 0.2);
  assert.equal(step({}, 14).mouth, 0);
  assert.ok(step({}, 17).gesture > 0.5);
  assert.equal(step({ carry: 1 }).gesture, 0);
  assert.equal(step({ carry: 0, embrace: 1 }).gesture, 0);
  assert.equal(step({ embrace: 0, posing: 1 }).gesture, 0);
  assert.equal(step({ posing: 0, motion: 1 }).gesture, 0);
  assert.equal(step({ motion: 0 }, 400).mouth, 0);
});

test('mood blends, blink and handedness are independent for each speaker', () => {
  const a = performanceRig('wenxi'),
    b = performanceRig('shiyi');
  const guard = a.step({ mood: 'guarded', talking: 1, seed: 0 }, 36);
  const ease = b.step({ mood: 'relieved', talking: 1, seed: 24 }, 36);
  assert.equal(guard.side, -ease.side);
  assert.ok(guard.guard > 0.9 && ease.ease > 0.9);
  assert.ok(a.weights.get('angry') > b.weights.get('angry'));
  assert.ok(a.weights.get('happy') < b.weights.get('happy'));
  assert.ok(a.step({ mood: 'neutral' }).guard > 0.8);
  assert.ok(a.step({}, 22).blink > 0.8);
  assert.equal(b.step({}, 23).blink, 0);
  assert.ok(a.step({}, 60).guard < 0.01);
  for (const weight of [...a.weights.values(), ...b.weights.values()])
    assert.ok(weight >= 0 && weight <= 1);
});

test('holding a photograph cannot add a second pair of hand targets during a gesture', () => {
  const resting = handTargets(true);
  assert.equal(resting.carry, 1);
  assert.deepEqual(handTargets(true, 'hug'), { carry: 0, embrace: 1, posing: 0 });
  assert.deepEqual(handTargets(true, 'photoTogether', true), { carry: 0, embrace: 0, posing: 1 });
  assert.deepEqual(handTargets(true), resting);
});

test('shoe fitting removes shin stretch at ground level while keeping the original cuff weights', () => {
  const attributes = {
    position: new Float32BufferAttribute([0, 0, 0, 0, 0.08, 0], 3),
    skinIndex: new Float32BufferAttribute([1, 2, 0, 0, 2, 1, 0, 0], 4),
    skinWeight: new Float32BufferAttribute([0.25, 0.75, 0, 0, 0.75, 0.25, 0, 0], 4),
  };
  const bones = ['Hips', 'J_Bip_L_LowerLeg', 'J_Bip_L_Foot'].map((name) => ({ name }));
  fitShoes({ geometry: { attributes }, skeleton: { bones } });
  assert.deepEqual(Array.from(attributes.skinWeight.array), [0, 1, 0, 0, 0.75, 0.25, 0, 0]);
});

test('a bevelled sole rolls onto its front edge without losing contact or clipping the floor', () => {
  const { scene, nodes, rest } = rig(...rigs[0]);
  const originY = 0.002;
  scene.position.y = originY;
  const local = [
    [-0.04, 0.002],
    [0.01, 0],
    [0.11, 0.003],
    [0.15, 0.019],
  ];
  const points = sides.flatMap((s) =>
    local.map(([z, dy]) => {
      const ankle = nodes[s + 'Foot'].getWorldPosition(new Vector3());
      return new Vector3(ankle.x, originY + dy, ankle.z + z);
    }),
  );
  const shoes = {
    matrixWorld: new Group().matrixWorld,
    geometry: { attributes: { position: { count: points.length } } },
    getVertexPosition: (i, out) => out.copy(points[i]),
  };
  const profile = soleContours({ scene, humanoid: { getRawBoneNode: (key) => nodes[key] } }, shoes);
  assert.equal(profile.length, 2);
  assert.ok(profile.every((contour) => contour.length >= 3));
  const { group, step, position } = rig(...rigs[0], profile, originY);
  step(0, false);
  let rolls = 0;
  for (let f = 0; f < 180; f++) {
    group.position.z += 1.1 / 60;
    const { feet } = step(1 / 60, true);
    for (const [i, foot] of feet.entries()) {
      const heel = position(sides[i] + 'Foot');
      const { pitch, lift } = foot;
      const ground = Math.min(
        ...local.map(([z, dy]) => heel.y - (rest[i] - dy) * Math.cos(pitch) - z * Math.sin(pitch)),
      );
      assert.ok(Math.abs(ground - lift) < 1e-5, 'contact must follow the actual sole outline');
      if (pitch > 0.06 && lift < 1e-6) rolls++;
    }
  }
  assert.ok(rolls > 15);
});

test('skirt hangs from the hip until a knee approaches and unfolds after the stride', () => {
  const thigh = new Group();
  const panel = new Group();
  panel.name = 'J_Sec_L_SkirtFront0';
  panel.position.set(0, 0, -0.143);
  thigh.add(panel);
  const follow = drape({ humanoid: { getNormalizedBoneNode: () => thigh } }, panel);
  thigh.rotation.set(0.2, 0.1, -0.06);
  follow(1 / 60);
  assert.ok(
    Math.abs(panel.getWorldPosition(new Vector3()).y) < 0.005,
    'panel follows the whole thigh angle',
  );
  thigh.rotation.set(0.55, 0, 0);
  follow(1 / 60);
  const rise = panel.getWorldPosition(new Vector3()).y;
  assert.ok(rise > 0.02 && rise < 0.04, 'panel must yield to the advancing knee');
  thigh.rotation.set(0, 0, 0);
  for (let i = 0; i < 90; i++) follow(1 / 60);
  assert.ok(panel.position.distanceTo(new Vector3(0, 0, -0.143)) < 1e-5);
});
