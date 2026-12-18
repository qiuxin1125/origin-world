import { clearLine, worldPath, worldLayout, planPath } from './navigation.js';

// All distances are metres. Positive local Z is forward for the rendered rigs.
const TURN_RATE = 4.1;
const ACCELERATION = 4.2;
const BODY_GAP = 0.6;
const PASSING_GAP = 0.75;
const STATIONARY_TIME = 0.28;
// The final step must be slow enough to stop on the very next frame.
function brakingSpeed(remaining, dt) {
  const fullSteps = Math.floor((Math.sqrt(1 + (8 * remaining) / (ACCELERATION * dt * dt)) - 1) / 2);
  return remaining / ((fullSteps + 1) * dt) + (fullSteps * ACCELERATION * dt) / 2;
}
const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const toward = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]);
const along = (p, yaw, amount) => [p[0] + Math.sin(yaw) * amount, p[1] + Math.cos(yaw) * amount];

function turn(group, yaw, dt) {
  const offset = angleDelta(group.rotation.y, yaw);
  const amount = Math.sign(offset) * Math.min(TURN_RATE * dt, Math.abs(offset));
  group.rotation.y += amount;
  return Math.abs(offset - amount);
}

// Called once at the end of the frame. Even if feet have not started moving,
// an in-place turn toward a waypoint takes precedence over an idle gaze.
export function faceAtRest(route, group, dt, gaze) {
  if (!Number.isFinite(dt)) return;
  if (route.steering) {
    route.steering = false;
    return;
  }
  route.speed = 0;
  if (gaze) {
    const p = [group.position.x, group.position.z];
    if (distance(p, gaze) > 0.01) route.facing = toward(p, gaze);
  }
  if (Number.isFinite(route.facing)) turn(group, route.facing, Math.min(0.05, Math.max(0, dt)));
}

function safeGap(p, q, neighbors) {
  return neighbors.every((n) => distance(q, n) >= Math.min(BODY_GAP, distance(p, n)) - 1e-8);
}

// Steer tangent to a neighbour's personal space. Opposing travellers both
// pass on their local right in a tie. Try the other side beside a wall.
function heading(p, goal, neighbors, worldId, options) {
  const aim = toward(p, goal);
  const range = Math.min(distance(p, goal), 1.75);
  const x = Math.sin(aim),
    z = Math.cos(aim);
  let nearest = Infinity,
    obstacle,
    lateral;
  for (const n of neighbors) {
    const dx = n[0] - p[0],
      dz = n[1] - p[1];
    const ahead = dx * x + dz * z,
      side = dx * z - dz * x;
    if (ahead <= 0 || ahead > range || ahead >= nearest || Math.abs(side) >= PASSING_GAP) continue;
    nearest = ahead;
    obstacle = n;
    lateral = side;
  }
  if (!obstacle || distance(obstacle, goal) < BODY_GAP) return aim;
  const tangent = Math.asin(Math.min(1, PASSING_GAP / distance(p, obstacle)));
  const preferred = lateral > 0.04 ? -1 : 1;
  for (const side of [preferred, -preferred]) {
    const yaw = toward(p, obstacle) + side * tangent;
    const test = along(p, yaw, Math.min(0.42, range));
    // Reserve enough room beside the other person to get all the way
    // around. Testing only the next step causes a left/right oscillation
    // midway through a pass beside a wall or a table.
    const shoulder = [obstacle[0] + side * z * PASSING_GAP, obstacle[1] - side * x * PASSING_GAP];
    if (
      safeGap(p, test, neighbors) &&
      clearLine(worldId, p, test, options) &&
      clearLine(worldId, test, goal, options) &&
      clearLine(worldId, test, shoulder, options) &&
      clearLine(worldId, shoulder, goal, options)
    )
      return yaw;
  }
  return aim;
}

function nearPath(from, path, other) {
  for (const to of path) {
    const dx = to[0] - from[0],
      dz = to[1] - from[1];
    const px = other[0] - from[0],
      pz = other[1] - from[1];
    const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / (dx * dx + dz * dz || 1)));
    if (Math.hypot(px - t * dx, pz - t * dz) < PASSING_GAP) return true;
    from = to;
  }
  return false;
}

// A person waiting in a narrow aisle can block a tangent on both sides.
// Replan when they stop, rather than alternating between left and right.
// Two rectangles closely approximate the personal space around the body.
function detour(route, p, path, dt, neighbors, worldId, options) {
  const prior = route.people || [];
  const people = neighbors.map((n) => {
    const same = prior.find((entry) => distance(entry.point, n) < 0.025);
    return same ? { point: same.point, age: same.age + dt } : { point: [...n], age: 0 };
  });
  const changed =
    path !== route.plan ||
    people.some((entry) => entry.age >= STATIONARY_TIME && entry.age - dt < STATIONARY_TIME);
  route.people = people;
  route.plan = path;
  if (changed) {
    const radius = options.radius ?? 0.27;
    const goal = path.at(-1);
    const blocks = [];
    const still = [];
    for (const entry of people) {
      const [x, z] = entry.point;
      if (
        entry.age < STATIONARY_TIME ||
        distance(p, entry.point) < PASSING_GAP ||
        distance(goal, entry.point) < PASSING_GAP
      )
        continue;
      // The planner expands every side by the walker's own radius.
      const r = 0.68 - radius;
      const s = 0.5 - radius;
      for (const [w, d] of [
        [r, s],
        [s, r],
      ])
        blocks.push({ minX: x - w, maxX: x + w, minZ: z - d, maxZ: z + d });
      still.push(entry.point);
    }
    route.still = [];
    if (still.some((n) => nearPath(p, path, n))) {
      const { bounds, colliders } = worldLayout(worldId);
      const replacement = planPath(p, goal, [...colliders, ...blocks], bounds, options);
      if (replacement.length) {
        path.splice(0, path.length, ...replacement);
        route.still = still;
      }
    }
  }
  return !route.still?.length
    ? neighbors
    : neighbors.filter((n) => !route.still.some((q) => distance(q, n) < 0.025));
}

// Mutates the live route only. Three.js is deliberately not required so the
// same motion can be tested frame-by-frame without a GPU or a browser.
export function walkPath(route, group, path, dt, maxSpeed, options = {}) {
  const { worldId = 'origin', neighbors = [] } = options;
  const p = [group.position.x, group.position.z];
  const elapsed = Math.min(0.05, dt);
  const previous = route.speed || 0;
  route.speed = 0;
  if (!(elapsed > 0 && maxSpeed > 0) || !path?.length || !worldLayout(worldId)) return false;
  route.steering = true;
  while (path.length && distance(p, path[0]) < 1e-6) path.shift();
  if (!path.length) return false;
  // A door may have closed since the path was issued. Do not stride through
  // a stale segment even for one frame.
  if (!clearLine(worldId, p, path[0], options)) {
    const replacement = worldPath(worldId, p, path.at(-1), options);
    path.splice(0, path.length, ...replacement);
    route.plan = null;
    if (!path.length) return false;
  }
  const moving = detour(route, p, path, elapsed, neighbors, worldId, options);
  // Start rounding a bend only where the full shortcut clears the corner.
  while (
    moving.length === neighbors.length &&
    path.length > 1 &&
    distance(p, path[0]) < 0.45 &&
    clearLine(worldId, p, path[1], options)
  )
    path.shift();
  const goal = path[0];
  const remaining = distance(p, goal);
  route.facing = heading(p, goal, moving, worldId, options);
  if (turn(group, route.facing, elapsed) > 0.2) return false;
  const speed = Math.min(
    maxSpeed,
    previous + ACCELERATION * elapsed,
    brakingSpeed(remaining, elapsed),
  );
  const step = Math.min(remaining, speed * elapsed);
  const next = along(p, route.facing, step);
  if (!safeGap(p, next, neighbors) || !clearLine(worldId, p, next, options)) return false;
  group.position.x = next[0];
  group.position.z = next[1];
  route.speed = step / elapsed;
  if (distance(next, goal) < 1e-6) path.shift();
  return true;
}
