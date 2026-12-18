// A read-only view over the journal. Only recorded facts may put a chapter in the away queue.
export const isUnread = (chapter) => chapter.readAt == null || chapter.readAt < chapter.updatedAt;

export function episodeIndex(state, { awaySince, awayUntil = Date.now() } = {}) {
  const hasWindow =
    Number.isFinite(awaySince) && Number.isFinite(awayUntil) && awayUntil > awaySince;
  const byId = new Map(state.events.map((event) => [event.id, event]));
  const all = state.chapters
    .map((chapter) => {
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
      return { chapter, events, awayEvents, awayAt };
    })
    .sort((a, b) => a.chapter.updatedAt - b.chapter.updatedAt);
  const away = all.filter((item) => item.awayEvents.length).sort((a, b) => a.awayAt - b.awayAt);
  const byChapter = new Map(all.map((item) => [item.chapter.id, item]));
  return { all, away, hasWindow, byChapter };
}

// Read forward in time, even when the archive is displayed newest first.
// Opening a later episode out of order must never mark skipped ones read.
export function readingOrder(index, filter = 'all', partner = null) {
  const entries =
    filter === 'all'
      ? index.all
      : filter === 'away'
        ? index.away
        : index.all.filter(
            ({ chapter: c }) =>
              c.actorIds.includes(filter) && (!partner || c.actorIds.includes(partner)),
          );
  const unread = entries.filter((item) => isUnread(item.chapter));
  return { entries, unread, pick: unread[0] || entries[0] };
}

// Local calendar days, including daylight-saving transitions, not 24-hour buckets.
export function episodeDays(entries) {
  const days = new Map();
  for (const item of entries) {
    const day = new Date(item.awayAt).setHours(0, 0, 0, 0);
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
