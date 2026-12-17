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
    const result = await infer(
      {
        task: 'speak',
        context: personalContext(state, actor, partner) + '\n对方刚刚说 ' + text,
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
  function tick(now, busy) {
    const state = getState();
    if (!state.socialSettings.enabled || document.hidden || busy) return;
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
    if (now < next || state.meetings.length >= 2) return;
    next = now + 6500;
    const pair = choosePartner(store.snapshot(), now);
    if (pair) store.act('meet', { from: pair.from, to: pair.to });
  }
  return {
    tick,
    reply,
    edit,
    get model() {
      return model;
    },
  };
}
