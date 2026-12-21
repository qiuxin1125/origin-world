// Geometry in horizontal [x, z] metres. The browser and the background simulation
// share this floor plan; neither has to instantiate a Three.js scene to route.
const BOUNDS = { minX: -14, maxX: 15, minZ: -19, maxZ: 15 };
const box = (minX, maxX, minZ, maxZ) => ({ minX, maxX, minZ, maxZ });
const post = (x, z, r) => box(x - r, x + r, z - r, z + r);
const portal = (x, z) => [-1.24, 1.24].map((offset) => post(x + offset, z, 0.24));
const common = [
  ...Array.from({ length: 7 }, (_, i) => post(-12 + (i % 2) * 1.6, -15 + i * 4.6, 0.18)),
  post(13.6, 11.5, 0.18),
  post(-8.8, 12.6, 0.21),
  post(12.8, -8.2, 0.16),
];
const geometry = {
  origin: [
    box(-7.2, -6.8, -6.2, 7.2),
    box(-7, 7, -6.2, -5.8),
    box(-7, -1.1, 6.8, 7.2),
    box(1.1, 7, 6.8, 7.2),
    { ...box(-1.25, 1.25, 6.86, 7.18), id: 'door' },
    { ...box(-1.46, -1.18, 7.02, 9.48), id: 'open-door' },
    ...[-5.8, -1.9, 2, 6.7].map((z) => post(6.8, z, 0.22)),
    // Photo table, bench pair, tea table and radio cabinet.
    box(-4.05, -0.35, -0.55, 1.15),
    box(1.98, 3.62, 2.08, 2.8),
    box(5.07, 5.8, -0.32, 1.32),
    post(3.9, 1.5, 0.6),
    box(3.1, 5.1, -4.19, -3.61),
    post(-5.7, -4.7, 0.38),
    post(5.7, -4.7, 0.38),
    post(-5.8, 5.4, 0.4),
    post(5.6, 5, 0.32),
    post(-4.7, 8.1, 0.31),
    post(4.7, 8.1, 0.31),
    box(-6.1, -4.3, 14.31, 15.29),
    box(4.3, 6.1, 14.31, 15.29),
    post(11, -15.4, 1.6),
    post(6.2, -7.1, 0.08),
    ...portal(9.8, -9.8),
    ...portal(-10.5, -11.4),
  ],
  tide: [
    box(-4.3, -0.25, -2.6, -0.55),
    box(-7.2, -6.8, -8, 8),
    box(-7, 7, -8.2, -7.4),
    ...[-7, -2, 3, 7].map((z) => post(7, z, 0.12)),
    ...[-4.7, 0, 4.7].map((x) => box(x - 1.75, x + 1.75, -7.65, -6.9)),
    box(3.78, 5.42, 1.3, 2.02),
    box(3.78, 5.42, 4.28, 5),
    post(4.6, 3.15, 0.65),
    post(-5.5, 5, 0.44),
    post(5.9, -5.6, 0.5),
    post(-5.5, -5.7, 0.35),
    post(10, -14, 1.8),
    ...portal(0.2, 9.6),
  ],
  forest: [
    box(-2.5, 1.7, -1.9, -0.1),
    box(-4.7, -4.3, -5.5, 3.5),
    box(4.3, 4.7, -5.5, 3.5),
    box(-4.5, 4.5, -5.7, -5.2),
    box(-4.2, -1.4, -5.34, -4.61),
    box(1.4, 4.2, -5.34, -4.61),
    post(-3.6, 2.5, 0.38),
    post(3.5, 2.5, 0.38),
    ...Array.from({ length: 9 }, (_, i) => post(8 + (i % 2) * 3, -16 + i * 3.6, 0.2)),
    ...portal(0, 7.6),
  ],
};
const worlds = Object.fromEntries(
  Object.entries(geometry).map(([id, objects]) => [
    id,
    {
      bounds: BOUNDS,
      colliders: [...objects, ...common],
    },
  ]),
);

export function worldLayout(worldId) {
  return Object.hasOwn(worlds, worldId) ? worlds[worldId] : null;
}

// Solid tops of the actual floor meshes. Blend small changes at the edge of
// the paving over the length of one shoe instead of popping the rig vertically.
export function floorHeight(worldId, x, z) {
  let y = -0.02;
  const surface = (cx, cz, w, d, h) => {
    const edge = Math.max(Math.abs(x - cx) - w / 2, Math.abs(z - cz) - d / 2);
    const t = Math.max(0, Math.min(1, 0.5 - edge / 0.24));
    y = Math.max(y, -0.02 + (h + 0.02) * t * t * (3 - 2 * t));
  };
  surface(8, -1.5, 3, 28, 0.0135);
  surface(0, 11.2, 3.2, 8, 0.013);
  if (worldId === 'origin') {
    surface(0, 0.5, 14, 13, 0.0275);
    surface(0, 7.2, 2.7, 0.42, 0.0425);
    surface(0, 9.25, 1.65, 1.65, 0.0375);
    if (Math.abs(x + 10.5) < 0.8) {
      const i = Math.round((8 - z) / 2.15);
      if (i >= 0 && i < 9) surface(-10.5, 8 - i * 2.15, 1.2, 0.85, 0.0525);
    }
  } else if (worldId === 'tide') surface(0, -0.5, 14, 15, 0.0275);
  return y;
}

function active(box, doorOpen) {
  return box.id !== (doorOpen ? 'door' : 'open-door');
}
function validPoint(point) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1])
  );
}

// Segment/AABB separation using the two world axes and the segment normal.
// No per-obstacle allocations: this also runs during steering at render rate.
function visible(a, b, colliders, bounds, doorOpen, radius) {
  const x0 = Math.min(a[0], b[0]) - radius,
    x1 = Math.max(a[0], b[0]) + radius;
  const z0 = Math.min(a[1], b[1]) - radius,
    z1 = Math.max(a[1], b[1]) + radius;
  if (x0 < bounds.minX || x1 > bounds.maxX || z0 < bounds.minZ || z1 > bounds.maxZ) return false;
  const dx = b[0] - a[0],
    dz = b[1] - a[1];
  for (const c of colliders) {
    if (!active(c, doorOpen) || x1 < c.minX || x0 > c.maxX || z1 < c.minZ || z0 > c.maxZ) continue;
    const cross = dx * (c.minZ + c.maxZ - 2 * a[1]) - dz * (c.minX + c.maxX - 2 * a[0]);
    const extent =
      Math.abs(dx) * (c.maxZ - c.minZ + 2 * radius) + Math.abs(dz) * (c.maxX - c.minX + 2 * radius);
    if (Math.abs(cross) <= extent + 1e-10) return false;
  }
  return true;
}

export function clearLine(worldId, a, b, { doorOpen = false, radius = 0.27 } = {}) {
  const layout = worldLayout(worldId);
  return (
    !!layout &&
    validPoint(a) &&
    validPoint(b) &&
    Number.isFinite(radius) &&
    radius >= 0 &&
    visible(a, b, layout.colliders, layout.bounds, doorOpen, radius)
  );
}
export function canStand(worldId, point, options) {
  return clearLine(worldId, point, point, options);
}
export function worldPath(worldId, start, goal, options = {}) {
  const layout = worldLayout(worldId);
  if (!layout) return [];
  return planPath(start, goal, layout.colliders, layout.bounds, options);
}
export function freeSpot(worldId, desired, neighbors = [], options = {}) {
  if (!validPoint(desired) || !worldLayout(worldId)) return null;
  const vacant = (p) =>
    canStand(worldId, p, options) &&
    neighbors.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= 0.85);
  if (vacant(desired)) return [...desired];
  for (let ring = 1; ring <= 20; ring++) {
    for (let i = 0; i < 8 * ring; i++) {
      const angle = (Math.PI * i) / (4 * ring);
      const p = [
        desired[0] + ring * 0.25 * Math.cos(angle),
        desired[1] + ring * 0.25 * Math.sin(angle),
      ];
      if (vacant(p)) return p;
    }
  }
  return null;
}

// Paths use the same horizontal collision rectangles as first-person movement.
export function planPath(start, goal, colliders, bounds, options = {}) {
  const { doorOpen = false, radius = 0.27, step = 0.5 } = options;
  if (
    !Array.isArray(start) ||
    !Array.isArray(goal) ||
    ![
      ...start,
      ...goal,
      bounds?.minX,
      bounds?.maxX,
      bounds?.minZ,
      bounds?.maxZ,
      radius,
      step,
    ].every(Number.isFinite) ||
    start.length !== 2 ||
    goal.length !== 2 ||
    radius < 0 ||
    step <= 0
  )
    return [];

  const limit = {
    minX: bounds.minX + radius,
    maxX: bounds.maxX - radius,
    minZ: bounds.minZ + radius,
    maxZ: bounds.maxZ - radius,
  };
  if (limit.minX > limit.maxX || limit.minZ > limit.maxZ) return [];
  const segmentClear = (a, b) => visible(a, b, colliders, bounds, doorOpen, radius);
  if (!segmentClear(start, start) || !segmentClear(goal, goal)) return [];
  if (Math.hypot(goal[0] - start[0], goal[1] - start[1]) < 1e-6) return [];
  if (segmentClear(start, goal)) return [[...goal]];

  const width = Math.floor((limit.maxX - limit.minX) / step) + 1;
  const height = Math.floor((limit.maxZ - limit.minZ) / step) + 1;
  const total = width * height;
  if (total > 60000 || total < 1) return [];
  const pointAt = (index) => [
    limit.minX + (index % width) * step,
    limit.minZ + Math.floor(index / width) * step,
  ];
  const cellStatus = new Int8Array(total);
  function openCell(index) {
    if (!cellStatus[index]) {
      const p = pointAt(index);
      cellStatus[index] = segmentClear(p, p) ? 1 : -1;
    }
    return cellStatus[index] === 1;
  }
  function connectors(point) {
    const result = [];
    const cx = Math.round((point[0] - limit.minX) / step);
    const cz = Math.round((point[1] - limit.minZ) / step);
    for (let z = Math.max(0, cz - 1); z <= Math.min(height - 1, cz + 1); z++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(width - 1, cx + 1); x++) {
        const index = z * width + x;
        if (openCell(index) && segmentClear(point, pointAt(index))) result.push(index);
      }
    }
    return result;
  }
  const starts = connectors(start),
    goals = new Set(connectors(goal));
  if (!starts.length || !goals.size) return [];
  const parent = new Int32Array(total).fill(-2),
    queue = new Int32Array(total);
  let head = 0,
    tail = 0,
    found = -1;
  for (const index of starts) {
    parent[index] = -1;
    queue[tail++] = index;
  }
  while (head < tail) {
    const index = queue[head++];
    if (goals.has(index)) {
      found = index;
      break;
    }
    const x = index % width,
      z = Math.floor(index / width);
    const neighbors = [];
    if (x > 0) neighbors.push(index - 1);
    if (x + 1 < width) neighbors.push(index + 1);
    if (z > 0) neighbors.push(index - width);
    if (z + 1 < height) neighbors.push(index + width);
    for (const next of neighbors) {
      if (parent[next] !== -2 || !openCell(next) || !segmentClear(pointAt(index), pointAt(next)))
        continue;
      parent[next] = index;
      queue[tail++] = next;
    }
  }
  if (found === -1) return [];
  const points = [[...goal]];
  for (let current = found; current !== -1; current = parent[current])
    points.push(pointAt(current));
  points.push([...start]);
  points.reverse();

  // Remove grid-shaped zigzags only when the full replacement segment is safe.
  const path = [];
  let from = 0;
  while (from < points.length - 1) {
    let to = points.length - 1;
    while (to > from + 1 && !segmentClear(points[from], points[to])) to--;
    if (Math.hypot(points[to][0] - points[from][0], points[to][1] - points[from][1]) > 1e-6) {
      path.push(points[to]);
    }
    from = to;
  }
  return path;
}
