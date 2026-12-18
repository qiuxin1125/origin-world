import { createSpatialStore } from './state.js';
import { INTERVAL, MAX_CATCHUP } from './afterhours.js';

// Advance only scheduled instants. Never replay a tick already recorded on disk.
// Sleeping for months cannot generate months of fabricated dialogue on wake.
export function advanceDue(
  raw,
  nextAt,
  now,
  { interval = INTERVAL, live = false, output = null } = {},
) {
  if (nextAt == null || now < nextAt) return { raw, nextAt };
  let time =
    nextAt + Math.max(0, Math.floor((now - nextAt) / interval) + 1 - MAX_CATCHUP) * interval;
  const store = createSpatialStore({ storage: null, raw, now: () => time });
  try {
    if (!store.snapshot().socialSettings.enabled) return { raw, nextAt: null };
    for (; time <= now; time += interval) {
      const realtime = live && time === nextAt;
      const result = store.act('liveMoment', {
        interval,
        catchUp: !realtime,
        output: realtime ? output : null,
      });
      if (!result.ok) throw Error(result.error);
    }
    return { raw: store.serialize(), nextAt: time };
  } finally {
    store.dispose();
  }
}
