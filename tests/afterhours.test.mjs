import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorldService } from '../world-service.mjs';
import { createSpatialStore } from '../dist/js/spatial/state.js';
import { advanceDue } from '../dist/js/spatial/elapsed.js';
import { INTERVAL, FIRST_MOMENT, MAX_CATCHUP } from '../dist/js/spatial/afterhours.js';
import { episodeIndex } from '../dist/js/spatial/episodes.js';
import { planTurn } from '../dist/js/spatial/life.js';

const start = 1700000000000;
function fixture(t, infer) {
  const directory = mkdtempSync(join(tmpdir(), 'origin-away-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const client = randomUUID(),
    key = randomUUID();
  let time = start;
  const now = () => time;
  const restart = () => createWorldService({ directory, now, infer });
  const service = restart();
  const store = createSpatialStore({ storage: null, now });
  t.after(() => store.dispose());
  const request = (op, extra = {}) => service.dispatch({ op, key, client, ...extra });
  const path = join(directory, key + '.json');
  const disk = () => JSON.parse(JSON.parse(readFileSync(path)).raw);
  const skip = (ms) => {
    time += ms;
  };
  request('open', { raw: store.serialize() });
  return { restart, service, request, store, skip, client, key, path, disk };
}
test('a live turn persists while the browser is gone, affects the next encounter, and survives restart', async (t) => {
  let calls = 0;
  const { request, skip, service, disk, restart, key, client } = fixture(t, async (task) => {
    calls++;
    assert.equal(task.task, 'later');
    return { choice: 'invite', text: '换一个角度，看看窗框和岸线能不能对齐。' };
  });
  request('leave');
  skip(FIRST_MOMENT - 1);
  await service.tick();
  assert.equal(disk().chapters.length, 0);
  skip(1);
  await service.tick();
  await service.tick();
  const s = disk();
  assert.equal(calls, 1);
  assert.equal(s.chapters.length, 1);
  assert.equal(s.chapters[0].catchUp, false);
  assert.equal(s.events[2].voice, 'model');
  assert.ok(
    s.events.every(
      (e) => e.background && e.witnessIds.length === 2 && !e.witnessIds.includes('self'),
    ),
  );
  assert.deepEqual(s.self.memories, []);
  const promise = s.actors[0].bonds.shiyi.promise;
  const turn = planTurn(s, { phase: 'invite', pair: ['wenxi', 'shiyi'], worldId: 'origin' });
  assert.deepEqual(turn.choices, [promise.place]);
  skip(INTERVAL);
  const recovered = restart();
  const session = recovered.dispatch({ op: 'open', key, client });
  const resumed = JSON.parse(session.raw);
  assert.equal(resumed.actors[0].bonds.shiyi.kept, 1);
  assert.equal(resumed.actors[0].bonds.shiyi.promise, null);
  assert.equal(resumed.chapters[1].previousId, s.chapters[0].id);
  assert.equal(resumed.chapters[1].catchUp, true);
  assert.equal(episodeIndex(resumed, session).away.length, 2);
  assert.equal(JSON.parse(recovered.dispatch({ op: 'open', key, client }).raw).chapters.length, 2);
});
test('defer changes trust but not visit counts. Next plan cannot postpone forever', async (t) => {
  let i = 0;
  const { request, skip, service, disk } = fixture(t, async () => ({
    choice: i++ ? 'defer' : 'invite',
    text: '等把窗边的事想明白再走吧。',
  }));
  request('leave');
  skip(FIRST_MOMENT);
  await service.tick();
  const before = disk().actors[0].bonds.shiyi;
  skip(INTERVAL);
  await service.tick();
  const s = disk();
  assert.equal(s.chapters[1].episodeTag, '改期');
  assert.equal(s.actors[0].bonds.shiyi.visits, 1);
  assert.ok(s.actors[1].bonds.wenxi.closeness < before.closeness);
  skip(INTERVAL);
  await service.tick();
  assert.equal(disk().chapters[2].episodeTag, '履约');
});
test('sleep replay is bounded, chronological, skips the controlled resident and never invents their voice', (t) => {
  const { store } = fixture(t);
  assert.ok(store.act('takeover', { id: 'shiyi' }).ok);
  const raw = store.serialize(),
    then = start + INTERVAL * 800;
  const result = advanceDue(raw, start + FIRST_MOMENT, then);
  const s = JSON.parse(result.raw);
  assert.equal(s.chapters.length, MAX_CATCHUP);
  assert.ok(
    s.chapters.every(
      (c, i) =>
        c.catchUp && c.updatedAt <= then && (!i || c.updatedAt > s.chapters[i - 1].updatedAt),
    ),
  );
  assert.ok(
    s.events
      .filter((e) => e.background)
      .every((e) => e.actorId !== 'shiyi' && !e.witnessIds.includes('shiyi')),
  );
  assert.deepEqual(advanceDue(result.raw, result.nextAt, then), result);
});
test('paused clocks, revoked clients, foreign world IDs and corrupt saves cannot replace history', async (t) => {
  const { request, service, skip, store, restart, key, path, client } = fixture(t);
  const other = randomUUID();
  request('open', { client: other });
  for (const op of ['leave', 'save', 'pulse'])
    assert.throws(() => request(op, { raw: store.serialize() }), { code: 409 });
  assert.throws(() => request('open', { key: '../unsafe' }), { code: 400 });
  store.act('setSocialEnabled', { enabled: false });
  request('leave', { client: other, raw: store.serialize() });
  skip(INTERVAL * 30);
  await service.tick();
  const paused = request('open', { client: other });
  assert.equal(JSON.parse(paused.raw).chapters.length, 0);
  writeFileSync(path, 'corrupt');
  assert.throws(() => restart().dispatch({ op: 'open', key, client, raw: store.serialize() }), {
    code: 503,
  });
  assert.equal(readFileSync(path, 'utf8'), 'corrupt');
});
test('a browser returning mid-generation wins ownership and no second visit commits', async (t) => {
  let finish;
  const { request, service, skip, disk } = fixture(
    t,
    () =>
      new Promise((r) => {
        finish = r;
      }),
  );
  request('leave');
  skip(FIRST_MOMENT);
  const job = service.tick();
  const open = request('open');
  assert.equal(JSON.parse(open.raw).chapters.length, 1);
  finish({ choice: 'invite', text: '这是一条不应该写进去的过期推理。' });
  await job;
  assert.equal(disk().chapters.length, 1);
  assert.ok(!JSON.stringify(disk()).includes('过期推理'));
});
test('lost pagehide recovers after lease expiry, missing model uses the same policy', async (t) => {
  const { skip, service, disk } = fixture(t, () => {
    throw Error('offline');
  });
  skip(35000 + FIRST_MOMENT);
  await service.tick();
  assert.equal(disk().chapters.length, 1);
  assert.equal(disk().events[2].voice, 'policy');
});
test('a real visitor suggestion affects the next location but does not insert them into the chapter', (t) => {
  const { store } = fixture(t);
  assert.ok(store.act('speak', { to: 'wenxi', text: '想听一首歌，去电台好吗？' }).ok);
  const state = JSON.parse(
    advanceDue(store.serialize(), start + FIRST_MOMENT, start + FIRST_MOMENT).raw,
  );
  assert.equal(state.events.find((e) => e.background).place, 'radio');
  assert.ok(!state.chapters.at(-1).actorIds.includes('self'));
});

test('a photo entrusted to a resident is mounted after departure without a human witness', (t) => {
  const { store } = fixture(t);
  store.act('move', { position: [-2.55, 1.8] });
  assert.ok(store.act('pickup', { item: 'photo' }).ok);
  assert.ok(store.act('give', { to: 'wenxi' }).ok);
  const resumed = JSON.parse(
    advanceDue(store.serialize(), start + FIRST_MOMENT, start + FIRST_MOMENT).raw,
  );
  assert.equal(resumed.photoOwner, 'frame');
  assert.equal(resumed.actors[0].held, null);
  assert.equal(resumed.chapters.at(-1).catchUp, true);
  assert.deepEqual(resumed.events.at(-1).witnessIds, ['wenxi']);
  assert.equal(resumed.invitations.self.worldId, 'tide');
});
test('a follow-up conversation links to the read chapter without rewriting it', (t) => {
  const { store } = fixture(t);
  store.restore(advanceDue(store.serialize(), start + FIRST_MOMENT, start + FIRST_MOMENT).raw);
  const s = store.snapshot(),
    chapter = s.chapters[0];
  store.act('move', { position: s.actors[0].position });
  const result = store.act('speak', {
    text: '你们聊到哪里了？',
    to: 'wenxi',
    chapterId: chapter.id,
  });
  assert.ok(result.ok);
  assert.match(result.reply, /约定/);
  assert.equal(store.snapshot().chapters.at(-1).previousId, chapter.id);
  assert.deepEqual(store.snapshot().chapters[0], chapter);
});
test('a walk already agreed in the foreground keeps the place and a traceable source', (t) => {
  const { store } = fixture(t);
  const s = JSON.parse(store.serialize());
  s.meetings.push({
    id: 'm',
    pair: ['wenxi', 'shiyi'],
    worldId: 'origin',
    phase: 'walk',
    place: 'radio',
    lastEvent: 'yes',
  });
  const after = JSON.parse(
    advanceDue(JSON.stringify(s), start + FIRST_MOMENT, start + FIRST_MOMENT).raw,
  );
  assert.equal(after.events[0].place, 'radio');
  assert.equal(after.events[0].sourceId, 'yes');
  assert.deepEqual(after.meetings, []);
});
