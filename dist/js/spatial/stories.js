import { places } from './life.js';

const voices = new Set([
  'speech',
  'say',
  'letter',
  'reply',
  'proposal',
  'alternative',
  'decline',
  'agreement',
  'reflection',
  'recognition',
]);
const placeName = (e) => places[e.worldId]?.[e.place]?.[0];
export const excerpt = (s, n) =>
  Array.from(s).length <= n ? s : Array.from(s).slice(0, n).join('') + '…';
export function validEdition(text, chapter, state) {
  if (typeof text !== 'string' || text.trim().length < 12 || text.length > 900) return false;
  if (/[「」«»]|[“”]/.test(text.replace(/“[^“”]+”/g, ''))) return false;
  const narration = text.replace(/“[^”]*”/g, '');
  if (!chapter.actorIds.includes('self') && /[你您我]/.test(narration)) return false;
  if (
    state.actors.some(
      (a) => !chapter.actorIds.includes(a.id) && a.name.length > 1 && narration.includes(a.name),
    )
  )
    return false;
  if (
    !chapter.actorIds.some(
      (id) => id !== 'self' && text.includes(state.actors.find((a) => a.id === id)?.name),
    ) &&
    !chapter.actorIds.includes('self')
  )
    return false;
  const evidence = state.events
    .filter((e) => chapter.sourceEventIds.includes(e.id))
    .map((e) => e.text)
    .join('');
  if (
    /[‘’]/.test(text) ||
    [...text.matchAll(/“([^”]+)”/g)].some((match) => !evidence.includes(match[1]))
  )
    return false;
  return ![
    ...text.matchAll(
      /小时候|童年|长大|父亲|母亲|那一年|\d{3,}|拥抱|牵手|亲吻|触摸|抚摸|指尖|伸手|快门|落泪|结婚|吻了|相拥|握住|递给|约定明天/g,
    ),
  ].some((match) => !evidence.includes(match[0]));
}
const titles = {
  table: '长桌的另一端',
  window: '并肩看过的风景',
  radio: '听见同一段旋律之前',
  gallery: '留白的地方',
};
export function prose(events) {
  return events
    .flatMap((e, i) => {
      const partner = events.find((o) => o.actorId === e.to)?.actorName;
      if (voices.has(e.type)) {
        const verb =
          {
            letter: '给' + (e.toName || '对方') + '写道',
            proposal: '问',
            alternative: '换了个主意',
            agreement: '应了下来',
            decline: '婉拒了邀请',
            reflection: e.episodeId ? '回答' : '又说',
            reply: '回答',
            recognition: '认出了来客',
          }[e.type] || '说';
        const who = i === 0 && partner ? e.actorName + '对' + partner : e.actorName;
        return [who + verb + '，«' + e.text + '»'];
      }
      if (['post_seen', 'social_ignore'].includes(e.type)) return [];
      return [e.text];
    })
    .map((s) => s.replaceAll('«', '“').replaceAll('»', '”'));
}

// A chapter is a projection. Never feed an editor's retelling back into perception.
export function collectStories(state, from) {
  const events = state.events;
  for (let i = from; i < events.length; i++) {
    const e = events[i];
    if (e.projectId && e.episodeId) continue;
    let key = e.meetingId,
      extra = [],
      title,
      followUpId,
      photoId = e.photoId;
    if (key) {
      const name = placeName(e);
      title =
        e.type === 'decline'
          ? '没能同行的这一次'
          : e.type === 'parted'
            ? '未走完的一段路'
            : ['together', 'reflection'].includes(e.type)
              ? titles[e.place] || name
              : '去' + name + '吗？';
      if (e.type === 'proposal' || e.type === 'speech') continue;
    } else if (e.type === 'reply') {
      const source = events.find((x) => x.id === e.speechId);
      if (!source) continue;
      const previous = state.chapters.findLast(
        (c) =>
          (!source.chapterId || c.previousId === source.chapterId) &&
          c.kind === 'talk' &&
          c.worldId === e.worldId &&
          c.actorIds.includes(e.actorId) &&
          c.actorIds.includes(e.to) &&
          e.time - c.updatedAt < 180000 &&
          c.sourceEventIds.length < 14,
      );
      key = previous?.key || source.id;
      followUpId = source.chapterId;
      title = previous?.title || '“' + excerpt(source.text, 16) + '”';
      extra = [source];
    } else if (e.type === 'mount') {
      key = e.id;
      title = '第七码头，退潮以后';
      const give = events.find((x) => x.id === e.sourceId);
      const pickup = events
        .slice(0, i)
        .findLast((x) => x.type === 'pickup' && x.item === 'photo' && x.actorId === give?.actorId);
      extra = [pickup, give].filter(Boolean);
    } else if (e.type === 'exhibit') {
      key = e.id;
      title = '墙上多了一张照片';
      extra = events.filter((x) => x.id === e.sourceId);
    } else if (e.type === 'return') {
      key = e.id;
      title =
        e.item === 'postcard'
          ? '从雾林寄回的信'
          : e.item === 'rubbing'
            ? '带回一段海岸线'
            : '空手返航';
      extra = events.slice(0, i).filter((x) => x.visitId === e.visitId || x.id === e.sourceId);
    } else if (
      e.type === 'recognition' &&
      events.find((x) => x.id === e.sourceId)?.type === 'return'
    ) {
      key = e.sourceId;
    } else continue;
    const existing = state.chapters.find((c) => c.key === key);
    if (e.meetingId && e.type === 'reply' && existing) title = existing.title;
    const pair = e.meetingId && events.find((x) => x.meetingId === key && x.type === 'proposal');
    const previous = existing
      ? null
      : state.chapters.findLast(
          (c) =>
            ['meeting', 'life'].includes(c.kind) &&
            e.meetingId &&
            c.participants?.includes(pair?.actorId) &&
            c.participants.includes(pair?.to),
        );
    const ids = new Set([...(existing?.sourceEventIds || []), ...extra.map((x) => x.id), e.id]);
    const related = events
      .slice(0, i + 1)
      .filter((x) => ids.has(x.id) || (e.meetingId && x.meetingId === e.meetingId));
    const paragraphs = prose(related);
    const chapter = {
      ...(e.background ? { background: true, catchUp: !!e.catchUp, episodeTag: '后续' } : {}),
      previousId: existing?.previousId || followUpId || previous?.id || null,
      participants: pair ? [pair.actorId, pair.to] : null,
      id: 'life-' + key,
      key,
      title: title || existing?.title,
      kind: e.meetingId ? 'meeting' : e.type === 'reply' ? 'talk' : 'journey',
      actorIds: [...new Set(related.flatMap((x) => [x.actorId, x.to]).filter(Boolean))],
      worldId: related[0].worldId,
      sourceEventIds: related.map((x) => x.id),
      updatedAt: e.time,
      readAt: existing?.readAt || null,
      photoId: photoId || null,
      summary: paragraphs.join('\n\n'),
      edition: null,
      ongoing: !!e.meetingId && ['alternative', 'agreement', 'together', 'reply'].includes(e.type),
    };
    if (e.meetingId && e.type === 'reflection') {
      const agreement = related.find((x) => x.type === 'agreement');
      if (agreement)
        chapter.title = excerpt(
          e.text.split(/[，。！、？…]/u).find((s) => s.length >= 4) || chapter.title,
          16,
        );
    }
    if (existing) Object.assign(existing, chapter);
    else state.chapters.push(chapter);
  }
}

// The fallback uses verbatim dialogue and verified outcomes only, even without a model.
export function arrange(events) {
  const first = events[0],
    last = events.at(-1);
  if (!first) return '';
  if (first.episodeId) return prose(events).join('\n\n');
  if (first.type === 'proposal' && events.some((e) => e.type === 'speech'))
    return prose(events).join('\n\n');
  if (first.type !== 'proposal') {
    const lines = prose(events);
    const opening =
      first.type === 'speech'
        ? '最早被记下的，是一句话。'
        : first.type === 'post_publish'
          ? '最初，只有一条动态。'
          : '这一段，留在了' +
            { tide: '潮汐档案馆', forest: '雾林邮局', origin: '群岛会客厅' }[first.worldId] +
            '的记录里。';
    return [opening, ...lines].join('\n\n');
  }
  const reply = events.find((e) => e.actorId === first.to);
  const together = events.find((e) => e.type === 'together');
  const alternative = events.find((e) => e.type === 'alternative');
  const agreed = events.find((e) => e.type === 'agreement');
  const place = placeName(first),
    changed = alternative && placeName(alternative);
  const paragraphs = [
    '“' + first.text + '”',
    first.actorName +
      '先开了口。' +
      (reply ? '这句话是说给' + reply.actorName + '听的。' : '') +
      '最初提到的地方，是' +
      place +
      '。',
  ];
  if (alternative)
    paragraphs.push(
      '可是' + alternative.actorName + '有另一个去处。' + '“' + alternative.text + '”',
    );
  if (agreed) paragraphs.push('“' + agreed.text + '”' + agreed.actorName + '答应了。');
  if (together)
    paragraphs.push(
      (changed ? '最后，两人去的是' + changed + '。' : together.text) +
        (last.type === 'reflection' ? '到了那里，' + last.actorName + '又说了这么一句。' : ''),
    );
  if (last.type === 'reflection') paragraphs.push('“' + last.text + '”');
  if (last.type === 'decline')
    paragraphs.push('“' + last.text + '”' + last.actorName + '没有答应。这一次，话就说到了这里。');
  if (last.type === 'parted') paragraphs.push(last.text);
  return paragraphs.join('\n\n');
}

export function saveEdition(state, p) {
  const chapter = state.chapters.find((c) => c.id === p.chapterId);
  if (!chapter || chapter.sourceEventIds.at(-1) !== p.lastEvent || chapter.ongoing)
    throw Error('这段经历已经有新进展，请重新整理。');
  if (p.arrange) {
    const ids = new Set(chapter.sourceEventIds);
    chapter.edition = {
      text: arrange(state.events.filter((e) => ids.has(e.id))),
      lastEvent: p.lastEvent,
      kind: 'documentary',
    };
  } else {
    if (!validEdition(p.text, chapter, state)) throw Error('这次改写与现场记录不符。');
    chapter.edition = { text: p.text.trim(), lastEvent: p.lastEvent, kind: 'model' };
  }
  return {};
}
export function storyText(chapter, events) {
  if (chapter.edition?.lastEvent === chapter.sourceEventIds.at(-1)) return chapter.edition.text;
  return prose(events).join('\n\n') || chapter.summary;
}
export function exportStory(chapter, events) {
  return [
    '《' + chapter.title + '》',
    '源界 · ' + new Date(chapter.updatedAt).toLocaleString('zh-CN'),
    storyText(chapter, events),
    ...(chapter.decision
      ? [
          '当时的选择 · ' + chapter.decision.reason + '。',
          '付出的代价 · ' + chapter.decision.cost + '。',
          chapter.decision.consequence,
        ]
      : []),
    (chapter.catchUp ? '离线推演' : chapter.background ? '后台记录' : '现场记录') +
      (chapter.edition?.kind === 'model' ? ' · 本机模型改写' : ' · 纪实整理'),
    chapter.catchUp ? '—— 推演记录 ——' : '—— 现场记录 ——',
    ...events.map(
      (e) => new Date(e.time).toLocaleString('zh-CN') + ' · ' + e.actorName + '  ' + e.text,
    ),
  ].join('\n\n');
}
