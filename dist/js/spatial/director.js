import { onsitePlan } from './onsite.js';
import { choiceRequest } from './choices.js';
import { prose } from './stories.js';
import { choosePartner, planTurn, personalContext } from './life.js';

export function createDirector(store, getState, canSee, notify, isTalking) {
  let model = false,
    pending = null,
    next = 0,
    failedAt = 0;
  // GitHub Pages runs the same simulation without a privileged endpoint.
  if (['127.0.0.1', 'localhost'].includes(location.hostname))
    fetch('api/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        model = !!s?.enabled;
      })
      .catch(() => {});
  async function infer({ task, context, choices }, signal) {
    if (!model || Date.now() - failedAt < 15000) return null;
    try {
      const response = await fetch('api/act', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task, context, choices }),
        signal: signal || AbortSignal.timeout(37000),
      });
      if (!response.ok) throw Error('推理暂不可用');
      const value = await response.json();
      if (choices.includes(value.choice) && typeof value.text === 'string' && value.text.trim())
        return value;
    } catch (error) {
      if (error.name !== 'AbortError') {
        failedAt = Date.now();
        notify('本机模型暂时忙碌，居民会依照自己的兴趣行动。');
      }
    }
    return null;
  }
  async function reply(actorId, text, signal) {
    const state = getState(),
      actor = state.actors.find((a) => a.id === actorId);
    const partner =
      state.actorId === 'self' ? state.self : state.actors.find((a) => a.id === state.actorId);
    const awaiting = state.works.find((w) => !w.closed && w.next === actor.id);
    const focus = awaiting
      ? '\n眼下你对《' + awaiting.title + '》还有决定没做。先听取意见，别许诺结果，也不要泄露原文。'
      : '';
    const result = await infer(
      {
        task: 'speak',
        context: personalContext(state, actor, partner) + focus + '\n对方刚刚说 ' + text,
        choices: ['say'],
      },
      signal,
    );
    return result?.text;
  }
  async function edit(chapter, events, signal) {
    const cast = chapter.actorIds
      .map((id) => getState().actors.find((a) => a.id === id)?.name || '来访者')
      .join('、');
    const context =
      '人物名单为' +
      cast +
      '。仅使用姓名或第三人称。把对话变成叙事性散文，转述比喻要说明是谁说的。\n' +
      prose(events).join('\n').slice(-3900);
    const result = await infer({ task: 'story', context, choices: ['write'] }, signal);
    if (signal.aborted) return false;
    const arrange = () =>
      store.act('saveEdition', {
        chapterId: chapter.id,
        lastEvent: chapter.sourceEventIds.at(-1),
        arrange: true,
      }).ok;
    if (!result) return arrange();
    const save = (text) =>
      store.act('saveEdition', {
        chapterId: chapter.id,
        lastEvent: chapter.sourceEventIds.at(-1),
        text,
      }).ok;
    if (save(result.text)) return true;
    const retry = await infer(
      {
        task: 'story',
        context:
          context +
          '\n请只写' +
          cast +
          '。不能添加来访者、读者、动作或日期。第三人称，直接从人名开始。',
        choices: ['write'],
      },
      signal,
    );
    return !signal.aborted && ((retry && save(retry.text)) || arrange());
  }
  let walk = null,
    waitForVisitor = null;
  function holdForAdvice(id) {
    const state = getState();
    if (!state.works.some((w) => !w.closed && w.next === id)) return;
    waitForVisitor = { id, until: Date.now() + 45000, eventCount: state.events.length };
    if (walk?.pair.includes(id)) walk = null;
  }
  // This short-lived path is intentionally outside the save. An abandoned
  // approach does not count as an encounter, a promise or a completed scene.
  function approach(now, snapshot) {
    const current = onsitePlan(snapshot, now);
    if (!current || (walk && walk.until < now)) {
      walk = null;
      return false;
    }
    const { plan, ready } = current;
    if (walk?.token !== current.walk.token) walk = { ...current.walk, until: now + 65000 };
    next = now + 950;
    const [from, to] = walk.pair;
    if (!ready || !canSee(from, to)) return true;
    // Stop each resident before speaking. An intervening conversation,
    // takeover or new request invalidates the inference at commit.
    walk.phase = 'discuss';
    const request = walk;
    pending = request.token;
    infer(choiceRequest(plan))
      .then((output) => {
        if (document.hidden || isTalking() || walk !== request || !canSee(from, to)) return;
        store.act('onsiteChoice', { token: request.token, output });
      })
      .finally(() => {
        if (walk === request) walk = null;
        pending = null;
      });
    return true;
  }
  function tick(now, busy) {
    const state = getState();
    if (!state.socialSettings.enabled || document.hidden || busy) {
      walk = null;
      return;
    }
    if (
      walk &&
      (walk.worldId !== state.worldId ||
        walk.pair.includes(state.actorId) ||
        state.meetings.length ||
        state.actors.some((a) => walk.pair.includes(a.id) && (a.held || a.socialIntent)))
    )
      walk = null;
    if (
      waitForVisitor &&
      (now >= waitForVisitor.until ||
        !state.actors.some((a) => a.id === waitForVisitor.id && a.worldId === state.worldId) ||
        state.events
          .slice(waitForVisitor.eventCount)
          .some((e) => e.type === 'speech' && e.to === waitForVisitor.id))
    )
      waitForVisitor = null;
    for (const m of state.meetings) {
      if (m.worldId !== state.worldId) continue;
      if (
        now >= m.until ||
        m.phase === 'walk' ||
        m.phase === 'approach' ||
        m.pair.some((id) => {
          const a = state.actors.find((a) => a.id === id) || state.self;
          return !!a.socialIntent || a.held;
        })
      ) {
        store.act('checkMeeting', { meetingId: m.id, token: m.token, clear: canSee(...m.pair) });
        continue;
      }
      if (pending || now < m.due) continue;
      const turn = planTurn(state, m);
      pending = turn.token;
      infer(turn)
        .then((output) => {
          const latest = getState();
          if (
            document.hidden ||
            isTalking() ||
            !latest.socialSettings.enabled ||
            latest.worldId !== m.worldId ||
            !latest.meetings.some((x) => x.token === turn.token)
          )
            return;
          if (
            output &&
            /\d{4}年/.test(output.text) &&
            !turn.context.includes(output.text.match(/\d{4}年/)[0])
          )
            output = null;
          store.act('meetingTurn', {
            meetingId: m.id,
            token: turn.token,
            from: turn.from,
            ...(output || turn.fallback),
            voice: output ? 'model' : 'policy',
          });
        })
        .finally(() => {
          pending = null;
        });
    }
    if (pending || waitForVisitor || now < next || state.meetings.length >= 2) return;
    const snapshot = store.snapshot();
    if (approach(now, snapshot)) return;
    next = now + 6500;
    const pair = choosePartner(snapshot, now);
    if (pair) store.act('meet', { from: pair.from, to: pair.to });
  }
  return {
    tick,
    reply,
    edit,
    holdForAdvice,
    walkFor(id) {
      return walk?.pair.includes(id) ? walk : null;
    },
    get model() {
      return model;
    },
  };
}
