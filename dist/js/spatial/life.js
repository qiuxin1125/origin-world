import { blocked, relationship } from './ambitions.js';
// Meeting places are spatial affordances. A decision cannot assert an arrival.
export const places = {
  origin: {
    window: ['临海长窗', -5.28, 2.45, '海岸、窗影和远岛'],
    table: ['旧照长桌', -2.05, 2.05, '照片与相机'],
    radio: ['海岸电台', 4.05, -2.65, '收音机和旧歌'],
    gallery: ['画廊', -2.95, -4.25, '画框和墙上的画'],
  },
  tide: {
    table: ['拓片长桌', -2.05, 0.45, '潮线的形状'],
    gallery: ['档案架', 1.25, -5.7, '书架与旧记录'],
    window: ['观海台', 8.6, -2.4, '海上的白塔'],
  },
  forest: {
    table: ['邮局长桌', -0.5, 1.12, '未寄出的信'],
    gallery: ['林间书架', 0.1, -3.8, '明信片和收信人'],
    window: ['林间小径', 0.1, 5.2, '风里松树的声音'],
  },
};

export function destination(meeting, actorId) {
  const [, x, z] = places[meeting.worldId][meeting.place];
  return [x + ((meeting.pair[0] === actorId) !== Boolean(meeting.reverse) ? -0.73 : 0.73), z];
}
export const meetingFor = (state, id) => state.meetings.find((m) => m.pair.includes(id));
export const otherId = (meeting, id) => meeting.pair.find((x) => x !== id);
const people = (s, id) => (id === 'self' ? s.self : s.actors.find((a) => a.id === id));
const pos = (s, id) => [s.positions[id].x, s.positions[id].z];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const topics = {
  window: /海|岸|风|岛|林|灯塔|窗/,
  table: /照片|摄影|相机|信|拓片/,
  radio: /歌|声|音乐|电台|收音机/,
  gallery: /画|创作|记|故事|档案/,
};
const lines = {
  window: [
    '陪我去窗边看看？从这里望出去，远岛只剩一条线。',
    '那就去看看，今天的海是什么颜色。',
    '远处那条线，我想再多看一会儿。',
  ],
  table: [
    '能跟我去长桌那头吗？有个细节我拿不准。',
    '走吧。你看漏的地方，说不定我能找到。',
    '一个人看的时候，我总是先看中间，很少留意边角。',
  ],
  radio: [
    '要不要去听听那台旧收音机？我想找一段旋律。',
    '好啊。你还记得开头怎么哼吗？',
    '有时候只剩一小节，也能想起一整首歌。',
  ],
  gallery: [
    '陪我去画廊站一会儿吧。换个角度也许能看清。',
    '嗯，我想听你说说最先注意到了什么。',
    '我先看到的是空白。换了你，会往那里放什么？',
  ],
};
function canInvite(state, a, b) {
  if (blocked(a, b) || blocked(b, a)) return false;
  return !state.works?.some(
    (w) =>
      !w.closed && ((w.owner === a.id && w.peer === b.id) || (w.owner === b.id && w.peer === a.id)),
  );
}

export function choosePartner(state, now) {
  const here = people(state, state.actorId).worldId;
  const free = state.actors.filter(
    (a) =>
      a.worldId === here &&
      a.id !== state.actorId &&
      !a.held &&
      !a.socialIntent &&
      !meetingFor(state, a.id) &&
      !(a.availableAt > now),
  );
  const candidates = [];
  for (const a of free)
    for (const b of free) {
      if (a === b || !canInvite(state, a, b)) continue;
      const distance = dist(pos(state, a.id), pos(state, b.id));
      if (distance > 12) continue;
      const bond = a.bonds[b.id];
      // A walk can honour an earlier plan, but it is not a substitute for
      // a decision when the two already have a history together.
      if (!bond?.promise && (bond?.visits || 0) >= 2) continue;
      const mood = relationship(a, b);
      const mutual = a.social.interests.filter((x) => b.social.interests.includes(x)).length;
      const score =
        (bond?.promise?.due <= now ? 30 : 0) +
        (mood.trust - mood.tension) * 0.06 +
        mutual * 2 +
        Math.min(bond?.visits || 0, 3) -
        distance * 0.32 -
        (bond?.lastAt > now - 180000 ? 5 : 0) -
        (a.lastInitiated || 0) / Math.max(1, now);
      candidates.push({ score, from: a.id, to: b.id });
    }
  return candidates.sort((a, b) => b.score - a.score)[0];
}

export function planTurn(state, m) {
  const task = m.phase;
  const from = m.pair[task === 'answer' || task === 'reflect' ? 1 : 0];
  const actor = people(state, from),
    partner = people(state, otherId(m, from));
  const where = places[m.worldId];
  const bond = actor.bonds?.[partner.id];
  const appointment =
    bond?.worldId === m.worldId && where[bond.promise?.place] ? bond.promise : null;
  const score = (k) =>
    (appointment?.place === k ? 15 : 0) +
    (topics[k].test(actor.goal) ? 3 : 0) +
    (topics[k].test(bond?.lastWords || '') ? 1 : 0) -
    (k === bond?.place ? 6 : 0);
  const options = Object.keys(where).sort((a, b) => score(b) - score(a));
  if (
    task === 'invite' &&
    bond?.worldId === m.worldId &&
    options.length > 1 &&
    !appointment &&
    options.includes(bond.place)
  )
    options.splice(options.indexOf(bond.place), 1);
  const preferred = options[0];
  let choices = options,
    choice = preferred,
    text = lines[preferred][0];
  if (task === 'invite' && bond?.visits)
    text =
      '上次一起去了' +
      places[bond.worldId || m.worldId][bond.place]?.[0] +
      '。这次，换个地方走走？去' +
      where[preferred][0] +
      '吧。';
  if (task === 'answer') {
    choices = m.pair.includes(state.actorId) ? [m.place, 'decline'] : [...options, 'decline'];
    if (blocked(actor, partner)) {
      choices = ['decline'];
      choice = 'decline';
      text = '我还没准备好一起走。先给我一点时间吧。';
    } else if (
      actor.held ||
      (bond?.place === m.place && bond?.visits && m.pair.includes(state.actorId))
    ) {
      choice = 'decline';
      text = '这次我想自己待一会儿。下次见。';
    } else if (!m.pair.includes(state.actorId) && score(preferred) > score(m.place) + 2) {
      text = '能不能先去' + where[preferred][0] + '？我想看看' + where[preferred][3] + '。';
    } else {
      choice = m.place;
      text = lines[choice][1];
    }
  }
  if (task === 'decide') {
    choices = [m.place, 'decline'];
    choice = m.place;
    text = '那就听你的，去' + where[choice][0] + '。';
  }
  if (task === 'reflect') {
    choices = ['say'];
    choice = 'say';
    text = lines[m.place][2];
  }
  if (m.worldId !== 'origin' && ['invite', 'reflect'].includes(task))
    text =
      task === 'invite'
        ? '我想去' + where[choice][0] + '，一起吗？'
        : '在这里，我最在意的是' + where[m.place][3] + '。你呢？';
  if (task === 'invite' && appointment) {
    choices = [appointment.place];
    text = '还记得我们约好去' + where[appointment.place][0] + '吗？一起去把这件事做完吧。';
  }
  const context =
    personalContext(state, actor, partner) +
    '\n地点代码和可见事物 ' +
    JSON.stringify(Object.fromEntries(options.map((k) => [k, where[k][0] + ' · ' + where[k][3]]))) +
    (m.place ? '\n当前提议地点 ' + m.place + ' ' + where[m.place][0] : '') +
    '\n允许的选择 ' +
    choices.join('、') +
    '。decline 代表拒绝，say 表示只说话。';
  return {
    task,
    from,
    choices,
    context,
    fallback: { choice, text },
    meetingId: m.id,
    token: m.token,
  };
}

export function personalContext(state, actor, partner) {
  const bond = actor.bonds?.[partner.id];
  const history = actor.memories
    .slice(-12)
    .filter((m) => {
      const e = state.events.findLast((x) => x.id === m.eventId);
      return !e?.projectId || e.witnessIds.includes(partner.id);
    })
    .slice(-8)
    .map(
      (e) =>
        (e.actorId === 'self' ? '来访者' : people(state, e.actorId)?.name || '居民') +
        '〔' +
        e.type +
        '〕' +
        e.text.slice(0, 130),
    );
  const temperament =
    {
      wenxi: '习惯从眼前的细节找证据，对传闻很谨慎。拿不准时会问别人怎么看。',
      shiyi: '在意别人为什么这么做，爱记一句有意思的话。可以反问或提出不同的打算。',
      post: '看重亲见的记录，不轻易下判断。',
      'forest-post': '重视收信人的意愿，对没说出口的话感兴趣。',
    }[actor.id] || '按照自己的目标行动，有权不同意对方。';
  return (
    temperament +
    '我叫' +
    actor.name +
    '。我在意的事是' +
    (actor.goal || '').replace(/[。！]$/, '') +
    (actor.drive ? '。我想' + actor.drive.want + '，但怕' + actor.drive.fear : '') +
    (bond?.boundary ? '。我不愿越过的界限是' + bond.boundary : '') +
    (bond?.trust != null
      ? '。对对方' +
        (blocked(actor, partner) ? '仍然有戒心' : bond.trust > 58 ? '很信任' : '还在试探')
      : '') +
    '。对面是' +
    (partner.id === 'self' ? '来访者' : partner.name) +
    '。' +
    (bond?.promise ? '还有一个约定，去' + bond.promise.label + '。' : '') +
    (bond?.visits
      ? '和这个人曾经同行' +
        bond.visits +
        '次，上次去了' +
        (places[bond.worldId]?.[bond.place]?.[0] || '同行的地方') +
        '。' +
        (bond.lastWords ? '那次对方说过「' + bond.lastWords + '」。' : '')
      : '') +
    '请勿编造具体年份、姓名、物品细节或过去的经历。\n我亲历的片段，按时间从早到晚排列\n' +
    history.join('\n')
  );
}

export function actLife(type, p, state, time, { id, witnessedEvent }) {
  const get = (who) => people(state, who);
  const remove = (m) => {
    state.meetings = state.meetings.filter((n) => n.id !== m.id);
  };
  const advance = (m, phase, delay = 0) => {
    m.phase = phase;
    m.token = id('turn');
    m.due = time + delay;
    m.until = time + (phase === 'walk' ? 150000 : 55000);
  };
  function fact(m, kind, who, text, extra = {}) {
    const e = witnessedEvent(state, time, kind, get(who), text, {
      meetingId: m.id,
      to: otherId(m, who),
      place: m.place,
      sourceId: m.lastEvent || null,
      ...extra,
    });
    m.lastEvent = e.id;
    return e;
  }
  function finish(m, wait) {
    for (const who of m.pair) get(who).availableAt = time + wait;
    remove(m);
  }
  if (type === 'meet') {
    const human = !!p.place;
    const a = get(human ? state.actorId : p.from),
      b = get(p.to);
    if (
      !a ||
      !b ||
      a === b ||
      a.worldId !== b.worldId ||
      a.worldId !== get(state.actorId).worldId ||
      b.id === 'self' ||
      b.id === state.actorId ||
      (!human && (a.id === state.actorId || a.id === 'self' || !canInvite(state, a, b))) ||
      !state.socialSettings.enabled ||
      [a, b].some(
        (x) =>
          meetingFor(state, x.id) || x.socialIntent || x.held || (!human && x.availableAt > time),
      )
    )
      throw Error('现在有人正忙，等一会儿再约吧。');
    if (dist(pos(state, a.id), pos(state, b.id)) > (human ? 3.5 : 12))
      throw Error('对方已经走远了。');
    const m = {
      id: id('meeting'),
      worldId: a.worldId,
      pair: [a.id, b.id],
      place: null,
      started: time,
    };
    if (human) {
      if (!Object.hasOwn(places[m.worldId], p.place)) throw Error('这里没有这个地点。');
      m.place = p.place;
      fact(m, 'proposal', a.id, '要一起去' + places[m.worldId][m.place][0] + '走走吗？');
      advance(m, 'answer', 900);
    } else {
      a.lastInitiated = time;
      advance(m, 'approach');
    }
    state.meetings.push(m);
    return { meetingId: m.id };
  }
  const m = state.meetings.find((x) => x.id === p.meetingId);
  if (!m || m.token !== p.token) throw Error('这次相遇已经改变。');
  const [a, b] = m.pair.map(get);
  const apart = dist(pos(state, a.id), pos(state, b.id));
  const invalid = m.pair.some(
    (w) => get(w).worldId !== m.worldId || get(w).socialIntent || get(w).held,
  );
  if (type === 'leaveMeeting' && m.pair.includes(state.actorId)) {
    if (m.phase === 'reflect') {
      const c = state.chapters.find((c) => c.key === m.id);
      if (c) c.ongoing = false;
    } else if (m.lastEvent)
      fact(m, 'parted', state.actorId, get(state.actorId).name + '先离开了。', {
        witnessIds: [state.actorId],
      });
    finish(m, 18000);
    return {};
  }
  if (!state.socialSettings.enabled) throw Error('居民行动已暂停。');
  if (
    invalid ||
    time >= m.until ||
    (['answer', 'decide', 'invite', 'reflect'].includes(m.phase) && apart > 4)
  ) {
    if (m.lastEvent && m.phase !== 'reflect')
      fact(m, 'parted', a.id, '这次同行没有继续。', { witnessIds: [], controlledBy: 'world' });
    if (m.phase === 'reflect') {
      const chapter = state.chapters.find((c) => c.key === m.id);
      if (chapter) chapter.ongoing = false;
    }
    finish(m, 22000);
    return {};
  }
  if (type === 'checkMeeting') {
    if (m.phase === 'approach' && apart <= 2.25 && p.clear) {
      advance(m, 'invite');
      return {};
    }
    if (
      m.phase !== 'walk' ||
      time < m.due ||
      !p.clear ||
      m.pair.some(
        (w) => dist(pos(state, w), destination(m, w)) > (w === state.actorId ? 1.65 : 0.36),
      ) ||
      apart > 3.1
    )
      return { changed: false };
    const place = places[m.worldId][m.place][0];
    const event = fact(m, 'together', a.id, a.name + '和' + b.name + '一起到了' + place + '。', {
      controlledBy: 'world',
    });
    for (const actor of [a, b]) {
      const partner = otherId(m, actor.id);
      const previous = actor.bonds[partner];
      const honored = previous?.worldId === m.worldId && previous.promise?.place === m.place;
      const guarded = previous?.tension > 0 || blocked(actor, get(partner));
      const gain = guarded ? 0 : honored ? 7 : previous?.place === m.place ? 0 : 2;
      actor.bonds[partner] = {
        ...previous,
        closeness: Math.min(100, (previous?.closeness || 0) + gain),
        ...(honored ? { kept: (previous.kept || 0) + 1, promise: null } : {}),
        visits: (actor.bonds[partner]?.visits || 0) + 1,
        place: m.place,
        lastAt: time,
        sourceId: event.id,
        worldId: m.worldId,
      };
      if (!guarded) actor.attitude[partner] = { text: '一起去过' + place, sourceId: event.id };
    }
    advance(m, 'reflect', 1400);
    return { eventId: event.id };
  }
  if (
    type !== 'meetingTurn' ||
    !['invite', 'answer', 'decide', 'reflect'].includes(m.phase) ||
    time < m.due
  )
    throw Error('还不能替这段相遇作决定。');
  const turn = planTurn(state, m);
  if (
    turn.from === state.actorId ||
    turn.from !== p.from ||
    !turn.choices.includes(p.choice) ||
    typeof p.text !== 'string' ||
    !p.text.trim() ||
    p.text.length > 160
  )
    throw Error('这不是当前居民可以作出的选择。');
  const speech = (kind) =>
    fact(m, kind, p.from, p.text.trim(), { voice: p.voice === 'model' ? 'model' : 'policy' });
  if (m.phase === 'reflect') {
    const e = speech('reflection');
    for (const [listener, speaker] of [
      [a, b],
      [b, a],
    ]) {
      const bond = listener.bonds[speaker.id];
      const last = state.events.findLast(
        (x) =>
          x.meetingId === m.id &&
          x.actorId === speaker.id &&
          ['proposal', 'alternative', 'agreement', 'reflection', 'speech', 'reply'].includes(
            x.type,
          ) &&
          x.witnessIds.includes(listener.id),
      );
      if (bond && last) {
        bond.lastWords = last.text;
        bond.lastWordsId = last.id;
      }
    }
    finish(m, 50000);
    return { eventId: e.id };
  }
  if (p.choice === 'decline') {
    speech('decline');
    finish(m, 65000);
    return {};
  }
  const old = m.place;
  m.place = p.choice;
  if (m.phase === 'invite') {
    speech('proposal');
    advance(m, 'answer', 2800);
  } else if (old !== m.place) {
    speech('alternative');
    advance(m, 'decide', 2400);
  } else {
    speech('agreement');
    m.reverse = pos(state, a.id)[0] > pos(state, b.id)[0];
    advance(m, 'walk', 1800);
  }
  return {};
}
