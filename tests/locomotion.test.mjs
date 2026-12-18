import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canStand,
  clearLine,
  worldLayout,
  worldPath,
  freeSpot,
  floorHeight,
} from '../dist/js/spatial/navigation.js';
import { walkPath, faceAtRest } from '../dist/js/spatial/locomotion.js';
import { places, destination } from '../dist/js/spatial/life.js';

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const point = (g) => [g.position.x, g.position.z];
const body = ([x, z]) => ({ position: { x, z }, rotation: { y: 0 }, route: {} });
const dt = 1 / 30;
const speed = 1.14;

function travel(worldId, start, goals, frameTime = dt, bystanders = []) {
  const groups = start.map(body);
  const paths = start.map((p, i) => worldPath(worldId, p, goals[i]));
  for (let t = 0; t < 30 && paths.some((path) => path.length); t += frameTime) {
    for (const [i, g] of groups.entries()) {
      const neighbors = [...groups.filter((o) => o !== g).map(point), ...bystanders];
      const p = point(g),
        yaw = g.rotation.y;
      const moving = walkPath(g.route, g, paths[i], frameTime, speed, { worldId, neighbors });
      faceAtRest(g.route, g, frameTime, [0, 0]);
      const q = point(g);
      // A person may turn in place but must never stride sideways or backwards.
      assert.ok(Math.abs(g.rotation.y - yaw) <= 4.1 * frameTime + 1e-8);
      assert.equal(moving, distance(p, q) > 0);
      if (moving) {
        const heading = Math.atan2(q[0] - p[0], q[1] - p[1]);
        assert.ok(Math.cos(g.rotation.y - heading) >= Math.cos(0.201));
      }
      assert.ok(clearLine(worldId, p, q));
      assert.ok(distance(p, q) <= speed * frameTime + 1e-8);
      for (const n of neighbors) assert.ok(distance(q, n) >= 0.6 - 1e-7);
    }
  }
  for (const [i, g] of groups.entries()) {
    assert.ok(
      distance(point(g), goals[i]) < 1e-5,
      worldId + ' ' + start[i] + ' → ' + goals[i] + ' stopped at ' + point(g),
    );
  }
}

test('turn first even when a gaze competes, then accelerate and brake over measured distance', () => {
  const g = body([0, 5]),
    path = [[0, 2]];
  const speeds = [];
  for (let i = 0; i < 180 && path.length; i++) {
    const moved = walkPath(g.route, g, path, dt, speed);
    faceAtRest(g.route, g, dt, [0, 6]);
    if (i < 15) {
      assert.equal(moved, false);
      assert.deepEqual(point(g), [0, 5]);
    }
    speeds.push(g.route.speed);
  }
  assert.equal(path.length, 0);
  assert.equal(Math.max(...speeds), speed);
  assert.ok(speeds.at(-1) <= 4.2 * dt + 1e-8);
  for (let i = 1; i < speeds.length; i++)
    assert.ok(Math.abs(speeds[i] - speeds[i - 1]) <= 4.2 * dt + 1e-8);
  const before = g.rotation.y;
  faceAtRest(g.route, g, dt, [0, 6]);
  assert.equal(g.route.speed, 0);
  assert.notEqual(g.rotation.y, before);
});

test('both sides of every rendezvous are reachable without collision across frame rates', () => {
  const pair = ['left', 'right'];
  for (const worldId of Object.keys(places)) {
    const goals = Object.keys(places[worldId]).map((place) =>
      pair.map((id) => destination({ worldId, place, pair }, id)),
    );
    const starts = [...goals];
    if (worldId === 'origin')
      starts.push([
        [-0.45, 2.16],
        [1.65, 2.2],
      ]);
    for (const target of goals) {
      assert.ok(clearLine(worldId, ...target));
      for (const start of starts) {
        if (start === target) continue;
        for (const fps of [20, 30, 60, 120]) {
          travel(worldId, start, target, 1 / fps);
          travel(worldId, start, [...target].reverse(), 1 / fps);
        }
      }
    }
  }
});

test('people pass head-on and detour around observers near furniture', () => {
  travel(
    'origin',
    [
      [-3, 4],
      [3, 4],
    ],
    [
      [3, 4],
      [-3, 4],
    ],
  );
  travel('origin', [[-6.01, 2.45]], [[3.32, -2.65]], dt, [[-4.55, 2.45]]);
  travel('origin', [[-6.01, 2.45]], [[3.32, -2.65]], dt, [[-0.1, 1.9]]);
  travel('tide', [[-2.78, 0.45]], [[0.52, -5.7]], dt, [[-1.32, 0.45]]);
});

test('a late door change blocks stale steps and the open leaf remains solid', () => {
  const from = [0, 5.5],
    to = [0, 8.5],
    g = body(from);
  const path = worldPath('origin', from, to, { doorOpen: true });
  assert.deepEqual(path, [to]);
  assert.ok(canStand('origin', [-1.3, 8.6]));
  assert.equal(canStand('origin', [-1.3, 8.6], { doorOpen: true }), false);
  assert.equal(clearLine('origin', from, to), false);
  walkPath(g.route, g, path, dt, speed, { doorOpen: false });
  assert.ok(clearLine('origin', from, point(g)));
  assert.ok(path.length > 1);
  assert.ok(clearLine('origin', point(g), path[0]));
});

test('invalid inputs do not introduce NaN and a long frame cannot teleport a walker', () => {
  assert.equal(worldLayout('toString'), null);
  assert.equal(canStand('origin', [NaN, 0]), false);
  assert.deepEqual(worldPath('unknown', [0, 0], [1, 1]), []);
  const g = body([0, 3]);
  for (const elapsed of [-0.1, 0, NaN])
    assert.equal(walkPath(g.route, g, [[0, 5]], elapsed, speed), false);
  assert.deepEqual(point(g), [0, 3]);
  walkPath(g.route, g, [[0, 5]], 4, speed);
  assert.ok(distance(point(g), [0, 3]) <= speed * 0.05);
  assert.ok(Number.isFinite(g.rotation.y));
});

test('new residents get separate reachable spots and floor height follows actual paving', () => {
  const seats = [];
  for (let i = 0; i < 12; i++) {
    const next = freeSpot('origin', [-4, 4], seats);
    assert.ok(canStand('origin', next));
    assert.ok(seats.every((p) => distance(p, next) >= 0.85));
    assert.ok(worldPath('origin', next, [0, 4]).length > 0);
    seats.push(next);
  }
  assert.equal(freeSpot('origin', [50, 50]), null);
  assert.ok(Math.abs(floorHeight('origin', 0, 1) - 0.0275) < 1e-6);
  assert.ok(Math.abs(floorHeight('origin', 0, 7.2) - 0.0425) < 1e-6);
  assert.ok(Math.abs(floorHeight('origin', -10.5, 8) - 0.0525) < 1e-6);
  assert.equal(floorHeight('forest', 0, 0), -0.02);
  for (let i = 640; i < 960; i++) {
    const z = i * 0.01;
    assert.ok(Math.abs(floorHeight('origin', 0, z) - floorHeight('origin', 0, z + 0.01)) < 0.005);
  }
});
