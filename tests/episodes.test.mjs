import test from 'node:test';
import assert from 'node:assert/strict';
import {
  episodeIndex,
  episodeDays,
  readingOrder,
  provenance,
  readingDuration,
  isUnread,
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
