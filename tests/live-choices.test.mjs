import test from 'node:test';
import assert from 'node:assert/strict';
import { createDirector } from '../dist/js/spatial/director.js';
import { createSpatialStore } from '../dist/js/spatial/state.js';
import { adviceFor, byId } from '../dist/js/spatial/ambitions.js';
import { destination, choosePartner, personalContext } from '../dist/js/spatial/life.js';
import { ONSITE_INTERVAL, onsitePlan, suggestions } from '../dist/js/spatial/onsite.js';

function world() {
  let now = 1000000;
  const store = createSpatialStore({ storage: null, now: () => now });
  const { snapshot, act } = store;
  const send = (type, data) => {
    const result = act(type, data);
    assert.ok(result.ok, type + ' ' + result.error);
    return result;
  };
  const plan = () => onsitePlan(snapshot(), now);
  assert.equal(plan(), null);
  send('liveMoment');
  assert.equal(plan(), null); // the old promise still takes priority
  now += 3300000;
  send('liveMoment');
  const move = (actorId, position) => send('move', { actorId, position });
  const arrive = () => {
    const { walk } = plan();
    for (const who of walk.pair) move(who, destination(walk, who));
    assert.ok(plan().ready);
    return walk.token;
  };
  const take = (output) => send('onsiteChoice', { token: arrive(), output });
  const wait = (ms = ONSITE_INTERVAL) => (now += ms);
  return { store, plan, move, arrive, act, send, snapshot, take, wait };
}

test('the scene really needs both residents and keeps only public actions in a nearby memory', () => {
  const { plan, arrive, act, send, move, snapshot, wait } = world();
  const {
    walk,
    plan: { a, b },
  } = plan();
  move(a.id, [0, 5]);
  assert.equal(act('onsiteChoice', { token: walk.token }).ok, false);
  const token = arrive();
  const [x, z] = destination(walk, a.id);
  move('self', [x, z + 1]);
  const before = snapshot();
  send('onsiteChoice', { token });
  const s = snapshot(),
    c = s.chapters.at(-1);
  assert.equal(c.onsite, true);
  assert.equal(c.background, false);
  assert.deepEqual(c.actorIds, [a.id, b.id]);
  assert.deepEqual(s.positions, before.positions);
  assert.equal(s.chapters.length, before.chapters.length + 1);
  const events = s.events.slice(before.events.length);
  assert.deepEqual(events[0].witnessIds, [a.id]);
  assert.ok(events.at(-1).witnessIds.includes('self'));
  assert.equal(s.self.memories.at(-1).text, events.at(-1).text);
  assert.ok(!personalContext(s, byId(s, a.id), s.self).includes(events[0].text));
  assert.equal(act('onsiteChoice', { token }).ok, false);
  wait(ONSITE_INTERVAL - 1);
  assert.equal(plan(), null);
  wait(1);
  assert.equal(plan().plan.a.id, b.id);
});

test('a wall, leaving earshot, being busy, pausing and taking control invalidate the scene', () => {
  for (const step of ['collision', 'moved', 'busy', 'paused', 'controlled']) {
    const { arrive, act, send, move, snapshot, plan } = world();
    const token = arrive();
    const { a, b } = plan().plan;
    if (step === 'collision') {
      // The cabinet behind the radio intersects their otherwise short line.
      assert.equal(plan().walk.place, 'radio');
      move(a.id, [2.8, -3.64]);
      move(b.id, [4.65, -3.33]);
    }
    if (step === 'moved') move(a.id, [0, 5]);
    if (step === 'busy') {
      const [x, z] = a.position;
      move('self', [x, z + 1]);
      send('meet', { to: a.id, place: 'table' });
    }
    if (step === 'paused') send('setSocialEnabled', { enabled: false });
    if (step === 'controlled') send('takeover', { id: 'shiyi' });
    const before = snapshot();
    assert.equal(act('onsiteChoice', { token }).ok, false, step);
    assert.deepEqual(snapshot(), before);
  }
  const w = world();
  w.move('self', [0, 10]);
  w.take();
  assert.deepEqual(w.snapshot().self.memories, []);
});

test('a visitor can influence the pending decision without writing it, and advice is consumed once', () => {
  for (const intent of ['verify', 'protect']) {
    const w = world();
    w.take({ choice: 'entrust' });
    w.wait();
    const before = w.snapshot(),
      previous = before.chapters.at(-1);
    const {
      walk,
      plan: { a, b, w: project },
    } = w.plan();
    const [x, z] = a.position;
    w.move('self', [x, z + 1]);
    const ask = (text) => w.send('speak', { text, to: a.id, chapterId: previous.id });
    const question = ask('你说的「先别公开」，后来呢？');
    assert.equal(question.adviceId, undefined);
    const options = suggestions(before, a, b, project);
    const [, message] = options.find(([, text]) => adviceFor(text) === intent);
    const { eventId, adviceId } = ask(message);
    assert.equal(adviceId, eventId);
    assert.equal(byId(w.snapshot(), a.id).advice.projectId, project.projectId);
    assert.equal(w.act('onsiteChoice', { token: walk.token }).ok, false);
    w.take();
    const state = w.snapshot();
    assert.deepEqual(
      state.chapters.find((c) => c.id === previous.id),
      previous,
    );
    const c = state.chapters.at(-1);
    assert.equal(c.previousId, previous.id);
    assert.equal(c.decision.adviceId, eventId);
    assert.equal(c.decision.heeded, true);
    assert.equal(c.decision.action, intent === 'verify' ? 'amend' : 'refuse');
    assert.equal(byId(state, a.id).advice, undefined);
  }
});

test('a refusal blocks an automatic walk, a hug and a post-induced approach after takeover', () => {
  const w = world();
  w.take({ choice: 'entrust' });
  w.wait();
  w.take({ choice: 'refuse' });
  w.wait();
  const s = w.snapshot(),
    decision = s.chapters.at(-1).decision;
  assert.equal(decision.actorId, 'wenxi');
  assert.equal(choosePartner(s, Date.now()), undefined);
  const old = byId(s, 'wenxi').attitude.shiyi;
  w.send('takeover', { id: 'shiyi' });
  const hug = w.send('inviteAffection', { to: 'wenxi', gesture: 'hug' });
  assert.equal(hug.accepted, false);
  w.send('publishPost', { text: '这里有我新拍的海岸照片。' });
  w.wait(31000);
  w.send('socialPulse');
  assert.equal(byId(w.snapshot(), 'wenxi').socialIntent, null);
  assert.deepEqual(byId(w.snapshot(), 'wenxi').attitude.shiyi, old);
});

test('going to find the responder leaves room to speak, then resumes the same scene', async (t) => {
  const w = world();
  w.take({ choice: 'entrust' });
  w.wait();
  const {
    plan: { a },
    walk,
  } = w.plan();
  const chapter = w.snapshot().chapters.at(-1);
  const { location, document } = globalThis;
  t.after(() => {
    if (location) globalThis.location = location;
    else delete globalThis.location;
    if (document) globalThis.document = document;
    else delete globalThis.document;
  });
  globalThis.location = { hostname: 'example.com' };
  globalThis.document = { hidden: false };
  const director = createDirector(
    w.store,
    w.snapshot,
    () => true,
    () => {},
    () => false,
  );
  director.holdForAdvice(a.id);
  director.tick(Date.now(), false);
  await Promise.resolve();
  assert.deepEqual(w.snapshot().chapters.at(-1), chapter);
  const [x, z] = destination(walk, a.id);
  w.move('self', [x, z + 1]);
  w.send('speak', { to: a.id, text: '先核对原件', chapterId: chapter.id });
  director.tick(Date.now(), false);
  await Promise.resolve();
  const follow = w.snapshot().chapters.at(-1);
  assert.ok(follow.onsite);
  assert.equal(follow.decision.action, 'amend');
  assert.equal(follow.previousId, chapter.id);
});

test('an old chapter still accepts questions but cannot alter a new project', () => {
  const w = world();
  w.take({ choice: 'entrust' });
  const first = w.snapshot().chapters.at(-1);
  for (const choice of ['refuse', 'rewrite', 'retry']) {
    w.wait();
    w.take({ choice });
  }
  const s = w.snapshot();
  assert.ok(s.works[0].closed);
  const [x, z] = byId(s, 'wenxi').position;
  w.move('self', [x, z + 1]);
  const response = w.send('speak', { to: 'wenxi', text: '试试公开呢？', chapterId: first.id });
  assert.equal(response.adviceId, undefined);
  assert.equal(byId(w.snapshot(), 'wenxi').advice, undefined);
  assert.equal(w.snapshot().chapters.at(-1).previousId, first.id);
});
