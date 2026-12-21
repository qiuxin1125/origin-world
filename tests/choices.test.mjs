import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpatialStore } from '../dist/js/spatial/state.js';
import { INTERVAL, residentRequest } from '../dist/js/spatial/afterhours.js';
import { alternatives } from '../dist/js/spatial/choices.js';
import { blocked, beginnings, byId } from '../dist/js/spatial/ambitions.js';
import { validTask } from '../inference.mjs';
import { audit } from './audit.mjs';

function fixture() {
  const s = JSON.parse(createSpatialStore({ storage: null, now: () => 1000 }).serialize());
  const witnessIds = ['shiyi', 'wenxi'];
  s.events.push({
    id: 'one',
    time: 500,
    type: 'reflection',
    actorId: 'shiyi',
    actorName: '拾一',
    text: '我带一张照片过来。',
    worldId: 'origin',
    to: 'wenxi',
    witnessIds,
  });
  s.chapters.push({
    id: 'origin',
    actorIds: witnessIds,
    sourceEventIds: ['one'],
    background: true,
    updatedAt: 501,
  });
  return s;
}
function clock(s) {
  let now = s.updatedAt + INTERVAL;
  const store = createSpatialStore({ storage: null, now: () => now, raw: JSON.stringify(s) });
  const step = (output) => {
    const r = store.act('liveMoment', { output, catchUp: !output });
    assert.ok(r.ok, r.error);
    now += INTERVAL;
    const after = store.snapshot();
    return r.changed === false ? null : after.chapters.at(-1);
  };
  return { step, state: store.snapshot, request: () => residentRequest(store.snapshot(), now) };
}
test('only a witness may question missing work, with a traceable parent and no retroactive edits', () => {
  const s = fixture(),
    a = byId(s, 'wenxi');
  assert.ok(beginnings(s, a).some((w) => w.missing));
  assert.ok(!beginnings(s, byId(s, 'post')).some((w) => w.missing));
  const c = clock(s);
  assert.ok(validTask(c.request()));
  const ep = c.step({ choice: 'publish', text: '我们已经一起签了名。' });
  assert.equal(ep.previousId, 'origin');
  assert.equal(ep.decision.action, 'challenge');
  assert.notEqual(ep.decision.delta.trust, ep.decision.otherDelta.trust);
  assert.equal(c.state().events[1].sourceId, 'one');
  assert.deepEqual(c.state().chapters[0], s.chapters[0]);
  assert.equal(c.state().readingDesk, undefined);
  s.events.push({ ...s.events[0], id: 'two', time: 900, type: 'give' });
  assert.ok(!beginnings(s, a).some((w) => w.missing));
  s.events[0].witnessIds = ['shiyi'];
  s.events.pop();
  assert.ok(!beginnings(s, a).some((w) => w.missing));
});

test('forks of one scene choose different responses, with conflicting prose rejected', () => {
  const first = clock(fixture());
  first.step();
  const ready = first.state(),
    two = clock(ready),
    one = clock(ready);
  const more = two.step({ choice: 'correct', text: '我没交给你那张照片。' });
  const less = one.step({ choice: 'defend', text: '我们已经一起签了名。' });
  assert.equal(more.decision.action, 'correct');
  assert.equal(less.decision.action, 'defend');
  assert.doesNotMatch(less.summary, /已经一起签/);
  assert.ok(
    byId(two.state(), 'wenxi').bonds.shiyi.trust > byId(one.state(), 'wenxi').bonds.shiyi.trust,
  );
  assert.ok(!one.request().choices.includes('publish'));
  assert.deepEqual(ready.chapters, first.state().chapters);
});

test('trust, tension and a refusal by either party constrain available actions', () => {
  const s = fixture(),
    a = byId(s, 'shiyi'),
    b = byId(s, 'wenxi');
  const w = { owner: a.id, kind: 'portrait', title: '示例', place: 'radio' };
  const choices = () => alternatives(s, { a, b, w }).map((o) => o.code);
  a.bonds[b.id] = { trust: 85 };
  b.bonds[a.id] = { trust: 50 };
  assert.equal(choices()[0], 'entrust');
  a.bonds[b.id].trust = 20;
  assert.ok(!choices().includes('entrust'));
  a.bonds[b.id].trust = 85;
  b.bonds[a.id].boundary = '保留原件';
  assert.ok(!choices().includes('entrust'));
  w.phase = 'revision';
  w.action = 'back';
  assert.ok(!choices().includes('publish'));
  delete b.bonds[a.id].boundary;
  assert.ok(choices().includes('publish'));
  w.action = 'refuse';
  assert.deepEqual(choices().sort(), ['rewrite', 'withdraw']);
});

test('concurrent commitments cannot overrule a refusal on a different draft', () => {
  const s = fixture();
  s.events.push({ ...s.events[0], id: 'portrait', text: '那首歌响起时你笑着抬头了。' });
  const c = clock(s);
  for (let i = 0; i < 25; i++) c.step();
  const after = c.state(),
    distance = after.chapters.find((x) => x.decision?.action === 'distance');
  assert.ok(distance);
  const a = byId(after, distance.decision.actorId),
    b = byId(after, distance.decision.otherId);
  assert.ok(a.bonds[b.id].limits[distance.decision.projectId]);
  assert.ok(blocked(a, b));
  assert.ok(
    !after.chapters.some(
      (x) =>
        x.decision?.projectId === distance.decision.projectId && x.decision?.action === 'publish',
    ),
  );
});

test('36 new turns span different pairs, evidence and outcomes. Replays preserve scores and mail privacy', () => {
  const c = clock(fixture());
  for (let i = 0; i < 36; i++) {
    const r = c.request();
    if (r) assert.ok(validTask(r));
    assert.ok(c.step());
  }
  const s = c.state(),
    report = audit(s, 2, 37);
  assert.ok(report.参与.不同双人组 >= 3);
  assert.ok(report.选择.行动种类 >= 10);
  assert.ok(report.关系变化.信任上升 && report.关系变化.信任下降);
  assert.equal(report.节奏.相约或履约, 0);
  assert.equal(report.承接.找不到来源事件的集数, 0);
  const mail = s.events.find((e) => e.type === 'letter');
  assert.ok(mail);
  assert.deepEqual(mail.witnessIds.sort(), [mail.actorId, mail.to].sort());
  assert.equal(s.self.memories.length, 0);
  const ids = new Set();
  for (const e of s.events) {
    if (e.sourceId) assert.ok(ids.has(e.sourceId));
    if (e.type === 'draft') assert.deepEqual(e.witnessIds, [e.actorId]);
    ids.add(e.id);
  }
  const scores = s.chapters.map((c) => c.decision?.broadcast).filter(Boolean);
  assert.ok(scores.length >= 2);
  for (const score of scores) assert.equal(score.notes.length, 8);
  assert.deepEqual(scores.at(-1), s.frequency);
  assert.notEqual(scores[0].sourceId, s.frequency.sourceId);
  assert.deepEqual(clock(s).state().works, s.works);
});

test('a public copy requires two contributors. It excludes the private original and can be traced', () => {
  const s = fixture(),
    author = byId(s, 'forest-post');
  s.events.push({
    ...s.events[0],
    id: 'note',
    type: 'note',
    actorId: author.id,
    witnessIds: [author.id],
    text: '信封里有私人的话。',
  });
  author.privateNote = { eventId: 'note', text: '信封里有私人的话。' };
  const c = clock(s);
  for (let i = 0; i < 30 && !c.state().readingDesk; i++) c.step();
  const after = c.state(),
    card = after.readingDesk;
  assert.ok(card);
  assert.equal(card.authors.length, 2);
  assert.ok(!card.text.includes(author.privateNote.text));
  const same = after.chapters.filter((x) => x.decision?.projectId === card.projectId);
  assert.deepEqual(
    same.map((x) => x.decision.action),
    ['entrust', 'back', 'publish'],
  );
  assert.ok(same.at(-1).sourceEventIds.includes(card.sourceId));
});
test('only the resident who asked for space can reopen contact. A visitor cannot grant publication rights', () => {
  const s = fixture(),
    a = byId(s, 'wenxi'),
    b = byId(s, 'shiyi');
  const old = {
    kind: 'portrait',
    action: 'distance',
    owner: b.id,
    peer: a.id,
    closed: true,
    lastSpeaker: a.id,
    lastLine: '请先别写我。',
    lastAtIndex: 1,
    projectId: 'private',
    title: '私人往事',
    lastId: 'one',
    previousId: 'origin',
  };
  s.works.push(old);
  for (const away of s.actors.slice(2)) away.availableAt = 10 * INTERVAL;
  s.events[0].text = '一次旧事';
  s.chapters.push(
    ...Array.from({ length: 8 }, (_, i) => ({ id: 'day' + i, sourceEventIds: [], actorIds: [] })),
  );
  for (const [x, y] of [
    [a, b],
    [b, a],
  ])
    x.bonds[y.id] = {
      trust: 55,
      tension: 20,
      boundary: '不再合作',
      limits: { private: '不再合作' },
    };
  assert.ok(!beginnings(s, b).some((w) => w.after));
  const c = clock(s);
  assert.equal(c.step().decision.action, 'reopen');
  assert.ok(blocked(...c.state().actors.slice(0, 2)));
  assert.equal(c.step().decision.action, 'respect');
  assert.ok(!blocked(...c.state().actors.slice(0, 2)));
  assert.deepEqual(c.state().works[0], old);
  assert.equal(c.state().readingDesk, undefined);
});
