import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSpatialStore } from './dist/js/spatial/state.js';
import { advanceDue } from './dist/js/spatial/elapsed.js';
import { INTERVAL, FIRST_MOMENT, residentRequest } from './dist/js/spatial/afterhours.js';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const limit = 16 * 1024 * 1024;
const invalid = (code) => {
  throw Object.assign(Error('World request rejected'), { code });
};
const validId = (value) => typeof value === 'string' && uuid.test(value);

function validate(raw) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > limit) invalid(413);
  let store;
  try {
    store = createSpatialStore({ raw, storage: null });
    const s = store.snapshot();
    if (
      !Number.isSafeInteger(s.revision) ||
      s.revision < 0 ||
      s.actors.length > 100 ||
      !Array.isArray(s.chapters) ||
      !Array.isArray(s.meetings) ||
      !s.actors.every(
        (a) =>
          typeof a.goal === 'string' &&
          Array.isArray(a.memories) &&
          Array.isArray(a.social.interests) &&
          s.positions[a.id] &&
          ['origin', 'tide', 'forest'].includes(a.worldId),
      )
    )
      invalid(422);
    return s;
  } catch {
    invalid(422);
  } finally {
    store?.dispose();
  }
}

// Each browser owns a separate local world. A foreground lease and the offline
// clock never write concurrently. Disk commit precedes acknowledgement.
export function createWorldService({
  directory,
  now = Date.now,
  infer,
  interval = INTERVAL,
  first = FIRST_MOMENT,
  lease = 35000,
}) {
  if (![first, interval, lease].every((x) => Number.isSafeInteger(x) && x > 0))
    throw Error('Invalid world cadence');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const worlds = new Map(),
    busy = new Set(),
    broken = new Set();
  const file = (key) => join(directory, key + '.json');
  for (const name of readdirSync(directory)) {
    const key = name.slice(0, -5);
    if (!validId(key) || !name.endsWith('.json')) continue;
    try {
      const data = JSON.parse(readFileSync(file(key), 'utf8'));
      validate(data.raw);
      if (
        ![data.nextAt, data.expires, data.away].every((x) => x === null || Number.isSafeInteger(x))
      )
        invalid(422);
      worlds.set(key, data);
    } catch {
      broken.add(key);
      console.error('一个世界存档无法读取，已保留原文件。');
    }
  }
  function commit(key, world) {
    if (Buffer.byteLength(world.raw) > limit) invalid(413);
    world.persistedAt = now();
    const tmp = file(key) + '.tmp';
    writeFileSync(tmp, JSON.stringify(world), { mode: 0o600, flush: true });
    renameSync(tmp, file(key));
    worlds.set(key, world);
  }
  function release(w, time) {
    return {
      ...w,
      client: null,
      expires: null,
      away: time,
      nextAt: w.enabled ? time + first : null,
    };
  }
  function progress(w, time, live = false, output = null) {
    if (w.nextAt == null || w.nextAt > time) return w;
    const advanced = advanceDue(w.raw, w.nextAt, time, { interval, live, output });
    return { ...w, ...advanced, latest: w.away };
  }
  function dispatch({ key, client, op, raw, base }) {
    if (!validId(key) || !validId(client) || !['open', 'save', 'leave', 'pulse'].includes(op))
      invalid(400);
    if (broken.has(key)) invalid(503);
    const time = now();
    let w = worlds.get(key);
    if (w?.client && w.expires <= time) w = release(w, w.expires);
    if (op === 'open') {
      if (!w) {
        if (worlds.size >= 64) invalid(429);
        const seed = validate(raw);
        w = {
          raw,
          enabled: seed.socialSettings.enabled,
          client: null,
          away: null,
          nextAt: null,
          latest: null,
        };
      } else if (!w.client && raw && Number.isSafeInteger(base)) {
        // A final keepalive larger than the browser's beacon budget may have
        // been skipped. Recover only against the exact last acknowledged revision.
        const current = JSON.parse(w.raw);
        if (
          current.revision === base &&
          current.revision < JSON.parse(raw).revision &&
          w.latest !== w.away
        ) {
          const recovered = validate(raw);
          w = {
            ...w,
            raw,
            enabled: recovered.socialSettings.enabled,
            nextAt: recovered.socialSettings.enabled ? w.away + first : null,
          };
        }
      }
      w = progress(w, time);
      const next = { ...w, client, expires: time + lease, away: null, nextAt: null };
      commit(key, next);
      return {
        raw: next.raw,
        awaySince: next.latest,
        awayUntil: time,
        revision: JSON.parse(next.raw).revision,
      };
    }
    if (!w || w.client !== client) invalid(409);
    if (raw != null && op !== 'pulse') {
      const incoming = validate(raw);
      if (incoming.revision > JSON.parse(w.raw).revision)
        w = { ...w, raw, enabled: incoming.socialSettings.enabled };
      else if (op === 'save' && incoming.revision < JSON.parse(w.raw).revision) invalid(409);
    }
    const next = op === 'leave' ? release(w, time) : { ...w, expires: time + lease };
    if (op === 'pulse' && time - (w.persistedAt || 0) < 20000) worlds.set(key, next);
    else commit(key, next);
    return { revision: JSON.parse(w.raw).revision };
  }
  async function tick() {
    const time = now();
    for (let [key, w] of worlds) {
      if (busy.has(key)) continue;
      try {
        if (w.client && w.expires <= time) {
          w = release(w, w.expires);
          commit(key, w);
        }
        if (w.client || w.nextAt == null || w.nextAt > time) continue;
        busy.add(key);
        const live = time - w.nextAt < Math.min(30000, interval);
        let output = null;
        if (live && infer) {
          const request = residentRequest(JSON.parse(w.raw), w.nextAt, interval);
          try {
            if (request) output = await infer(request);
          } catch {
            /* The same decision has a local policy. */
          }
        }
        // Opening the page during inference invalidates the entire pending turn.
        if (worlds.get(key) === w) commit(key, progress(w, time, live, output));
      } catch {
        console.error('本轮居民行动未存入，已保留上一次进度。');
      } finally {
        busy.delete(key);
      }
    }
  }
  async function handle(req, res) {
    function reply(code, data = {}) {
      res
        .writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify(data));
    }
    const host = req.headers.host || '';
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || req.headers.origin !== 'http://' + host)
      return reply(403);
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json')
      return reply(400);
    try {
      const chunks = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > limit * 2) return reply(413);
        chunks.push(part);
      }
      reply(200, dispatch(JSON.parse(Buffer.concat(chunks).toString())));
    } catch (e) {
      reply(
        Number.isInteger(e.code) && e.code >= 400 && e.code < 600
          ? e.code
          : e instanceof SyntaxError
            ? 400
            : 500,
      );
    }
  }
  return { handle, dispatch, tick };
}
