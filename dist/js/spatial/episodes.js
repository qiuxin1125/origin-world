// A read-only view over the journal. Only recorded facts may put a chapter in the away queue.
export const isUnread = (chapter) => chapter.readAt == null || chapter.readAt < chapter.updatedAt;

export function episodeIndex(state, { awaySince, awayUntil = Date.now() } = {}) {
  const hasWindow =
    Number.isFinite(awaySince) && Number.isFinite(awayUntil) && awayUntil > awaySince;
  const byId = new Map(state.events.map((event) => [event.id, event]));
  const all = state.chapters
    .map((chapter, i) => {
      const events = chapter.sourceEventIds.map((id) => byId.get(id)).filter(Boolean);
      const awayEvents = hasWindow
        ? events.filter(
            (event) =>
              (chapter.background || event.background) &&
              event.time > awaySince &&
              event.time <= awayUntil &&
              event.type !== 'post_seen' &&
              event.type !== 'social_ignore',
          )
        : [];
      const awayAt = awayEvents.length ? Math.max(...awayEvents.map((e) => e.time)) : null;
      // A directory can be filtered or reordered. A link back to an older
      // episode always uses its number in the original journal.
      return { chapter, events, awayEvents, awayAt, number: i + 1 };
    })
    .sort((a, b) => a.chapter.updatedAt - b.chapter.updatedAt);
  const away = all.filter((item) => item.awayEvents.length).sort((a, b) => a.awayAt - b.awayAt);
  const byChapter = new Map(all.map((item) => [item.chapter.id, item]));
  // A decision must come from a recorded scene. Old episodes retain their
  // original order and are never retroactively interpreted as decisions.
  const choices = all.filter(
    ({ chapter: c, events }) =>
      events.length > 0 && c.decision?.action && c.actorIds.includes(c.decision.actorId),
  );
  // Link only the visitor's actual words to a later decision. Reading a
  // chapter or entering the scene alone has no effect on the relationship.
  const advice = new Map();
  const fromSpeech = new Map();
  for (const { chapter, events } of all)
    for (const e of events)
      if (e.type === 'speech' && e.controlledBy === 'human')
        fromSpeech.set(e.id, { chapter, event: e });
  const sequels = new Map();
  for (const { chapter: c } of all) {
    const source = fromSpeech.get(c.decision?.adviceId);
    if (
      source &&
      source.event.time <= c.updatedAt &&
      source.event.to === c.decision.actorId &&
      source.event.witnessIds?.includes(c.decision.actorId)
    ) {
      advice.set(c.id, source);
    }
    const parents = new Set([byChapter.get(c.previousId)?.chapter, advice.get(c.id)?.chapter]);
    for (const parent of parents) {
      if (!parent || parent === c || parent.updatedAt > c.updatedAt) continue;
      if (!sequels.has(parent.id)) sequels.set(parent.id, []);
      sequels.get(parent.id).push(c);
    }
  }
  const pending = new Map();
  for (const work of state.works || []) {
    const latest = byChapter.get(work.previousId);
    if (
      work.closed ||
      !work.next ||
      !work.projectId ||
      !latest?.events.length ||
      latest.chapter.decision?.projectId !== work.projectId ||
      !latest.chapter.actorIds.includes(work.next)
    )
      continue;
    pending.set(work.projectId, { id: work.next, chapterId: latest.chapter.id });
  }
  return { all, away, choices, sequels, hasWindow, byChapter, pending, advice };
}

// Read forward in time, even when the archive is displayed newest first.
// Opening a later episode out of order must never mark skipped ones read.
export function readingOrder(index, filter = 'all', partner = null) {
  let entries;
  if (filter === 'choices') entries = index.choices;
  else if (filter === 'pending')
    entries = index.choices.filter(
      ({ chapter: c }) => index.pending.get(c.decision.projectId)?.chapterId === c.id,
    );
  else if (filter === 'thread')
    entries = index.choices.filter(({ chapter: c }) => partner && c.decision.projectId === partner);
  else if (filter === 'all') entries = index.all;
  else if (filter === 'away') entries = index.away;
  else
    entries = index.all.filter(
      ({ chapter: c }) => c.actorIds.includes(filter) && (!partner || c.actorIds.includes(partner)),
    );
  const unread = entries.filter((item) => isUnread(item.chapter));
  const current = filter === 'choices' ? unread.find((entry) => entry.awayEvents.length) : null;
  return { entries, unread, pick: current || unread[0] || entries[0] };
}

export function startShelf(index) {
  if (index.choices.some(({ chapter }) => isUnread(chapter))) return 'choices';
  if (index.away.some(({ chapter }) => isUnread(chapter))) return 'away';
  return 'all';
}

// The story can be several chapters behind the world. Only approach a
// responder with the chapter in which they actually received the request.
export function nextResponder(index, chapter, currentId) {
  const target = index.pending.get(chapter?.decision?.projectId);
  return target && target.id !== currentId && target.id !== 'self' ? target : null;
}

export function episodeHook({ chapter, events }) {
  if (!chapter.decision) return chapter.summary;
  const line = events.findLast(
    (e) => ['say', 'letter'].includes(e.type) && e.actorId === chapter.decision.actorId && e.text,
  );
  return line ? '“' + line.text + '”' : chapter.summary;
}

// The listener's reaction is independent. An older record with a single
// direction gives no evidence about how the other person felt.
export function perspective(d, id) {
  if (id && d?.actorId === id) return d;
  if (id && d?.otherId === id && d.otherDelta)
    return { actorId: d.otherId, otherId: d.actorId, delta: d.otherDelta };
  return null;
}

// Describe only the recorded direction, without projecting today's bond
// backwards into the episode or assuming the feeling was reciprocated.
export function relationshipChange(d, actor, other) {
  if (!d?.otherId || !actor || !other || d.actorId === d.otherId) return '';
  const { trust, closeness, tension } = d.delta || {};
  const trustLine =
    Number.isFinite(trust) && trust ? (trust > 0 ? '多了些信任' : '少了些信任') : '';
  const closenessLine =
    Number.isFinite(closeness) && closeness ? (closeness > 0 ? '亲近了些' : '疏远了些') : '';
  if (!trustLine && !closenessLine) {
    if (!Number.isFinite(tension) || !tension) return '';
    return actor + '对' + other + (tension > 0 ? '多了一层顾虑。' : '放下了些戒心。');
  }
  const join = trustLine && closenessLine ? (trust * closeness > 0 ? '，也' : '，却') : '';
  return actor + '对' + other + trustLine + join + closenessLine + '。';
}

// Local calendar days, including daylight-saving transitions, not 24-hour buckets.
export function episodeDays(entries) {
  const days = new Map();
  for (const item of entries) {
    const day = new Date(item.awayAt ?? item.chapter.updatedAt).setHours(0, 0, 0, 0);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(item);
  }
  return days;
}

export function provenance(c, events) {
  if (c.catchUp || events.some((e) => e.catchUp)) return '离线推演';
  if (c.background || events.some((e) => e.background)) return '后台记录';
  return '';
}

export function readingDuration(text) {
  // 280 Chinese characters per minute, with a brief pause for the cover.
  return Math.max(
    10000,
    Math.round(3500 + (Array.from(text.replace(/\s+/gu, '')).length * 60000) / 280),
  );
}
