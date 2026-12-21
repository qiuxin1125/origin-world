import * as THREE from '../../vendor/three/three.module.js';
import { batchHair, finishCloth, tailor, drape, fitShoes, soleContours } from './costume.js';
import { createPerformance, express } from './acting.js';
import { createGait } from './gait.js';
import { mergeGeometries } from '../../vendor/three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from '../../vendor/three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '../../vendor/three-vrm/three-vrm.module.min.js';

// Edge-on measurements from the three deployed hand rigs, in radians.
// The thumb rests behind the print. The other fingertips wrap the frame.
const printGrip = { Index: 0.875, Middle: 0.744, Ring: 0.669, Little: 0.45 };

const files = {
  muse: 'garden-muse.vrm',
  wanderer: 'shore-wanderer.vrm',
  keeper: 'letter-keeper.vrm',
};
const downloads = new Map();
function avatarKind(id = '') {
  if (id === 'wenxi' || id === 'forest-post') return 'muse';
  if (id === 'shiyi' || id === 'self-view') return 'wanderer';
  if (id === 'post') return 'keeper';
  const hash = Array.from(id).reduce((sum, c) => sum + c.codePointAt(0), 0);
  return ['muse', 'wanderer', 'keeper'][hash % 3];
}
function dataFor(kind) {
  if (!downloads.has(kind)) {
    const url = new URL('../../assets/models/' + files[kind], import.meta.url).href;
    const request = fetch(url).then((response) => {
      if (!response.ok) throw new Error('人物素材暂时未能载入');
      return response.arrayBuffer();
    });
    downloads.set(kind, request);
    request.catch(() => downloads.delete(kind));
  }
  return downloads.get(kind);
}

// Individually fitted keepsakes. Attach to the visible bones, after measuring
// the rig, so a hair clip cannot change a resident's height or stride length.
function addKeepsake(vrm, id) {
  if (!['wenxi', 'shiyi', 'forest-post'].includes(id)) return;
  const pin = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({
    color: '#e4ac52',
    metalness: 0.28,
    roughness: 0.36,
  });
  const enamel = new THREE.MeshStandardMaterial({
    color: id === 'forest-post' ? '#216748' : '#165974',
    roughness: 0.28,
  });
  const gem = new THREE.MeshStandardMaterial({
    color: '#fbf6d2',
    emissive: '#5d4938',
    roughness: 0.2,
  });
  const piece = (shape, mat, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(shape, mat);
    mesh.position.set(x, y, z);
    pin.add(mesh);
    return mesh;
  };
  if (id === 'shiyi') {
    // A brass compass with a recessed dial and raised, two-colour needle.
    pin.name = 'shore-compass';
    piece(new THREE.CylinderGeometry(0.032, 0.032, 0.009, 32), gold).rotation.x = Math.PI / 2;
    piece(new THREE.CircleGeometry(0.028, 32), enamel, 0, 0, 0.005);
    for (const dir of [1, -1]) {
      const tip = piece(
        new THREE.ConeGeometry(0.007, 0.026, 4),
        dir > 0 ? gem : gold,
        0.004 * dir,
        0.012 * dir,
        0.008,
      );
      tip.rotation.z = dir > 0 ? -0.32 : Math.PI - 0.32;
    }
    pin.position.set(-0.088, -0.043, -0.113);
    pin.rotation.set(0.18, -2.86, 0);
    vrm.humanoid.getRawBoneNode('upperChest').add(pin);
  } else {
    if (id === 'forest-post') {
      pin.name = 'forest-camellia';
      const petal = new THREE.SphereGeometry(0.009, 10, 6);
      for (let j = 0; j < 5; j++) {
        const a = (j * 2 * Math.PI) / 5;
        const leaf = piece(petal, gem, -0.017 * Math.sin(a), 0.017 * Math.cos(a), 0.003);
        leaf.scale.set(1.07, 1.56, 0.6);
        leaf.rotation.z = a;
      }
      piece(new THREE.SphereGeometry(0.01, 12, 8), gold, 0, 0, 0.008);
      piece(new THREE.OctahedronGeometry(0.012), enamel, 0.02, -0.02, 0).scale.y = 1.6;
    } else {
      pin.name = 'tidal-moon';
      const crescent = new THREE.Shape();
      crescent.absarc(0, 0, 0.029, Math.PI * 0.34, Math.PI * 1.66, false);
      crescent.bezierCurveTo(-0.014, -0.026, -0.014, 0.026, 0.014, 0.025);
      piece(
        new THREE.ExtrudeGeometry(crescent, {
          depth: 0.003,
          bevelThickness: 0.001,
          bevelSize: 0.001,
          bevelSegments: 2,
        }),
        gold,
      );
      piece(new THREE.OctahedronGeometry(0.012), enamel, 0.008, 0, 0.005).scale.y = 1.48;
      piece(new THREE.SphereGeometry(0.005, 10, 8), gem, 0.026, 0.01, 0.004);
    }
    pin.position.set(-0.084, 0.129, -0.092);
    pin.rotation.set(0, -2.38, 0.22);
    vrm.humanoid.getRawBoneNode('head').add(pin);
  }
}

// A new VRM is parsed for each resident so expressions, skeletons and memories never
// share animation state. Only the immutable network bytes are shared.
export async function loadAvatar(id) {
  const kind = avatarKind(id);
  const bytes = await dataFor(kind);
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.parseAsync(bytes, '');
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('人物素材缺少可用骨骼');
  VRMUtils.rotateVRM0(vrm);
  // The samples contain skirt/hair springs authored at a different scale.
  // Preserve their rest shape here; skeletal motion remains fully animated.
  vrm.springBoneManager?.reset();
  vrm.springBoneManager = undefined;
  VRMUtils.removeUnnecessaryVertices(vrm.scene);
  VRMUtils.combineSkeletons(vrm.scene);
  batchHair(vrm.scene, mergeGeometries);
  const tint =
    {
      wenxi: '#a0c9df',
      shiyi: '#b5b7d3',
      post: '#dbb186',
      'forest-post': '#a2cbb7',
      'self-view': '#e5d7c3',
    }[id] || '#e4b7c9';
  const processed = new Set();
  vrm.accents = [];
  let shoes;
  vrm.scene.traverse((object) => {
    if (object.isBone && /^(HairJoint|J_Sec_._Skirt)/.test(object.name)) {
      const skirt = object.name.includes('Skirt');
      if (skirt || !object.parent?.name.startsWith('HairJoint'))
        vrm.accents.push({
          node: object,
          skirt,
          rest: object.quaternion.clone(),
          follow: skirt && drape(vrm, object),
        });
    }
    if (!object.isMesh) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (materials.every((mat) => mat.isOutline)) object.visible = false;
    if (object.isSkinnedMesh && materials.some((m) => /Shoes/i.test(m.name)))
      shoes = fitShoes(object);
    object.castShadow = true;
    object.receiveShadow = false;
    object.frustumCulled = false;
    for (const mat of materials) {
      if (processed.has(mat)) continue;
      processed.add(mat);
      if (/Tops/i.test(mat.name) && mat.color && !mat.isOutline && !finishCloth(object, mat, id)) {
        mat.color.multiply(new THREE.Color(tint));
        mat.shadeColorFactor?.multiply(new THREE.Color(tint));
      }
      if ('outlineWidthFactor' in mat) mat.outlineWidthFactor *= 0.17;
    }
  });
  vrm.update(0);
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const height = Math.max(0.1, box.max.y - box.min.y);
  const size = ({ wenxi: 1.67, shiyi: 1.82, post: 1.72, 'forest-post': 1.69 }[id] || 1.74) / height;
  vrm.scene.scale.setScalar(size);
  vrm.scene.position.y = -box.min.y * size;
  vrm.gait = createGait(vrm, soleContours(vrm, shoes));
  // Keep the wrist outside the flared skirt as the rear arm swings past the hem.
  vrm.sleeveClearance = kind === 'muse' ? 0.15 : kind === 'keeper' ? 0.135 : 0.024;
  vrm.gripOffset = kind === 'muse' ? 0.128 : 0.078;
  vrm.performance = createPerformance(
    id,
    vrm.humanoid.getNormalizedBoneNode('leftEye').getWorldPosition(new THREE.Vector3()).y,
  );
  addKeepsake(vrm, id);
  tailor(vrm, id);
  return vrm;
}

export function animateAvatar(vrm, dt, state, group, clock) {
  const { motion, carry, embrace, posing, listening } = state;
  const bones = vrm.humanoid;
  const set = (bone, x = 0, y = 0, z = 0) => {
    const node = bones.getNormalizedBoneNode(bone);
    if (node) node.rotation.set(x, y, z);
  };
  const performance = vrm.performance(state, group, dt, clock);
  const {
    side: leading,
    guard,
    ease,
    focus,
    neck,
    gaze,
    pitch,
    eyeX,
    eyeY,
    gesture,
    nod,
    shift,
    torsion,
    breath,
    weight,
  } = performance;
  const idle = 1 - motion;
  const { arms: swing, sway: balance } = vrm.gait(group, state, dt, weight);
  for (const [side, sign] of [
    ['left', 1],
    ['right', -1],
  ]) {
    const right = sign < 0;
    const handTalk = gesture * (sign === leading ? 1 : 0.24 + 0.16 * ease);
    const close = idle * guard * (1 - carry) * (1 - embrace) * (1 - posing);
    const gather = embrace * (right ? 0.92 : 1);
    const relaxed = idle * (right ? 0.1 : 0.22) * (1 - carry);
    const raise = right ? posing : 0;
    set(
      side + 'Shoulder',
      0,
      -sign * (0.09 * handTalk + 0.14 * gather + 0.065 * close),
      sign * (0.022 * breath + 0.055 * raise - 0.039 * close),
    );
    set(
      side + 'UpperArm',
      -sign * 0.37 * swing * (1 - carry) -
        0.028 +
        0.58 * carry +
        1.01 * gather +
        0.33 * handTalk +
        0.86 * raise,
      -sign * (0.06 + gather * 0.14 + 0.16 * handTalk + 0.06 * close + raise * 0.22),
      sign *
        (1.345 +
          0.022 * breath -
          vrm.sleeveClearance *
            (1 + motion * 0.24) *
            (1 - carry) *
            (1 - gather) *
            (1 - raise) *
            (1 - Math.min(1, handTalk)) -
          0.56 * gather -
          0.32 * raise -
          0.13 * handTalk -
          vrm.gripOffset * carry),
    );
    set(
      side + 'LowerArm',
      -0.06,
      -sign *
        (0.18 +
          relaxed +
          1.0 * handTalk +
          0.49 * carry +
          0.9 * raise +
          0.54 * gather +
          0.3 * close),
      sign * 0.035,
    );
    set(
      side + 'Hand',
      sign * 0.55 * handTalk,
      -sign * (0.1 + 0.14 * raise),
      -sign * (0.1 + 0.07 * handTalk),
    );
    set(side + 'ThumbMetacarpal', 0, -sign * (0.12 + 0.4 * carry), sign * (0.11 + 0.73 * carry));
    set(side + 'ThumbProximal', 0, 0, sign * (0.12 + 0.08 * carry));
    for (const finger of ['Index', 'Middle', 'Ring', 'Little']) {
      const closed = ['Ring', 'Little'].includes(finger);
      const curve = printGrip[finger];
      const curl =
        THREE.MathUtils.lerp(
          0.2 + (closed ? 0.14 : 0) + close * 0.18 - handTalk * 0.13,
          curve,
          carry,
        ) *
          (1 - raise) +
        (closed ? 1.04 : 0) * raise;
      set(side + finger + 'Proximal', 0, 0, sign * curl);
      set(side + finger + 'Intermediate', 0, 0, sign * curl * 1.26);
      set(side + finger + 'Distal', 0, 0, sign * curl * 0.71);
    }
  }
  set(
    'spine',
    0.012 * breath - 0.043 * motion - 0.058 * focus * idle,
    0.095 * swing + neck * 0.45,
    -weight * 0.54 + 0.015 * shift,
  );
  set(
    'chest',
    0.012 - 0.028 * breath - 0.047 * embrace - 0.04 * listening + 0.037 * guard * idle,
    0.05 * swing + neck * 0.55 + leading * 0.1 * gesture,
    -leading * 0.035 * gesture,
  );
  set('neck', pitch * 0.32, gaze * 0.31, -weight * 0.24);
  set(
    'head',
    pitch * 0.68 - 0.013 * breath - 0.105 * nod - 0.058 * guard * idle,
    gaze * 0.69 - leading * 0.09 * gesture,
    posing * 0.11 +
      idle * 0.03 * shift +
      leading * (0.054 * listening + 0.069 * ease - 0.04 * guard),
  );
  for (const side of ['left', 'right']) set(side + 'Eye', eyeY, eyeX, 0);
  express(vrm.expressionManager, performance, state, dt);
  // Small secondary motion relative to each strand's authored rest orientation.
  for (const { node, rest, skirt, follow } of vrm.accents) {
    if (follow) {
      follow(dt);
      continue;
    }
    node.quaternion.copy(rest);
    node.rotateX(
      skirt ? 0.009 * balance : 0.018 * Math.sin(clock * 1.9) + 0.036 * balance - 0.014 * torsion,
    );
    node.rotateZ(
      (skirt ? 0.006 : 0.02) * Math.sin(clock * 1.2 + node.position.x * 8) +
        0.012 * swing +
        (skirt ? 0.005 : 0.022) * torsion,
    );
  }
  vrm.update(dt);
}

export function disposeAvatar(vrm) {
  VRMUtils.deepDispose(vrm.scene);
}
