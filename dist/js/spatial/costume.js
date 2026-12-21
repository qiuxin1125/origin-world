import * as THREE from '../../vendor/three/three.module.js';

// The supplied VRMs split hair cards into as many as 114 separate skinned
// meshes. After skeleton unification, batch only truly identical bindings.
export function batchHair(scene, mergeGeometries) {
  const batches = new Map();
  scene.traverse((o) => {
    if (
      !o.isSkinnedMesh ||
      !/^Hair/.test(o.name) ||
      o.children.length ||
      Object.keys(o.geometry.morphAttributes).length ||
      !o.geometry.index
    )
      return;
    const materials = [o.material].flat();
    if (!materials.every((m) => /hair/i.test(m.name))) return;
    const key = [
      o.parent.uuid,
      o.skeleton.uuid,
      o.bindMode,
      o.bindMatrix.toArray(),
      o.matrix.toArray(),
      ...materials.map((m) => m.uuid),
    ].join('/');
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(o);
  });
  for (const meshes of batches.values()) {
    if (meshes.length < 2) continue;
    const merged = mergeGeometries(meshes.map((m) => m.geometry));
    if (!merged) continue;
    const first = meshes[0];
    if (Array.isArray(first.material)) {
      for (let i = 0; i < first.material.length; i++) merged.addGroup(0, merged.index.count, i);
    }
    for (const m of meshes) {
      m.geometry.dispose();
      if (m !== first) m.removeFromParent();
    }
    first.geometry = merged;
  }
}

// Rest-space colour stays attached to the sleeve or hem through skinning.
export function finishCloth(mesh, mat, id) {
  const pigments = {
    wenxi: ['#d2e6f2', '#286084', '#759fb9'],
    shiyi: ['#56677d', '#283550', '#384f63'],
    'forest-post': ['#a7cdb3', '#2d6959', '#4a836b'],
  }[id];
  if (!pigments) return false;
  const pos = mesh.geometry.attributes.position;
  const [light, deep, trim] = pigments.map((x) => new THREE.Color(x));
  const colours = new THREE.Float32BufferAttribute(new Float32Array(pos.count * 3), 3);
  const { smoothstep } = THREE.MathUtils;
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i)),
      y = pos.getY(i);
    const tone = light.clone();
    if (id === 'shiyi') {
      tone
        .lerp(deep, smoothstep(x, 0.17, 0.4))
        .lerp(deep, 1 - smoothstep(y, 0.9, 1.12))
        .lerp(trim, smoothstep(y, 1.43, 1.49));
    } else {
      tone
        .lerp(deep, 1 - smoothstep(y, 0.64, 0.87))
        .lerp(trim, smoothstep(x, 0.49, 0.56))
        .lerp(trim, smoothstep(y, 1.33, 1.37));
    }
    colours.setXYZ(i, tone.r, tone.g, tone.b);
  }
  mesh.geometry.setAttribute('color', colours);
  mat.vertexColors = true;
  mat.ignoreVertexColor = false;
  mat.needsUpdate = true;
  return true;
}

export function tailor(vrm, id) {
  if (!['post', 'wenxi', 'forest-post'].includes(id)) return;
  const gold = new THREE.MeshStandardMaterial({
    color: '#d5923c',
    metalness: 0.27,
    roughness: 0.37,
  });
  const silk = new THREE.MeshStandardMaterial({
    color: id === 'forest-post' ? '#1c5641' : '#174568',
    side: THREE.DoubleSide,
  });
  const group = new THREE.Group();
  function piece(geometry, mat, x = 0, y = 0, z = 0) {
    const m = new THREE.Mesh(geometry, mat);
    group.add(m);
    m.position.set(x, y, z);
    return m;
  }
  function thread(points, radius, mat) {
    const spline = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    piece(new THREE.TubeGeometry(spline, 12, radius, 6), mat);
  }
  if (id === 'post') {
    group.name = 'archivist-spectacles';
    for (const s of [-1, 1]) {
      piece(new THREE.TorusGeometry(0.025, 0.00175, 6, 40), gold, s * 0.031, 0, 0).scale.y = 0.88;
      thread(
        [
          [s * 0.055, 0.003, 0],
          [s * 0.069, 0.005, 0.021],
          [s * 0.082, 0.009, 0.074],
        ],
        0.0016,
        silk,
      );
    }
    thread(
      [
        [-0.006, 0.003, 0],
        [0, 0.004, -0.001],
        [0.006, 0.003, 0],
      ],
      0.0018,
      gold,
    );
    group.position.set(0, 0.054, -0.093);
    vrm.humanoid.getRawBoneNode('head').add(group);
  } else {
    group.name = 'ribbon';
    for (const s of [-1, 1]) {
      const bow = piece(new THREE.SphereGeometry(0.019, 12, 8), silk, s * 0.027, 0.002, 0);
      bow.scale.set(1.46, 0.88, 0.49);
      bow.rotation.z = s * 0.18;
      const ribbon = new THREE.CatmullRomCurve3([
        new THREE.Vector3(s * 0.006, 0, 0),
        new THREE.Vector3(s * 0.023, -0.027, -0.023),
        new THREE.Vector3(s * 0.028, -0.066, -0.05),
        new THREE.Vector3(s * 0.042, -0.113, -0.055),
      ]);
      const strip = new THREE.BufferGeometry();
      const points = [],
        indices = [],
        trim = [];
      for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        const p = ribbon.getPoint(t);
        const width = 0.009 + 0.005 * t;
        points.push(
          p.x - s * width,
          p.y,
          p.z,
          p.x,
          p.y + (i === 16 ? 0.01 : 0),
          p.z - 0.002,
          p.x + s * width,
          p.y + 0.004,
          p.z,
        );
        trim.push([p.x + s * (width - 0.001), p.y + 0.004, p.z - 0.0006]);
        if (i > 0)
          for (let j = i * 3; j < i * 3 + 2; j++) indices.push(j - 3, j - 2, j, j, j - 2, j + 1);
      }
      strip.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      strip.setIndex(indices);
      strip.computeVertexNormals();
      piece(strip, silk);
      thread(trim, 0.0011, gold);
    }
    piece(new THREE.SphereGeometry(0.011, 14, 10), gold, 0, 0, -0.007);
    piece(new THREE.OctahedronGeometry(0.007), silk, 0, 0, -0.015);
    group.position.set(0, 0.055, -0.073);
    vrm.humanoid.getRawBoneNode('upperChest').add(group);
  }
}

// The VRM exporters blend some sole vertices with the shin. Keep the cuff
// flexible but remove that influence below the welt so the sole stays rigid.
export function fitShoes(mesh) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const bones = mesh.skeleton.bones;
  const ankle = bones.map((bone) =>
    /LowerLeg$/.test(bone.name)
      ? bones.findIndex((b) => b.name === bone.name.replace(/LowerLeg$/, 'Foot'))
      : -1,
  );
  for (let i = 0; i < position.count; i++) {
    const amount = 1 - THREE.MathUtils.smoothstep(position.getY(i), 0.017, 0.072);
    if (!amount) continue;
    for (let j = 0; j < 4; j++) {
      const index = ankle[skinIndex.getComponent(i, j)];
      if (!(index >= 0)) continue;
      const target = [0, 1, 2, 3].find((k) => skinIndex.getComponent(i, k) === index);
      if (target === undefined) continue;
      const w = skinWeight.getComponent(i, j);
      skinWeight.setComponent(i, j, w * (1 - amount));
      skinWeight.setComponent(i, target, skinWeight.getComponent(i, target) + w * amount);
    }
  }
  skinWeight.needsUpdate = true;
  return mesh;
}

// Measure the authored sole profile in ankle space, including the heel.
// Retain only vertices that touch the ground at a reachable roll angle.
export function soleContours(vrm, shoes) {
  if (!shoes) return;
  const scale = vrm.scene.scale.x;
  vrm.scene.updateMatrixWorld(true);
  return ['left', 'right'].map((side) => {
    const foot = vrm.humanoid.getRawBoneNode(side + 'Foot');
    const inverse = foot.matrixWorld.clone().invert();
    const p = new THREE.Vector3();
    const points = [];
    for (let i = 0; i < shoes.geometry.attributes.position.count; i++) {
      shoes.getVertexPosition(i, p).applyMatrix4(shoes.matrixWorld);
      p.applyMatrix4(inverse).multiplyScalar(scale);
      if (Math.abs(p.x) < 0.07 && p.y < -0.06) points.push({ z: -p.z, y: -p.y });
    }
    const hull = new Set();
    for (let i = -10; i <= 24; i++) {
      const pitch = i * 0.01,
        cos = Math.cos(pitch),
        sin = Math.sin(pitch);
      let best = -Infinity,
        pivot;
      for (const v of points) {
        const height = v.y * cos + v.z * sin;
        if (height > best) {
          best = height;
          pivot = v;
        }
      }
      if (pivot) hull.add(pivot);
    }
    return [...hull];
  });
}

// Both skirt panels were parented to each thigh. Following the thigh
// one-to-one kicks the entire front panel up on every stride. Drape in
// hip space, taking up slack as the knee approaches the cloth.
export function drape(vrm, node) {
  const match = /^J_Sec_([LR])_Skirt(Front|Back)0$/.exec(node.name);
  if (!match) return null;
  const front = match[2] === 'Front';
  const thigh = vrm.humanoid.getNormalizedBoneNode(
    (match[1] === 'L' ? 'left' : 'right') + 'UpperLeg',
  );
  const origin = node.position.clone(),
    rest = node.quaternion.clone();
  const pivot = new THREE.Quaternion(),
    swing = new THREE.Quaternion();
  const axis = new THREE.Vector3(1, 0, 0);
  let lag = 0;
  return (dt) => {
    const angle = thigh.rotation.x;
    const contact = front ? Math.max(0, angle - 0.24) : Math.min(0, angle + 0.12);
    lag = THREE.MathUtils.damp(lag, angle * 0.14, 9, dt);
    const fold = front ? Math.max(lag, contact * 0.75) : Math.min(lag, contact * 0.65);
    swing.setFromAxisAngle(axis, fold);
    pivot.copy(thigh.quaternion).invert().multiply(swing);
    node.position.copy(origin).applyQuaternion(pivot);
    node.quaternion.copy(pivot).multiply(rest);
  };
}
