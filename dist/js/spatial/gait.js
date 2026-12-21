import { Vector3, Quaternion, MathUtils } from '../../vendor/three/three.module.js';

// Contact coordinates are world metres. +Z is the actor's forward direction,
// although the normalized VRM 0 skeleton faces -Z before its root correction.
const { clamp, lerp, damp } = MathUtils;
const delta = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const smooth = (t) => t * t * (3 - 2 * t);
// Limit peak swing speed with a short acceleration and a constant
// middle phase. A clipped ease-in-out can land before its foot arrives.
const ramp = (t, a) => (t < a ? (t * t) / (2 * a) : t - 0.5 * a);
const glide = (t, a) => (t < 0.5 ? ramp(t, a) / (1 - a) : 1 - ramp(1 - t, a) / (1 - a));
const up = new Vector3(0, 1, 0),
  right = new Vector3(1, 0, 0);

function locate(root, yaw, side, width, lead = 0) {
  const x = width * side,
    z = lead - 0.018;
  return {
    x: root.x + x * Math.cos(yaw) + z * Math.sin(yaw),
    z: root.z - x * Math.sin(yaw) + z * Math.cos(yaw),
    yaw,
  };
}

function localFoot(root, yaw, foot) {
  const dx = foot.x - root.x,
    dz = foot.z - root.z;
  return { x: dx * Math.cos(yaw) - dz * Math.sin(yaw), z: dx * Math.sin(yaw) + dz * Math.cos(yaw) };
}

// One planted foot and one moving foot. The support foot is never integrated
// from a velocity. It keeps its contact point until the opposite foot lands.
export function createFootsteps(length = 0.78) {
  const width = length * 0.109;
  const step = length * 0.63;
  let previous,
    swing,
    feet,
    next = 0,
    sway = 0,
    arms = 0,
    bob = 0;
  return (root, yaw, dt, walking) => {
    const travel = previous ? Math.hypot(previous.x - root.x, previous.z - root.z) : Infinity;
    const turn = previous ? delta(yaw - previous.yaw) : 0;
    previous = { x: root.x, z: root.z, yaw };
    // Teleports, world switches and the selfie camera are not giant strides.
    const reset = !feet || travel > 0.18 || Math.abs(turn) > 0.55 || dt <= 0;
    if (reset) {
      swing = null;
      feet = [1, -1].map((side) => locate(root, yaw, side, width));
      sway = arms = bob = 0;
    } else {
      const moving = walking && travel > 1e-5;
      const turning = Math.abs(turn) > dt * 1.1;
      const error = feet.map((foot, i) => {
        const ideal = locate(root, yaw, i ? -1 : 1, width);
        return (
          Math.hypot(ideal.x - foot.x, ideal.z - foot.z) + 0.065 * Math.abs(delta(yaw - foot.yaw))
        );
      });
      if (!swing && (moving || turning || Math.max(...error) > 0.025)) {
        if (error[1 - next] > error[next] + 0.03) next = 1 - next;
        const support = localFoot(root, yaw, feet[1 - next]);
        const remaining = clamp(support.z + 0.018 + step * 0.5, 0.19, step);
        const stride = Math.min(step * 0.5, 0.042 + 0.6 * remaining);
        swing = {
          from: { ...feet[next] },
          progress: 0,
          remaining,
          stride,
          walking: moving,
          height: moving
            ? 0.009 + 0.034 * (remaining / step)
            : clamp(error[next] * 0.1, 0.007, 0.016),
        };
      }
      if (swing) {
        // The first step out of a standstill covers only half a stride.
        // Pivots and a final recovery step finish even without translation.
        const s = swing;
        if (s.walking && !moving) {
          s.from = { ...feet[next] };
          s.progress = 0;
          s.walking = false;
          s.height = s.from.lift > 0.01 ? 0.008 : 0.016;
        }
        // A pivot can be followed by a short step while the torso is
        // still turning. Heading changes must not advance that step.
        const amount = s.walking ? Math.max(travel / s.remaining, dt * 1.7) : dt * 4.45;
        const u = Math.min(1, s.progress + amount);
        const side = next ? -1 : 1;
        const lead = s.walking ? s.stride + (1 - u) * s.remaining : 0;
        const goal = locate(root, yaw, side, width, lead);
        const blend = s.walking ? glide(u, 0.25) : smooth(u);
        const foot = feet[next];
        const dx = lerp(s.from.x, goal.x, blend) - foot.x;
        const dz = lerp(s.from.z, goal.z, blend) - foot.z;
        const fraction = Math.min(1, (dt * 3.66) / (Math.hypot(dx, dz) || 0.001));
        foot.x += dx * fraction;
        foot.z += dz * fraction;
        s.progress = u;
        foot.yaw = s.from.yaw + delta(yaw - s.from.yaw) * blend;
        foot.lift = s.height * Math.sin(Math.PI * u) ** 2 + (s.from.lift || 0) * (1 - blend);
        foot.pitch =
          s.height * (s.walking ? 1.48 : 0.47) * Math.sin(2 * Math.PI * u) * Math.sin(Math.PI * u) +
          (s.from.pitch || 0) * (1 - blend);
        if (u >= 1 && fraction === 1) {
          swing = null;
          next = 1 - next;
        }
      }
    }
    const pose = feet.map((foot, i) => {
      const side = i ? -1 : 1;
      const local = localFoot(root, yaw, foot);
      // A planted shoe can pivot under a sharp change of heading, but must
      // not be dragged through the opposite shin during a 180° turn.
      const x = side * clamp(side * local.x, width * 0.68, width * 1.58);
      const z = local.z;
      if (x !== local.x) {
        foot.x += (x - local.x) * Math.cos(yaw);
        foot.z -= (x - local.x) * Math.sin(yaw);
      }
      const rotation = clamp(delta(foot.yaw - yaw), -0.67, 0.67) + side * 0.075;
      // Roll around the toe at push-off. Forefoot contact stays at the
      // same spot as the heel arcs forward, rather than sinking below it.
      const roll = smooth(clamp((-z / step - 0.25) / 0.29, 0, 1)) * 0.145;
      const pitch = roll + (foot.pitch || 0);
      return { x, z, rotation, pitch, lift: foot.lift || 0 };
    });
    const weight =
      clamp(travel / (dt || 1), 0, 1) *
      (0.025 + 0.014 * Math.cos(2 * Math.PI * ((swing?.progress || 0) + 0.108)));
    bob = damp(bob, walking ? weight : 0, walking ? 31 : 10, dt);
    const target = swing ? (next ? 1 : -1) * Math.sin(Math.PI * swing.progress) : 0;
    sway = damp(sway, target, 16, dt);
    arms = damp(arms, clamp((pose[0].z - pose[1].z) / step, -1, 1), 20, dt);
    return { feet: pose, sway, arms, bob, reset };
  };
}

function leg(bones, side, scale, base, contour, originY) {
  const upper = bones.getNormalizedBoneNode(side + 'UpperLeg');
  const lower = bones.getNormalizedBoneNode(side + 'LowerLeg');
  const ankle = bones.getNormalizedBoneNode(side + 'Foot');
  const toes = bones.getNormalizedBoneNode(side + 'Toes');
  const thigh = lower.position.length(),
    shin = ankle.position.length();
  const hip = new Vector3(),
    target = new Vector3(),
    axis = new Vector3(),
    bend = new Vector3();
  const upperRest = lower.position.clone().normalize(),
    lowerRest = ankle.position.clone().normalize();
  const thighWorld = new Quaternion(),
    shinWorld = new Quaternion(),
    tilt = new Quaternion();
  const toe = Math.abs(toes?.position.z || 0.11) * scale;
  const forefoot = toe > 0.13 ? 0.212 : toe + 0.016;
  const pole = new Vector3(side === 'left' ? -0.07 : 0.07, 0, -1);
  return {
    length: (thigh + shin) * scale,
    aim(hips, foot) {
      hip.copy(upper.position).applyQuaternion(hips.quaternion).add(hips.position);
      const { pitch, rotation } = foot;
      const sin = Math.sin(pitch),
        cos = Math.cos(pitch);
      let pivot = pitch >= 0 ? forefoot : -0.05;
      let depth = base,
        contact = base * cos + pivot * sin;
      if (contour?.length) {
        contact = -Infinity;
        for (const point of contour) {
          const height = point.y * cos + point.z * sin;
          if (height > contact) {
            contact = height;
            pivot = point.z;
            depth = point.y;
          }
        }
        contact -= originY;
      }
      const arc = pivot * (1 - cos) + depth * sin;
      const height = contact + foot.lift;
      target.set(
        -(foot.x + Math.sin(rotation) * arc),
        height,
        -(foot.z + Math.cos(rotation) * arc),
      );
      target.multiplyScalar(1 / scale);
      const radius = thigh + shin - 0.0017;
      const reach = Math.sqrt(
        Math.max(0, radius ** 2 - (hip.x - target.x) ** 2 - (hip.z - target.z) ** 2),
      );
      return target.y + reach - hip.y;
    },
    solve(hips, drop, foot) {
      hip.y += drop;
      axis.subVectors(target, hip);
      const d = clamp(axis.length(), Math.abs(thigh - shin) + 1e-5, thigh + shin - 1e-5);
      axis.normalize();
      // Project the forward knee pole onto the plane perpendicular to the
      // hip-ankle line. The plus branch can never fold the knee backwards.
      const span = (thigh ** 2 - shin ** 2 + d ** 2) / (2 * d);
      const radius = Math.sqrt(Math.max(0, thigh ** 2 - span ** 2));
      bend
        .copy(pole)
        .addScaledVector(axis, -pole.dot(axis))
        .normalize()
        .multiplyScalar(radius)
        .addScaledVector(axis, span);
      axis.multiplyScalar(d).sub(bend).normalize();
      thighWorld.setFromUnitVectors(upperRest, bend.normalize());
      shinWorld.setFromUnitVectors(lowerRest, axis);
      upper.quaternion.copy(hips.quaternion).invert().multiply(thighWorld);
      lower.quaternion.copy(thighWorld).invert().multiply(shinWorld);
      ankle.quaternion
        .copy(shinWorld)
        .invert()
        .multiply(tilt.setFromAxisAngle(up, foot.rotation))
        .multiply(tilt.setFromAxisAngle(right, -foot.pitch));
    },
  };
}

// Calibrate from the actual normalized rig, before it takes its first pose.
// Positions are converted once from scene metres to the VRM's own scale.
export function createGait(vrm, soles) {
  const bones = vrm.humanoid;
  const hips = bones.getNormalizedBoneNode('hips');
  const rest = hips.position.clone(),
    scale = vrm.scene.scale.x;
  const originY = vrm.scene.position.y;
  const legs = ['left', 'right'].map((side, index) =>
    leg(
      bones,
      side,
      scale,
      bones.getNormalizedBoneNode(side + 'Foot').getWorldPosition(new Vector3()).y - originY,
      soles?.[index],
      originY,
    ),
  );
  const cadence = createFootsteps(legs[0].length);
  let lastDrop;
  return (group, state, dt, weight) => {
    const pose = cadence(group.position, group.rotation.y, dt, state.walking);
    vrm.scene.position.y = originY + (state.groundY || 0);
    hips.position.copy(rest);
    hips.position.x -= (0.024 * pose.sway + weight * 0.28) / scale;
    hips.rotation.set(0, -0.078 * pose.arms, weight * 0.32 + 0.017 * pose.sway);
    const left = legs[0].aim(hips, pose.feet[0]);
    const right = legs[1].aim(hips, pose.feet[1]);
    const slack = 0.012 / scale;
    const blend = Math.max(0, slack - Math.abs(left - right));
    const limit = Math.min(left, right) - blend ** 2 / (4 * slack);
    const pelvis = -pose.bob / scale;
    const overlap = Math.max(0, slack - Math.abs(pelvis - limit));
    const target = clamp(Math.min(limit, pelvis) - overlap ** 2 / (4 * slack), -0.065 / scale, 0);
    // The support leg sets a hard upper bound on hip height. When
    // that constraint releases, rise gradually instead of snapping up.
    const drop =
      !pose.reset && lastDrop < target
        ? Math.min(lastDrop + (dt * 0.24) / scale, damp(lastDrop, target, 25, dt))
        : target;
    lastDrop = drop;
    hips.position.y += drop;
    legs[0].solve(hips, drop, pose.feet[0]);
    legs[1].solve(hips, drop, pose.feet[1]);
    return pose;
  };
}
