import { blocked, byId } from './ambitions.js';
import { alternatives, propose, resolveChoice } from './choices.js';
import { places } from './life.js';
import { clearLine } from './navigation.js';

export const ONSITE_INTERVAL = 75000;
const point = (s, id) => [s.positions[id].x, s.positions[id].z];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const visible = (s, worldId, from, to) =>
  clearLine(worldId, from, to, { doorOpen: s.doorOpen, radius: 0.05 });

// The renderer may guide a walk. Only the store can establish that both
// residents actually arrived, are still free and can hear one another.
export function onsitePlan(s, time) {
  if (
    !s.socialSettings.enabled ||
    s.meetings.length ||
    !s.chapters.some((c) => c.background || c.decision || (c.kind === 'meeting' && !c.ongoing)) ||
    time - s.chapters.findLast((c) => c.onsite)?.updatedAt < ONSITE_INTERVAL
  )
    return null;
  const viewer = s.actorId === 'self' ? s.self : byId(s, s.actorId);
  const worldId = viewer.worldId;
  const p = propose(s, time, null, { onsite: worldId });
  if (
    !p ||
    !p.local ||
    p.w.kind === 'air' ||
    p.goals ||
    p.a.bonds[p.b.id]?.promise ||
    p.b.bonds[p.a.id]?.promise
  )
    return null;
  // Keep a refusal meaningful. An unrelated new assignment alone cannot
  // summon someone who asked for distance.
  if (!p.w.projectId && !p.w.originId && (blocked(p.a, p.b) || blocked(p.b, p.a))) return null;
  const pair = [p.a.id, p.b.id];
  if (pair.includes(s.actorId) || p.a.worldId !== worldId || p.b.worldId !== worldId) return null;
  const token = JSON.stringify([
    worldId,
    s.actorId,
    pair,
    p.signature,
    p.place,
    p.tip?.eventId,
    s.events.at(-1)?.id,
  ]);
  const [a, b] = pair.map((id) => point(s, id));
  const center = places[worldId][p.place].slice(1, 3);
  const ready =
    distance(a, b) >= 0.55 &&
    distance(a, b) <= 3.2 &&
    [a, b].every((pos) => distance(pos, center) <= 1.6) &&
    visible(s, worldId, a, b);
  return {
    plan: p,
    ready,
    walk: { worldId, pair, place: p.place, phase: 'walk', token, reverse: a[0] > b[0] },
  };
}

export function onsiteChoice(s, time, { token, output }, { id, witnessedEvent }) {
  const current = onsitePlan(s, time);
  if (!current?.ready || token !== current.walk.token) throw Error('眼前的情形有了变化。');
  const {
    plan,
    walk: { worldId, pair },
  } = current;
  const observer = point(s, s.actorId);
  const near = pair.every(
    (who) => distance(observer, point(s, who)) <= 5 && visible(s, worldId, observer, point(s, who)),
  );
  // Only a public exchange can enter the visitor's memory. Drafts, mail
  // and private recollections keep their original, narrower witness list.
  const record = (state, t, type, actor, text, extra) => {
    if (near && extra.channel === 'scene' && pair.every((x) => extra.witnessIds.includes(x))) {
      extra = { ...extra, witnessIds: [...extra.witnessIds, s.actorId] };
    }
    return witnessedEvent(state, t, type, actor, text, extra);
  };
  const result = resolveChoice(
    s,
    time,
    plan,
    output,
    { background: false, catchUp: false, onsite: true },
    { id, witnessedEvent: record },
  );
  for (const a of plan.cast) a.availableAt = time + ONSITE_INTERVAL;
  return result;
}

// Only prefill a suggestion the person could actually consider. Suggestions
// have no effect until the visitor sends the (possibly edited) line.
const hints = {
  respect: ['尊重条件', '听听对方的意思，过去的事不必再追问。'],
  pass: ['再想想', '先别急着接受，给自己一点时间。'],
  correct: ['讲清原委', '说清楚那天到底交了什么吧。'],
  defend: ['保留异议', '先别认下来，你记得的也许和对方不一样。'],
  refuse: ['暂时保密', '先别公开，问过当事人再决定。'],
  amend: ['先核对', '先核对一下你们各自知道的部分吧。'],
  back: ['一起署名', '试试一起承担这件事吧。'],
  withdraw: ['撤回原稿', '对方不愿意，就先撤回吧。'],
  rewrite: ['自己重写', '把你的那部分说清楚，其他的交给对方。'],
  check: ['找人求证', '问问别人，先求证一下吧。'],
  publish: ['支持展出', '我支持你们一起展出。'],
  forgive: ['接受解释', '这次我会听听对方的解释。'],
  return: ['退回', '先别署名，你还有拿不准的地方。'],
  annotate: ['标明范围', '只写下你核实过的那部分吧。'],
  shelve: ['封存', '先别展出，原件留好。'],
  caption: ['只发勘误', '只公开更正过的那一行吧。'],
  retry: ['再试一次', '听听对方的解释，再合作一次吧。'],
  distance: ['留点距离', '先别勉强自己。你有权拒绝再合作。'],
  keep: ['自己演完', '先别急着让出去，你也有想演完的曲子。'],
  duet: ['一起演奏', '试试把一半留给对方，你们可以合奏。'],
  protest: ['拒绝报幕', '你也可以拒绝为对方报幕。'],
  listen: ['留下听完', '先听听对方的曲子再说吧。'],
};
export function suggestions(s, a, b, w) {
  if (!b || !w || w.closed || w.next !== a.id) return [];
  const shown = new Set();
  return alternatives(s, { a, b, w }).flatMap(({ code, intent }) => {
    if (!hints[code] || shown.has(intent) || (code === 'check' && a.worldId === b.worldId))
      return [];
    shown.add(intent);
    return [hints[code]];
  });
}
