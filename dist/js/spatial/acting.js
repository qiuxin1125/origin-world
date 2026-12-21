import { MathUtils } from '../../vendor/three/three.module.js';

const { clamp, damp, smoothstep } = MathUtils;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const pulse = (t, start, apex, end) => smoothstep(t, start, apex) * (1 - smoothstep(t, apex, end));
const voices = ['aa', 'ih', 'ee', 'ou', 'oh'];

// Timing controls the weight of a gesture, not the amplitude of a looping wave.
// A punctuation mark releases the lips and separates otherwise connected beats.
function phrase(line, seed) {
  const units = [];
  let t = 0;
  for (const glyph of Array.from(line || '').slice(0, 240)) {
    const n = glyph.codePointAt(0);
    const pause = /[，。？！、：；,.!?…\s]/.test(glyph);
    const duration = pause ? 0.29 : 0.15 + ((n + seed) % 7) * 0.013;
    units.push({ start: t, duration, vowel: pause ? null : voices[n % voices.length] });
    t += duration;
  }
  // Match the reading time of the speech bubble, including short interjections.
  const scale = clamp((2.8 + units.length * 0.1) / Math.max(0.1, t), 0.55, 1.18);
  for (const unit of units) {
    unit.start *= scale;
    unit.duration *= scale;
  }
  return units;
}

// One controller per VRM. Delayed gaze, blink, nod and gesture envelopes belong
// to the actor, so a new addressee cannot inherit another resident's animation.
export function createPerformance(id, eyeHeight) {
  const side = id === 'shiyi' || id === 'forest-post' ? -1 : 1;
  const vitality = { wenxi: 0.81, shiyi: 1.08, post: 0.7, 'forest-post': 0.97 }[id] || 0.9;
  let line,
    syllables = [],
    beat = 0,
    elapsed = 0,
    attending = 0,
    takingTurn = false,
    looking = false;
  let blinkTime,
    blinks = 0,
    lastYaw,
    neck = 0,
    gaze = 0,
    pitch = 0,
    eyeX = 0,
    eyeY = 0,
    torsion = 0,
    guard = 0,
    ease = 0,
    focus = 0;
  return (state, group, dt, clock) => {
    const { talking, listening, motion, lookAt, carry, posing, embrace, seed } = state;
    const idle = 1 - motion,
      free = (1 - carry) * (1 - embrace) * (1 - posing);
    const mood = state.mood;
    guard = damp(guard, mood === 'guarded' ? 1 : 0, 5, dt);
    ease = damp(ease, mood === 'relieved' ? 1 : 0, 4, dt);
    focus = damp(focus, mood === 'intent' ? 1 : 0, 6, dt);
    const speaking = talking > 0.05;
    if (speaking && (!takingTurn || line !== state.line)) {
      line = state.line;
      syllables = phrase(line, seed);
      beat = 0;
      elapsed = 0;
    }
    takingTurn = speaking;
    elapsed += dt;
    const engaged = listening > 0.12 && !speaking;
    if (engaged && !looking) attending = 0;
    looking = engaged;
    attending += dt;
    while (beat + 1 < syllables.length && elapsed >= syllables[beat + 1].start) beat++;
    const unit = syllables[beat];
    const vowel = unit?.vowel || 'aa';
    const aperture = unit
      ? unit.vowel
        ? pulse((elapsed - unit.start) / unit.duration, 0, 0.4, 1)
        : 0
      : Math.max(0, Math.sin(24 * elapsed) + 0.16 * Math.sin(10 * elapsed));
    const accent = talking * idle * free * vitality;
    const gesture =
      accent *
      (1 - 0.32 * guard) *
      (0.98 * pulse(elapsed, 0.06, 0.65, 1.94) +
        0.63 * pulse(elapsed, 2.17, 2.83, 4.32) +
        0.48 * pulse(elapsed, 4.84, 5.3, 6.33));
    const nod =
      idle *
      (listening *
        (pulse(attending, 0.23, 0.56, 0.94) + 0.57 * pulse(attending, 2.69, 3.03, 3.61)) +
        talking *
          (0.82 * pulse(elapsed, 0.12, 0.47, 0.87) + 0.54 * pulse(elapsed, 2.26, 2.7, 3.1)));
    const yaw = group.rotation.y;
    const spin = lastYaw == null ? 0 : wrap(yaw - lastYaw);
    lastYaw = yaw;
    torsion = damp(
      torsion,
      Math.abs(spin) < 0.55 ? clamp(spin / Math.max(dt, 0.001), -4, 4) : 0,
      10,
      dt,
    );
    const shift = idle * Math.sin(clock * 0.64 + (seed % 13));
    const away = guard * idle * (0.38 + 0.62 * pulse(clock % 4.57, 0.27, 1.22, 2.82));
    const dx = lookAt ? lookAt.x - group.position.x : 0,
      dz = lookAt ? lookAt.z - group.position.z : 0;
    const direction = lookAt ? clamp(wrap(Math.atan2(dx, dz) - yaw), -0.85, 0.85) : 0.08 * shift;
    const lift = lookAt
      ? clamp(
          Math.atan2(
            (lookAt.y ?? 1.55) - (eyeHeight + (state.groundY || 0)),
            Math.max(0.52, Math.hypot(dx, dz)),
          ),
          -0.27,
          0.27,
        )
      : 0;
    const desired = clamp(
      direction + 0.042 * torsion + side * (0.29 * away + 0.018 * idle * Math.sin(clock * 2.19)),
      -0.93,
      0.93,
    );
    const vertical = clamp(
      lift - 0.18 * away - 0.23 * carry * idle * (1 - talking) - 0.055 * focus * idle,
      -0.39,
      0.32,
    );
    neck = damp(neck, desired * 0.35, 5, dt);
    gaze = damp(gaze, desired * 0.51, 9, dt);
    pitch = damp(pitch, vertical * 0.8, 9, dt);
    // Eyes arrive ahead of the head. Keep their residual motion anatomically small.
    eyeX = damp(eyeX, clamp(desired - neck - gaze, -0.17, 0.17), 24, dt);
    eyeY = damp(eyeY, clamp(vertical - pitch, -0.12, 0.12), 24, dt);
    blinkTime ??= -(0.92 + (seed % 29) * 0.075);
    blinkTime += dt;
    if (blinkTime > 0.186) {
      blinks++;
      blinkTime = -(2.7 + 1.25 * Math.sin(blinks * 2.3 + (seed % 11)) + 0.4 * focus);
    }
    const blink = pulse(blinkTime, 0, 0.063, 0.184);
    const breath = Math.sin(clock * (1.43 + vitality * 0.29) + 0.28 * Math.sin(clock * 0.77));
    return {
      side,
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
      blink,
      breath,
      vowel,
      mouth: clamp(aperture * talking * (0.51 - 0.14 * guard), 0, 0.57),
      weight: idle * (0.052 * shift + side * (0.048 * guard - 0.022 * ease)),
    };
  };
}

export function express(manager, act, state, dt) {
  if (!manager) return;
  const { guard, ease, focus, blink, mouth, vowel } = act;
  const { posing, embrace, talking, listening } = state;
  // VRM 0's full-face targets move the eyelids and mouth too. Cross-fade
  // rather than stacking two closed-lid shapes on top of a blink.
  manager.setValue('blink', blink);
  const face = (1 - blink * 0.88) * (1 - mouth * 0.42);
  manager.setValue(
    'happy',
    face * Math.max(embrace * 0.46, posing * 0.43, ease * 0.34, talking * 0.07 * (1 - guard)),
  );
  manager.setValue('relaxed', face * (0.03 + 0.18 * ease + 0.09 * listening * (1 - guard)));
  manager.setValue('angry', face * (0.31 * guard + 0.22 * focus));
  manager.setValue('sad', face * 0.23 * guard);
  for (const key of voices)
    manager.setValue(key, damp(manager.getValue(key) || 0, key === vowel ? mouth : 0, 26, dt));
}

// Hand poses share a single budget. Stow a held photograph for a hug or
// a portrait and resume the grip afterwards, without losing ownership.
export function handTargets(carrying, pose, affectionate = false) {
  if (pose === 'photoTogether') return { carry: 0, embrace: 0, posing: 1 };
  if (affectionate || pose === 'hug') return { carry: 0, embrace: 1, posing: 0 };
  return { carry: carrying ? 1 : 0, embrace: 0, posing: 0 };
}
