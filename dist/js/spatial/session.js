import { advanceDue } from './elapsed.js';
import { FIRST_MOMENT } from './afterhours.js';

const endpoint = 'api/world';
const prefix = 'origin-world.session.';
const headers = { 'Content-Type': 'application/json' };
function read(key) {
  try {
    return localStorage.getItem(prefix + key);
  } catch {
    return null;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(prefix + key, value);
    return true;
  } catch {
    return false;
  }
}

export async function connectWorld(store) {
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const key = read('key') || crypto.randomUUID?.();
  const available = local && key && save('key', key);
  let acknowledged,
    client,
    generation = 0,
    hooks = {},
    timer,
    dirty = false,
    saving = false,
    takeover = false;
  const session = { background: false, active: false, awaySince: null, awayUntil: null, bind };
  async function send(op, extra = {}) {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ key, client, op, ...extra }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw Object.assign(Error('存档未同步'), { status: r.status });
    return r.json();
  }
  function resumeStatic() {
    const now = Date.now(),
      since = Number(read('left'));
    if (since > 0 && now - since >= FIRST_MOMENT) {
      const result = advanceDue(store.serialize(), since + FIRST_MOMENT, now);
      store.restore(result.raw);
      save('last', since);
    }
    session.awaySince = Number(read('last')) || null;
    session.awayUntil = now;
    save('left', 0);
  }
  async function open() {
    const epoch = ++generation;
    lastBeat = Date.now();
    store.suspend(true);
    session.active = false;
    takeover = false;
    client = available ? crypto.randomUUID() : null;
    const raw = store.serialize();
    let data;
    if (available) {
      try {
        data = await send('open', { raw, base: acknowledged ?? Number(read('base')) });
      } catch (e) {
        if (epoch !== generation) return;
        if (
          read('connected') === 'yes' ||
          (e.status >= 500 && e.status !== 501) ||
          e.status === 413
        ) {
          hooks.notify?.('无法同步，本机进度已保护。正在重连…');
          session.background = false;
          session.error = '正在重连本机世界，已保留上次存档';
          return;
        }
      }
    }
    if (epoch !== generation) return;
    session.background = !!data;
    session.error = null;
    if (data) {
      save('connected', 'yes');
      acknowledged = data.revision;
      save('base', data.revision);
      session.awaySince = data.awaySince;
      session.awayUntil = data.awayUntil;
      if (data.raw !== raw || hooks.resume) store.restore(data.raw);
    } else resumeStatic();
    session.active = true;
    dirty = false;
    store.suspend(false);
    if (document.hidden && hooks.leave) leave();
    else hooks.resume?.();
  }
  async function sync() {
    if (!session.active || !session.background || saving) return;
    const epoch = generation;
    saving = true;
    dirty = false;
    const raw = store.serialize();
    try {
      const changed = JSON.parse(raw).revision !== acknowledged;
      const data = await send(changed ? 'save' : 'pulse', changed ? { raw } : {});
      if (epoch === generation) {
        acknowledged = data.revision;
        save('base', data.revision);
      }
    } catch (error) {
      if (epoch !== generation) return;
      if (error.status === 409) {
        session.active = false;
        store.suspend(true);
        takeover = true;
        hooks.notify?.('进度已切换，点击画面取回最新现场。');
        if (document.hasFocus() && Date.now() - lastBeat > 30000) void open();
      } else {
        hooks.notify?.('存档暂未同步，请保留此页面。');
      }
    } finally {
      saving = false;
      if (dirty && session.active) schedule();
    }
  }
  function schedule() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(sync, 130);
  }
  function leave() {
    if (!session.active) return;
    hooks.leave?.();
    clearTimeout(timer);
    generation++;
    session.active = false;
    store.suspend(true);
    if (!session.background) {
      save('left', Date.now());
      return;
    }
    const raw = store.serialize();
    const leave = { key, client, op: 'leave' };
    const beacon = (data) =>
      navigator.sendBeacon(
        endpoint,
        new Blob([JSON.stringify(data)], { type: 'application/json' }),
      );
    try {
      if (raw.length <= 60000 && beacon({ ...leave, raw })) return;
    } catch {
      /* An oversized snapshot can still be saved by a hidden tab. */
    }
    if (!dirty && !saving && JSON.parse(raw).revision === acknowledged) {
      beacon(leave);
      return;
    }
    const release = () => beacon(leave);
    // Keepalive has a shared 64 KiB browser budget. For a photo-heavy world,
    // a hidden tab can still finish a normal upload. A killed tab expires.
    void send('leave', { raw }).catch(release);
  }
  let lastBeat = Date.now();
  function bind(callbacks) {
    hooks = callbacks;
    store.subscribe((_, event) => {
      if (session.active && session.background && event.type !== 'resume') schedule();
    });
    const resume = () => {
      if (!document.hidden && !session.active) void open();
    };
    addEventListener('pagehide', leave);
    addEventListener('pageshow', (e) => {
      if (e.persisted) resume();
    });
    addEventListener('focus', () => {
      if (takeover) resume();
    });
    addEventListener(
      'pointerdown',
      () => {
        if (takeover) resume();
      },
      true,
    );
    document.addEventListener('visibilitychange', () => (document.hidden ? leave() : resume()));
    setInterval(() => {
      if (document.hidden) return;
      if (session.error) resume();
      else if (Date.now() - lastBeat > 30000 && session.background && session.active) void open();
      else void sync();
      lastBeat = Date.now();
    }, 9000);
    if (document.hidden) leave();
  }
  await open();
  return session;
}
