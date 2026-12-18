import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Group, Vector3 } from '../dist/vendor/three/three.module.js';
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
function rig(model, size) {
  const bytes = readFileSync(new URL('../dist/assets/models/' + model + '.vrm', import.meta.url));
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const scene = new Group(),
    group = new Group(),
    nodes = {};
  group.add(scene);
  scene.rotation.y = Math.PI;
  scene.scale.setScalar(size);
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
  const update = createGait({ scene, humanoid: { getNormalizedBoneNode: (k) => nodes[k] } });
  return {
    group,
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
      for (let f = 0; f < 18 * fps; f++) {
        const moving = walkPath(route, group, path, dt, 1.14);
        faceAtRest(route, group, dt, path.length ? null : [2, -5]);
        step(dt, moving);
        for (const [j, side] of sides.entries()) {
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
