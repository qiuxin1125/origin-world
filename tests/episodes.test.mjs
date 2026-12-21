import test from 'node:test';
import assert from 'node:assert/strict';
import {
  episodeIndex,
  episodeDays,
  episodeHook,
  nextResponder,
  perspective,
  readingOrder,
  provenance,
  readingDuration,
  isUnread,
  startShelf,
  relationshipChange,
} from '../dist/js/spatial/episodes.js';

function journal() {
  const events = [
    { id: 'a', time: 1, background: true },
    { id: 'b', time: 2, background: true, type: 'post_seen' },
    { id: 'c', time: 3 },
    { id: 'd', time: 4, background: true },
    { id: 'e', time: 5, background: true, catchUp: true },
    { id: 'f', time: 6 },
    { id: 'g', time: 7, background: true },
    { id: 'h', time: 8, background: true, type: 'social_ignore' },
  ];
  const chapters = events
    .map(({ id, time }) => ({
      id,
      sourceEventIds: [id],
      actorIds: ['wenxi', ...(id === 'c' || id === 'f' ? [] : ['shiyi'])],
      updatedAt: time,
      readAt: id === 'd' ? 9 : null,
      background: id === 'f',
    }))
    .reverse();
  return { events, chapters };
}

const range = { awaySince: 1, awayUntil: 6 };
const ids = (entries) => entries.map((item) => item.chapter.id);

test('return queue requires real background evidence, an exclusive departure and inclusive return', () => {
  const state = journal();
  const original = structuredClone(state);
  const index = episodeIndex(state, range);
  assert.deepEqual(ids(index.away), ['d', 'e', 'f']);
  assert.deepEqual(ids(index.all), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.deepEqual(state, original);
  assert.deepEqual(episodeIndex(state).away, []);
  assert.deepEqual(episodeIndex(state, { awaySince: 6, awayUntil: 1 }).away, []);
  assert.deepEqual(episodeIndex(state, { awaySince: 7, awayUntil: 8 }).away, []);
  assert.deepEqual(
    index.away.map((x) => provenance(x.chapter, x.events)),
    ['后台记录', '离线推演', '后台记录'],
  );
  assert.equal(provenance({ catchUp: true }, []), '离线推演');
  assert.equal(provenance({}, []), '');
});

test('missing sources, out-of-order updates and overlapping page reads do not forge episodes', () => {
  const state = journal();
  state.chapters.find((c) => c.id === 'd').updatedAt = 11;
  state.chapters.push({
    id: 'i',
    sourceEventIds: ['gone'],
    actorIds: [],
    updatedAt: 4,
    background: true,
  });
  const index = episodeIndex(state, range);
  assert.deepEqual(ids(index.away), ['d', 'e', 'f']);
  const order = readingOrder(index, 'away');
  assert.equal(order.pick.chapter.id, 'd');
  assert.deepEqual(ids(order.unread), ['d', 'e', 'f']);
  assert.equal(isUnread({ updatedAt: 0, readAt: 0 }), false);
});

test('resume the first unread installment, not whichever was updated most recently', () => {
  const state = journal();
  state.chapters.find((c) => c.id === 'f').readAt = 11;
  const order = readingOrder(episodeIndex(state, range), 'away');
  assert.deepEqual(ids(order.unread), ['e']);
  assert.equal(order.pick.chapter.id, 'e');
  state.chapters.find((c) => c.id === 'e').readAt = 12;
  const complete = readingOrder(episodeIndex(state, range), 'away');
  assert.equal(complete.pick.chapter.id, 'd');
  assert.deepEqual(complete.unread, []);
});

test('relationship filters are intersections, independent of last absence', () => {
  const index = episodeIndex(journal(), range);
  assert.deepEqual(ids(readingOrder(index, 'shiyi', 'wenxi').entries), [
    'a',
    'b',
    'd',
    'e',
    'g',
    'h',
  ]);
  assert.equal(readingOrder(index, 'wenxi', 'self').pick, undefined);
});

test('an overnight queue is grouped by local date and stays chronological', () => {
  const before = +new Date(2026, 10, 1, 23, 59);
  const after = +new Date(2026, 10, 2, 0, 1);
  const queue = [before, after, after + 60000].map((awayAt) => ({ awayAt }));
  assert.deepEqual(
    [...episodeDays(queue).values()].map((day) => day.length),
    [1, 2],
  );
  assert.ok(readingDuration('一') >= 10000);
  assert.ok(readingDuration('岛'.repeat(230)) > readingDuration('岛'.repeat(120)));
});

test('new decisions open before the 36 archived episodes and never consume their read progress', () => {
  const events = Array.from({ length: 39 }, (_, i) => ({
    id: 'e' + i,
    time: i + 1,
    background: true,
  }));
  const chapters = events.map((e, i) => ({
    id: 'c' + i,
    actorIds: ['wenxi', 'shiyi'],
    sourceEventIds: [e.id],
    updatedAt: e.time,
    decision:
      i < 36
        ? undefined
        : { action: 'ask', actorId: 'wenxi', projectId: i === 37 ? 'other' : 'window' },
    previousId: i > 35 ? 'c35' : null,
  }));
  const index = episodeIndex({ events, chapters }, { awaySince: 0, awayUntil: 39 });
  assert.equal(startShelf(index), 'choices');
  assert.equal(readingOrder(index, 'choices').pick.chapter.id, 'c36');
  assert.equal(readingOrder(index, 'away').pick.chapter.id, 'c0');
  assert.deepEqual(ids(readingOrder(index, 'thread', 'window').entries), ['c36', 'c38']);
  assert.deepEqual(
    index.sequels.get('c35').map((c) => c.id),
    ['c36', 'c37', 'c38'],
  );
  const resumed = episodeIndex({ events, chapters }, { awaySince: 37, awayUntil: 39 });
  assert.equal(readingOrder(resumed, 'choices').pick.chapter.id, 'c37');
  for (const c of chapters.slice(36)) c.readAt = 42;
  assert.equal(startShelf(index), 'away');
  assert.equal(readingOrder(index, 'away').unread.length, 36);
  assert.equal(startShelf(resumed), 'all');
});

test('decision evidence requires the person who acted and a known source', () => {
  const state = journal();
  const [a, b, c] = state.chapters;
  a.decision = { action: 'send', actorId: 'post' };
  b.decision = { action: 'defer', actorId: 'wenxi' };
  b.sourceEventIds = ['missing'];
  c.decision = { action: 'refuse', actorId: 'wenxi' };
  c.previousId = c.id;
  a.previousId = 'missing';
  b.previousId = a.id;
  const index = episodeIndex(state);
  assert.deepEqual(ids(index.choices), [c.id]);
  assert.equal(index.sequels.size, 0);
  assert.equal(readingOrder(index, 'thread').entries.length, 0);
  assert.equal(episodeDays(index.choices).size, 1);
});

test('relationship narration is directional, supports mixed feelings and leaves no-change silent', () => {
  const text = (delta) => relationshipChange({ actorId: 'a', otherId: 'b', delta }, '闻汐', '拾一');
  assert.equal(text({ trust: 0, closeness: 0 }), '');
  assert.equal(text({ trust: -2, closeness: 1 }), '闻汐对拾一少了些信任，却亲近了些。');
  assert.equal(text({ trust: 1 }), '闻汐对拾一多了些信任。');
  assert.equal(text({ closeness: -2 }), '闻汐对拾一疏远了些。');
  assert.equal(relationshipChange({ actorId: 'a', delta: { trust: 4 } }, '闻汐', '拾一'), '');
  assert.equal(
    relationshipChange({ actorId: 'a', otherId: 'a', delta: { trust: 4 } }, '闻汐', '闻汐'),
    '',
  );
});

test('the latest open request can change hands without rewriting or reading earlier chapters', () => {
  const state = journal();
  const first = state.chapters.find((c) => c.id === 'd');
  const last = state.chapters.find((c) => c.id === 'g');
  first.decision = { actorId: 'wenxi', action: 'consult', projectId: 'chart' };
  last.actorIds = ['shiyi', 'post'];
  last.decision = { actorId: 'shiyi', action: 'check', projectId: 'chart' };
  const ask = { projectId: 'chart', next: 'post', previousId: 'g' };
  state.works = [ask];
  const index = episodeIndex(state);
  assert.deepEqual(ids(readingOrder(index, 'pending').entries), ['g']);
  assert.equal(index.byChapter.get('g').number, state.chapters.indexOf(last) + 1);
  assert.deepEqual(nextResponder(index, first, 'self'), { id: 'post', chapterId: 'g' });
  assert.equal(nextResponder(index, first, 'post'), null);
  assert.equal(nextResponder(index, last, 'self').id, 'post');
  assert.equal(last.readAt, null);
  assert.equal(first.readAt, 9);
  for (const change of [
    { closed: true },
    { next: 'wenxi' },
    { previousId: 'gone' },
    { projectId: 'different' },
  ]) {
    const incomplete = episodeIndex({ ...state, works: [{ ...ask, ...change }] });
    assert.equal(nextResponder(incomplete, first, 'self'), null);
    assert.equal(readingOrder(incomplete, 'pending').entries.length, 0);
  }
});

test('a letter uses the sender’s own line as a teaser, not a draft or earlier quotation', () => {
  const chapter = { summary: '保留这份草稿。', decision: { actorId: 'shiyi' } };
  const events = [
    { type: 'draft', actorId: 'shiyi', text: '私下记下来的话。' },
    { type: 'letter', actorId: 'shiyi', text: '请你读完。' },
    { type: 'say', actorId: 'wenxi', text: '我不愿意。' },
  ];
  assert.equal(episodeHook({ chapter, events }), '“请你读完。”');
  assert.equal(episodeHook({ chapter, events: [] }), chapter.summary);
  assert.equal(episodeHook({ chapter: { summary: '原文' }, events }), '原文');
});

test('the listener may have reacted differently and must have their own evidence', () => {
  const decision = { actorId: 'shiyi', otherId: 'wenxi', delta: { trust: 3 } };
  assert.equal(perspective(decision, 'wenxi'), null);
  decision.otherDelta = { tension: 4 };
  assert.equal(
    relationshipChange(perspective(decision, 'wenxi'), '闻汐', '拾一'),
    '闻汐对拾一多了一层顾虑。',
  );
  assert.equal(
    relationshipChange(perspective(decision, 'shiyi'), '拾一', '闻汐'),
    '拾一对闻汐多了些信任。',
  );
  assert.equal(perspective(decision, 'post'), null);
});

test('a decision links back to human advice only when its recipient heard it', () => {
  const state = journal();
  const speech = state.events[2];
  Object.assign(speech, {
    type: 'speech',
    controlledBy: 'human',
    to: 'wenxi',
    witnessIds: ['self', 'wenxi'],
  });
  const decision = state.chapters.find((c) => c.id === 'e');
  decision.previousId = 'a';
  decision.decision = { action: 'refuse', actorId: 'wenxi', adviceId: speech.id };
  const index = episodeIndex(state);
  assert.equal(index.advice.get('e').event.id, 'c');
  assert.deepEqual(index.sequels.get('c'), [decision]);
  assert.deepEqual(index.sequels.get('a'), [decision]);
  decision.previousId = 'c';
  assert.deepEqual(episodeIndex(state).sequels.get('c'), [decision]);
  for (const spoof of [
    { controlledBy: 'agent' },
    { to: 'shiyi' },
    { witnessIds: ['self'] },
    { time: 999 },
  ]) {
    const events = state.events.map((e) => (e === speech ? { ...speech, ...spoof } : e));
    assert.equal(episodeIndex({ ...state, events }).advice.size, 0);
  }
});
