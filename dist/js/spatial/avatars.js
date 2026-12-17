import * as THREE from '../../vendor/three/three.module.js';
import { GLTFLoader } from '../../vendor/three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '../../vendor/three-vrm/three-vrm.module.min.js';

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

// A new VRM is parsed for each resident so expressions, skeletons and memories never
// share animation state. Only the immutable network bytes are shared.
export async function loadAvatar(id) {
  const bytes = await dataFor(avatarKind(id));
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
  vrm.scene.traverse((object) => {
    if (object.isBone && /^(HairJoint|J_Sec_._Skirt)/.test(object.name)) {
      const skirt = object.name.includes('Skirt');
      if (skirt || !object.parent?.name.startsWith('HairJoint'))
        vrm.accents.push({ node: object, skirt, rest: object.quaternion.clone() });
    }
    if (!object.isMesh) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (materials.every((mat) => mat.isOutline)) object.visible = false;
    object.castShadow = true;
    object.receiveShadow = false;
    object.frustumCulled = false;
    for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
      if (processed.has(mat)) continue;
      processed.add(mat);
      if (/Tops/i.test(mat.name) && mat.color) {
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
  return vrm;
}

const wrap = (value) => Math.atan2(Math.sin(value), Math.cos(value));
const clamp = THREE.MathUtils.clamp;
export function animateAvatar(vrm, dt, state, group, clock) {
  const { motion = 0, carry = 0, talking = 0, embrace = 0, posing = 0, lookAt } = state;
  const bones = vrm.humanoid;
  const set = (bone, x = 0, y = 0, z = 0) => {
    const node = bones.getNormalizedBoneNode(bone);
    if (node) node.rotation.set(x, y, z);
  };
  const { stride, seed, listening } = state;
  const breath = Math.sin(clock * 1.72),
    idle = 1 - motion,
    sway = Math.sin(clock * 0.83 + (seed % 11));
  const nod = Math.sin(clock * 4.25 + 0.8);
  const weight = idle * (0.032 * Math.sin(clock * 0.63) + 0.03);
  const gesture = talking * (0.58 + 0.42 * Math.sin(clock * 3.1)) * (1 - carry) * (1 - embrace);
  const turn = lookAt
    ? clamp(
        wrap(
          Math.atan2(lookAt.x - group.position.x, lookAt.z - group.position.z) - group.rotation.y,
        ),
        -0.68,
        0.68,
      )
    : 0.08 * sway * idle;
  state.heading = THREE.MathUtils.damp(state.heading, turn, 8, dt);
  const heading = state.heading,
    swing = Math.cos(stride) * motion;
  const hips = bones.getNormalizedBoneNode('hips');
  if (hips) {
    state.restX ??= hips.position.x;
    hips.position.x = state.restX + weight * 0.4 + 0.024 * Math.sin(stride) * motion;
  }
  set('hips', 0.015, -0.076 * swing, weight + 0.025 * motion * Math.sin(stride));
  for (const [side, sign] of [
    ['left', 1],
    ['right', -1],
  ]) {
    const cycle = stride + (sign === 1 ? 0 : Math.PI);
    const lift = Math.max(0, -Math.sin(cycle)) * motion;
    const thigh = -0.335 * Math.cos(cycle) * motion - 0.29 * lift;
    const knee = 0.065 + 0.53 * lift + 0.06 * motion;
    set(side + 'UpperLeg', thigh - 0.036, sign * 0.066, -weight - sign * 0.085);
    set(side + 'LowerLeg', knee);
    set(side + 'Foot', -thigh - knee + 0.036 + lift * 0.19, 0, sign * 0.025);
    const right = sign < 0;
    const handTalk = gesture * (right ? 1 : 0.28);
    const relaxed = idle * (right ? 0.1 : 0.22);
    const raise = right ? posing : 0;
    set(
      side + 'Shoulder',
      0,
      -sign * (0.09 * handTalk + 0.09 * embrace),
      sign * (0.009 * breath + 0.055 * raise),
    );
    set(
      side + 'UpperArm',
      sign * 0.235 * swing - 0.07 - 0.58 * carry - 0.94 * embrace - 0.22 * handTalk - 0.86 * raise,
      -sign * (0.06 + embrace * 0.19 + 0.16 * handTalk + raise * 0.22),
      sign *
        (1.345 + 0.022 * breath - 0.64 * embrace - 0.32 * raise - 0.13 * handTalk - 0.13 * carry),
    );
    set(
      side + 'LowerArm',
      -0.06,
      -sign * (0.18 + relaxed + 0.7 * handTalk + 0.32 * carry + 0.9 * raise + 0.16 * embrace),
      sign * 0.035,
    );
    set(
      side + 'Hand',
      0.1 * handTalk,
      -sign * (0.1 + 0.14 * raise),
      -sign * (0.1 + 0.2 * handTalk),
    );
    for (const finger of ['Index', 'Middle', 'Ring', 'Little']) {
      const closed = ['Ring', 'Little'].includes(finger);
      const curl =
        (0.18 + (closed ? 0.13 : 0) + carry * 0.2) * (1 - raise) + (closed ? 1.12 : 0) * raise;
      for (const section of ['Proximal', 'Intermediate', 'Distal'])
        set(side + finger + section, 0, 0, sign * curl);
    }
  }
  set(
    'spine',
    0.009 * breath + 0.032 * motion,
    0.095 * swing + heading * 0.16,
    -weight * 0.67 + 0.018 * idle * sway,
  );
  set(
    'chest',
    -0.022 - 0.018 * breath - 0.068 * embrace + 0.032 * listening,
    0.05 * swing + heading * 0.16,
    -0.024 * gesture,
  );
  set('neck', 0.012 * breath, heading * 0.21, -weight * 0.2);
  set(
    'head',
    0.025 * breath +
      talking * 0.052 * nod +
      listening * 0.065 * Math.pow(Math.max(0, Math.sin(clock * 2.7)), 4),
    heading * 0.47 + 0.02 * Math.sin(clock * 1.47),
    posing * 0.11 + idle * 0.037 * sway + 0.045 * listening,
  );
  const expressions = vrm.expressionManager;
  if (expressions) {
    const blink = clock % (3.35 + (seed % 17) * 0.082);
    expressions.setValue('blink', blink < 0.165 ? Math.sin((blink / 0.165) * Math.PI) : 0);
    expressions.setValue('aa', talking * 0.4 * Math.max(0, Math.sin(clock * 13) + 0.18 * nod));
    expressions.setValue('ih', talking * 0.22 * Math.max(0, Math.sin(clock * 9.4 + 0.9)));
    expressions.setValue(
      'happy',
      Math.max(embrace * 0.43, posing * 0.36, talking * 0.13, listening * 0.08),
    );
    expressions.setValue('relaxed', 0.06 + listening * 0.11);
  }
  // Small secondary motion relative to each strand's authored rest orientation.
  for (const { node, rest, skirt } of vrm.accents) {
    node.quaternion.copy(rest);
    node.rotateX(
      skirt
        ? 0.043 * motion * Math.sin(stride - 0.6)
        : 0.028 * Math.sin(clock * 1.9) + 0.052 * motion * Math.sin(stride - 0.4),
    );
    node.rotateZ(
      (skirt ? 0.012 : 0.035) * Math.sin(clock * 1.2 + node.position.x * 8) +
        0.02 * motion * Math.cos(stride),
    );
  }
  vrm.update(dt);
}

export function disposeAvatar(vrm) {
  VRMUtils.deepDispose(vrm.scene);
}
