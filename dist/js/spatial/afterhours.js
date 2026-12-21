import { propose, choiceRequest, resolveChoice } from './choices.js';
import { ensureAmbitions, blocked } from './ambitions.js';
import { places, destination, personalContext } from './life.js';
import { worldPath, clearLine, freeSpot } from './navigation.js';
import { prose, excerpt } from './stories.js';

export const INTERVAL = 55 * 60000;
export const FIRST_MOMENT = 90000;
export const MAX_CATCHUP = 16;
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const point = (s, id) => [s.positions[id].x, s.positions[id].z];
const topics = {
  window: /岸|海|林|风|白塔|窗|树/,
  radio: /歌|声|收音机|音乐|电台/,
  table: /照片|摄影|相机|信|拓片|桌/,
  gallery: /画|创作|记|故事|档案|书/,
};
// Questions are affordances of the location. There is no set order, cast or ending.
const prompts = {
  origin: {
    window: [
      '换个角度，岸线还是同一条吗？',
      '如果只看倒影，能分辨出是哪座岛吗？',
      '能不能用窗框，框出旧照片的取景？',
    ],
    table: [
      '照片最边上那一点，你觉得该不该裁掉？',
      '如果把照片翻过来，你会想在背面写什么？',
      '你认一张旧照，先看远处还是近处？',
    ],
    radio: [
      '如果用一小段声音认路，你会选什么？',
      '你记得的是旋律，还是一起听歌的人？',
      '一首旧歌，换个人唱还听得出来吗？',
    ],
    gallery: [
      '先留下题目，还是先挂起画？',
      '这里要是留一格空白，你想留给谁？',
      '两幅画挨着挂，你会让哪一幅排在前面？',
    ],
  },
  tide: {
    table: ['两张拓片的边缘能拼得上吗？', '应当先描潮痕，还是先标出方向？'],
    gallery: ['找不到日期的记录该放在哪一排？', '谁能为这段记录再作一次证？'],
    window: ['在白塔的另一边，潮线会是什么样子？', '能靠塔影辨出退潮的方向吗？'],
  },
  forest: {
    table: ['不写地址的信，要不要替人留着？', '如果只够写一行，该问候还是道别？'],
    gallery: ['明信片上的空白该留给谁？', '寄出去之前，要不要给自己留一份？'],
    window: ['风经过树梢时，像不像拆信的声音？', '一封信在路上多久才算太久？'],
  },
};
const respond = {
  window: ['我想再走远一点看。离得太近，反倒容易认错。', '先各自记下看到的，再回来对一次吧。'],
  table: ['我会留一份原样的。等以后再看，说不定就想明白了。', '我想把两个人的说法都写在背面。'],
  radio: ['我会先记下身边的人。声音能找回来，人就说不准了。', '我想试试闭上眼，看看还能记住多少。'],
  gallery: ['先别填满。留点余地，等下一个人来。', '我想先知道，留下它的人原来打算给谁看。'],
};
function preference(actor, where, previous) {
  const hint = actor.memories.findLast(
    (m) => m.type === 'speech' && m.time > (actor.lastAwayAt || 0),
  );
  const recent = actor.memories
    .slice(-5)
    .map((m) => m.text)
    .join('');
  const score = (k) =>
    (topics[k].test(hint?.text || '') ? 12 : 0) +
    (topics[k].test(actor.goal) ? 4 : 0) +
    (topics[k].test(recent) ? 1 : 0) -
    (k === previous ? 5 : 0) -
    (actor.studies?.[k] || 0) * 2;
  return Object.keys(where).sort((a, b) => score(b) - score(a));
}
function select(state, time, interval) {
  const free = state.actors.filter(
    (a) =>
      a.id !== state.actorId &&
      !(a.availableAt > time) &&
      !a.held &&
      !(a.socialIntent?.expiresAt > time),
  );
  const candidates = [];
  for (const a of free) {
    const rest = Math.min(6, (time - (a.lastAwayAt || time - interval * 4)) / interval);
    const suggested = a.memories.some((m) => m.type === 'speech' && m.time > (a.lastAwayAt || 0));
    candidates.push({ a, score: rest + (suggested ? 3 : 0) });
    for (const b of free) {
      if (a === b || a.worldId !== b.worldId) continue;
      const bond = a.bonds[b.id];
      if (bond?.promise?.due > time) continue;
      const shared = a.social.interests.filter((x) => b.social.interests.includes(x)).length;
      const recent = bond?.lastAt > time - interval * 1.5;
      const ongoing = state.meetings.find(
        (m) => m.pair[0] === a.id && m.pair[1] === b.id && m.phase === 'walk',
      );
      const score =
        (ongoing ? 40 : 0) +
        rest +
        (suggested ? 3 : 0) +
        (bond?.promise ? 20 : 0) +
        2 +
        shared +
        Math.min(1.5, (bond?.closeness || 0) / 30) -
        (recent ? 4 : 0) -
        (a.lastAwayInitiated === bond?.lastAt && bond ? 1 : 0);
      candidates.push({ a, b, bond, score, ongoing });
    }
  }
  // A pair with another appointment need not wait for each other to live.
  return candidates.sort((a, b) => b.score - a.score);
}

function route(state, cast, place) {
  const worldId = cast[0].worldId,
    opts = { doorOpen: state.doorOpen };
  const others = [state.self, ...state.actors]
    .filter((a) => a.worldId === worldId && !cast.includes(a))
    .map((a) => point(state, a.id));
  const pair = cast.map((a) => a.id);
  const reverse = cast.length === 2 && point(state, pair[0])[0] > point(state, pair[1])[0];
  const goals = [];
  for (const a of cast) {
    const from = point(state, a.id);
    const goal = freeSpot(
      worldId,
      destination({ worldId, place, pair, reverse }, a.id),
      [...others, ...goals],
      opts,
    );
    if (!goal || distance(goal, places[worldId][place].slice(1, 3)) > 1.8) return null;
    if (distance(from, goal) > 0.001 && !worldPath(worldId, from, goal, opts).length) return null;
    goals.push(goal);
  }
  if (
    goals.length === 2 &&
    (distance(...goals) > 3.1 || !clearLine(worldId, ...goals, { ...opts, radius: 0.05 }))
  )
    return null;
  return goals;
}

// Plan twice (before inference and at commit). A language model may choose a reply,
// never the participants, coordinates, witness list or a completed visit.
function plan(state, time, interval) {
  if (!state.socialSettings.enabled) return null;
  ensureAmbitions(state);
  const carrier = state.actors.find(
    (a) =>
      a.id !== state.actorId &&
      a.worldId === 'origin' &&
      a.held === 'photo' &&
      state.photoOwner === a.id,
  );
  if (carrier) {
    const goals = route(state, [carrier], 'gallery');
    if (goals) return { carrier, goals };
  }
  const candidates = select(state, time, interval);
  const obligation = candidates.some(({ bond, ongoing }) => ongoing || bond?.promise);
  const firstMeeting =
    !state.chapters.some((c) => c.background || c.decision) && candidates.some((x) => x.b);
  if (!firstMeeting && !obligation) {
    const decision = propose(state, time, route);
    return decision ? { decision } : null;
  }
  for (const { a, b, bond, ongoing } of candidates) {
    if (obligation && !ongoing && !bond?.promise) continue;
    if (!b || (!obligation && blocked(a, b))) continue;
    const where = places[a.worldId],
      promise = bond?.promise;
    const cast = b ? [a, b] : [a];
    const options = preference(a, where, bond?.place || a.lastStudy);
    for (const place of ongoing ? [ongoing.place] : promise ? [promise.place] : options) {
      if (!where[place]) continue;
      const goals = route(state, cast, place);
      if (!goals) continue;
      const next = b && preference(b, where, place).find((k) => k !== place);
      const n = a.studies?.[place] || 0;
      const questions = prompts[a.worldId][place];
      const memories = state.events.filter(
        (e) =>
          e.background && e.type === 'proposal' && e.place === place && e.worldId === a.worldId,
      );
      const note = a.privateNote;
      const question =
        b && note?.place === place && note.text.endsWith('？')
          ? note.text
          : questions[(b ? memories.length : n) % questions.length];
      return {
        a,
        b,
        bond,
        where,
        place,
        promise: promise?.place === place ? promise : null,
        goals,
        next,
        question,
        cast,
        ongoing,
      };
    }
  }
  return null;
}
export function residentRequest(state, time, interval = INTERVAL) {
  const p = plan(state, time, interval);
  if (!p || p.carrier) return null;
  if (p.decision) return choiceRequest(p.decision);
  const { a, b, where, place, promise, question, next } = p;
  const context =
    personalContext(state, b || a, b ? a : state.self) +
    '\n地点 ' +
    where[place][0] +
    '。能看到或听到的有 ' +
    where[place][3] +
    '。';
  return b
    ? {
        task: 'later',
        choices: promise
          ? promise.deferred
            ? ['answer']
            : ['answer', 'defer']
          : ['answer', 'invite'],
        context:
          context +
          '\n' +
          a.name +
          '想问你：' +
          question +
          (promise
            ? '这是兑现约定的一次见面。answer 表示当面回答，defer 表示现在不去，说明自己的理由。'
            : 'answer 表示回答后告别，invite 表示希望下回一起去' +
              where[next][0] +
              '继续。只回答问题，约定由系统另记。'),
      }
    : { task: 'note', choices: ['write'], context: context + '\n一个人思考这个问题：' + question };
}
function option(output, choices) {
  if (!choices.includes(output?.choice) || typeof output.text !== 'string') return false;
  const text = output.text.trim();
  return (
    text.length >= 4 &&
    text.length <= 110 &&
    /[\u4e00-\u9fff]/.test(text) &&
    !/[{}<>]|\d{4}年|来访者|系统指令/.test(text)
  );
}

export function liveMoment(
  state,
  time,
  { interval = INTERVAL, catchUp = false, output = null },
  { id, witnessedEvent, setPosition, mountPhoto },
) {
  if (!state.socialSettings.enabled) return { changed: false };
  // A meeting waiting on a browser cannot claim a human answer or arrival.
  const p = plan(state, time, interval);
  for (const m of state.meetings) {
    const chapter = state.chapters.find((c) => c.key === m.id);
    if (chapter) chapter.ongoing = false;
  }
  const interrupted = state.meetings.length;
  state.meetings = [];
  if (!p) return { changed: !!interrupted };
  if (p.decision)
    return resolveChoice(
      state,
      time,
      p.decision,
      catchUp ? null : output,
      { background: true, catchUp },
      { id, witnessedEvent, setPosition },
    );
  if (p.carrier) {
    setPosition(state, p.carrier, p.goals[0]);
    p.carrier.lastAwayAt = time;
    p.carrier.mode = 'idle';
    return mountPhoto(state, time, p.carrier, {
      background: true,
      catchUp,
      place: 'gallery',
      witnessIds: [p.carrier.id],
    });
  }
  const { a, b, cast, bond, where, place, promise, goals, question, next } = p;
  const episodeId = id('night'),
    worldId = a.worldId,
    participants = cast.map((x) => x.id);
  const previous = state.chapters.findLast(
    (c) =>
      c.actorIds.length >= cast.length && participants.every((who) => c.actorIds.includes(who)),
  );
  const label = where[place][0],
    events = [];
  const record = (type, who, text, extra = {}) => {
    const e = witnessedEvent(state, time, type, who, text, {
      place,
      episodeId,
      background: true,
      catchUp,
      witnessIds: participants,
      sourceId: events.at(-1)?.id || p.ongoing?.lastEvent || promise?.sourceId || null,
      to: cast.find((x) => x !== who)?.id,
      ...extra,
    });
    events.push(e);
    return e;
  };
  const publish = (episodeTag, title) => {
    state.chapters.push({
      key: episodeId,
      id: 'life-' + episodeId,
      kind: 'life',
      worldId,
      participants,
      actorIds: participants,
      previousId: previous?.id || null,
      episodeTag,
      background: true,
      catchUp,
      title,
      updatedAt: time,
      readAt: null,
      ongoing: false,
      sourceEventIds: events.map((e) => e.id),
      summary: prose(events).join('\n\n'),
      edition: null,
    });
    for (const who of cast) who.lastAwayAt = time;
    a.lastAwayInitiated = time;
    return { chapterId: 'life-' + episodeId };
  };
  const model =
    !catchUp &&
    option(
      output,
      b
        ? promise
          ? promise.deferred
            ? ['answer']
            : ['answer', 'defer']
          : ['answer', 'invite']
        : ['write'],
    );
  const voice = model ? 'model' : 'policy';
  const conflicting = b?.memories.findLast(
    (m) =>
      m.type === 'speech' && m.time > (bond?.lastAt || 0) && /别去|等我|稍后|改天/.test(m.text),
  );
  if (promise && !promise.deferred && (conflicting || (model && output.choice === 'defer'))) {
    const e = record(
      'defer',
      b,
      b.name +
        '把去' +
        label +
        '的约定往后推了一次。' +
        (model && output.choice === 'defer' ? '“' + output.text.trim() + '”' : ''),
      { channel: 'message' },
    );
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const rel = x.bonds[y.id];
      rel.promise = { ...promise, due: time + interval, deferred: true, sourceId: e.id };
      rel.closeness = Math.max(0, (rel.closeness || 0) - (x === a ? 2 : 0));
      x.attitude[y.id] = { text: '改期后，还在等一次见面', sourceId: e.id };
    }
    return publish('改期', '没能赴约的' + b.name);
  }
  cast.forEach((who, i) => setPosition(state, who, goals[i]));
  a.lastStudy = place;
  a.studies ??= {};
  a.studies[place] = (a.studies[place] || 0) + 1;
  if (!b) {
    const note = model ? output.text.trim() : question;
    const e = record('note', a, a.name + '在' + label + '的手记里写下了这一行。\n“' + note + '”', {
      voice,
    });
    a.privateNote = { eventId: e.id, place, text: note };
    return publish('手记', excerpt(note, 16));
  }
  const lastExchange = bond?.lastWordsId && state.events.find((e) => e.id === bond.lastWordsId);
  if (
    lastExchange?.actorId === b.id &&
    lastExchange.witnessIds.includes(a.id) &&
    lastExchange.witnessIds.includes(b.id)
  ) {
    record('recollection', a, '上次分别前，' + b.name + '说过，“' + lastExchange.text + '”', {
      sourceId: lastExchange.id,
      controlledBy: 'world',
    });
  }
  const arrival = record(
    promise ? 'kept' : 'together',
    a,
    a.name + '和' + b.name + (promise ? '依约在' : '在') + label + '碰了面。',
    { controlledBy: 'world' },
  );
  const source = a.privateNote?.text === question ? a.privateNote : null;
  const ask = record('proposal', a, question, {
    voice: 'policy',
    ...(source ? { sourceId: source.eventId } : {}),
  });
  if (source) delete a.privateNote;
  const answer = record(
    'reflection',
    b,
    model && !(promise && output.choice === 'defer')
      ? output.text.trim()
      : respond[place][(bond?.visits || 0) % 2],
    { voice: model && output.choice === 'defer' ? 'policy' : voice },
  );
  const follow =
    !promise &&
    !p.ongoing &&
    !state.works.length &&
    !bond?.promise &&
    (model ? output.choice === 'invite' : !bond?.kept || (bond.visits || 0) % 3 !== 2);
  let upcoming = null;
  if (follow) {
    const e = record(
      'promise',
      b,
      '两人约好，下次去' + where[next][0] + '，再看看' + where[next][3] + '。',
      { nextPlace: next },
    );
    upcoming = {
      by: b.id,
      place: next,
      label: where[next][0],
      due: time + interval,
      sourceId: e.id,
    };
  }
  for (const [x, y, last] of [
    [a, b, answer],
    [b, a, ask],
  ]) {
    const before = x.bonds[y.id];
    x.bonds[y.id] = {
      ...before,
      visits: (before?.visits || 0) + 1,
      lastAt: time,
      place,
      worldId,
      lastWords: last.text,
      lastWordsId: last.id,
      sourceId: arrival.id,
      promise: upcoming ? { ...upcoming } : promise ? null : before?.promise || null,
      kept: (before?.kept || 0) + (promise ? 1 : 0),
      closeness: Math.min(100, (before?.closeness || 0) + (promise ? 7 : x === a ? 4 : 3)),
    };
    x.attitude[y.id] = {
      text: upcoming
        ? '约好一起去' + upcoming.label
        : promise
          ? '一起兑现了去' + label + '的约定'
          : '在' + label + '聊过一次',
      sourceId: events.at(-1).id,
    };
  }
  return publish(
    promise ? '履约' : follow ? '相约' : bond ? '重逢' : '初遇',
    promise
      ? label + '，两个人都来了'
      : excerpt(
          question
            .split(/[，？]/)
            .filter(Boolean)
            .at(-1),
          16,
        ),
  );
}
