import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpatialStore } from '../dist/js/spatial/state.js';
import { choosePartner, destination, planTurn, personalContext } from '../dist/js/spatial/life.js';
import { exportStory } from '../dist/js/spatial/stories.js';
import { inferenceAPI, validTask } from '../inference.mjs';
import { createServer } from 'node:http';

function world() {
  let time = 1000000,
    data;
  const options = {
    now: () => time,
    storage: {
      getItem: () => data,
      setItem: (_, s) => {
        data = s;
      },
    },
  };
  const store = createSpatialStore(options);
  const state = store.snapshot,
    advance = (t = 3100) => (time += t);
  function act(type, p) {
    const result = store.act(type, p);
    assert.ok(result.ok, type + ' ' + result.error);
    return result;
  }
  const current = () => state().meetings[0];
  const token = () => ({ meetingId: current().id, token: current().token });
  const check = (clear = true) => act('checkMeeting', { ...token(), clear });
  function begin() {
    const pair = choosePartner(state(), time);
    assert.ok(pair);
    act('meet', pair);
    check(false);
    assert.equal(current().phase, 'approach');
    check();
    assert.equal(current().phase, 'invite');
  }
  function turn(choice, text) {
    advance();
    const plan = planTurn(state(), current());
    return act('meetingTurn', { ...token(), from: plan.from, choice, text });
  }
  const move = (actorId, position) => act('move', { actorId, position });
  return { state, store, act, current, token, check, turn, move, begin, advance, options };
}

test('counteroffer, physical arrival and recollection are different facts', () => {
  const w = world();
  w.begin();
  w.turn('window', '去窗边吗？');
  w.turn('radio', '我更想去听收音机。');
  w.turn('radio', '那就去海岸电台。');
  w.advance();
  w.check();
  assert.equal(w.current().phase, 'walk');
  assert.equal(w.state().actors[0].bonds.shiyi, undefined);
  for (const id of w.current().pair) w.move(id, destination(w.current(), id));
  w.check(false);
  assert.equal(w.current().phase, 'walk');
  w.check();
  w.turn('say', '这旋律我记住了。');
  const s = w.state(),
    c = s.chapters[0];
  assert.equal(c.ongoing, false);
  assert.deepEqual(
    s.events.map((e) => e.type),
    ['proposal', 'alternative', 'agreement', 'together', 'reflection'],
  );
  assert.deepEqual(
    c.sourceEventIds,
    s.events.map((e) => e.id),
  );
  assert.equal(s.actors[0].bonds.shiyi.sourceId, s.events[3].id);
  assert.equal(s.actors[1].bonds.wenxi.visits, 1);
  assert.ok(!personalContext(s, s.actors[2], s.actors[0]).includes('旋律我记住了'));
  w.advance(70000);
  w.begin();
  assert.ok(!planTurn(w.state(), w.current()).choices.includes('radio'));
  w.turn('table', '一起去长桌吗？');
  w.turn('decline', '今天不了。');
  assert.equal(w.state().chapters[1].previousId, c.id);
  assert.equal(w.state().actors[0].bonds.shiyi.visits, 1);
});

test('nearby interjection goes into one chapter and invalidates the earlier inference', () => {
  const w = world();
  w.begin();
  w.turn('window', '去看海吗？');
  const stale = w.token();
  w.move('self', [1.5, 2.7]);
  w.act('speak', { to: 'wenxi', text: '我想等北风。', answer: '那我们再等等。' });
  w.advance();
  assert.equal(
    w.store.act('meetingTurn', { ...stale, from: 'shiyi', choice: 'window', text: '好' }).ok,
    false,
  );
  w.turn('decline', '我先走了。');
  const s = w.state(),
    c = s.chapters[0];
  assert.equal(s.chapters.length, 1);
  assert.equal(s.events[2].actorId, 'wenxi');
  assert.equal(c.actorIds.length, 3);
  assert.equal(c.sourceEventIds.length, 4);
  assert.equal(c.ongoing, false);
  assert.deepEqual(s.actors[0].bonds, {});
  w.act('saveEdition', { chapterId: c.id, lastEvent: s.events.at(-1).id, arrange: true });
  const saved = createSpatialStore(w.options).snapshot();
  assert.match(exportStory(saved.chapters[0], s.events), /等北风/);
  assert.deepEqual(saved.actors, s.actors);
  assert.deepEqual(saved.events, s.events);
});

test('a refusal survives editing, no fabricated witness or obsolete edition enters history', () => {
  const w = world();
  w.begin();
  w.turn('table', '去看照片吗？');
  w.turn('decline', '我今天想自己待着。');
  const s = w.state(),
    c = s.chapters[0];
  const edit = (text, lastEvent = s.events.at(-1).id) =>
    w.store.act('saveEdition', { chapterId: c.id, lastEvent, text });
  assert.equal(edit('闻汐与拾一想起了童年相遇的事。').ok, false);
  assert.equal(edit('拾一看见了你，闻汐邀请你去看照片。').ok, false);
  assert.equal(edit('闻汐开口邀请，拾一想自己待着。', 'obsolete').ok, false);
  assert.equal(edit('闻汐开口邀请，拾一想自己待着。').ok, true);
  assert.deepEqual(w.state().events, s.events);
  assert.deepEqual(w.state().actors, s.actors);
  assert.equal(
    s.events.some((e) => e.type === 'together'),
    false,
  );
});

test('pause preserves deadlines, taking control ends the meeting and rejects stale choices', () => {
  const w = world();
  w.begin();
  w.turn('gallery', '一起去画廊吗？');
  const orig = w.current().until,
    stale = w.token();
  w.act('setSocialEnabled', { enabled: false });
  w.advance(150000);
  assert.equal(w.store.act('checkMeeting', stale).ok, false);
  w.act('setSocialEnabled', { enabled: true });
  assert.equal(w.current().until, orig + 150000);
  w.act('takeover', { id: 'shiyi' });
  assert.equal(w.current(), undefined);
  assert.ok(
    !w.store.act('meetingTurn', { ...stale, from: 'shiyi', choice: 'gallery', text: '好。' }).ok,
  );
  assert.equal(w.state().chapters[0].ongoing, false);
});

test('an invitation never teleports the player and walking away grants no shared visit', () => {
  const w = world();
  w.move('self', [0, 2.7]);
  w.act('meet', { place: 'radio', to: 'wenxi' });
  w.turn('radio', '好。');
  w.move('wenxi', destination(w.current(), 'wenxi'));
  w.advance();
  w.check();
  assert.equal(w.state().positions.self.x, 0);
  w.act('leaveMeeting', w.token());
  assert.equal(w.state().chapters[0].ongoing, false);
  assert.deepEqual(w.state().self.bonds, {});
});

test('local inference validates requests and fails closed if model is absent', async (t) => {
  const task = { context: '看海吗？', task: 'answer', choices: ['window', 'decline'] };
  assert.equal(validTask({ ...task, context: 'x'.repeat(4201) }), false);
  assert.equal(validTask({ ...task, choices: ['bad()'] }), false);
  const api = inferenceAPI(async () => null);
  const server = createServer(api.handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const request = (headers, body = task) =>
    fetch(url + '/api/act', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  assert.deepEqual(await (await fetch(url + '/api/status')).json(), { enabled: false });
  assert.equal((await request({ Origin: 'https://example.org' })).status, 403);
  assert.equal((await request({ 'Content-Type': 'text/plain' })).status, 400);
  assert.equal((await request({}, { ...task, task: 'invalid' })).status, 422);
  assert.equal((await request({})).status, 503);
});
