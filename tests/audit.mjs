/**
 * Read-only comparison of away episodes, in chronological order, inclusive and
 * numbered from 1. Run with the same window length on each side of a change.
 *
 * node tests/audit.mjs <world.json>          # first 36 episodes
 * node tests/audit.mjs <world.json> 37 72   # episodes 37–72
 *
 * Accepts the server envelope or the browser's serialized state. Never prints
 * the storage key, file path, character names, quotations or private notes.
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const opposition = new Set(['分歧', '拒绝', '撤回', '搁置', '争执', '失信', '决裂', '改期']);
const present = (value) => (typeof value === 'string' ? !!value.trim() : !!value);
const normalize = (text) =>
  String(text ?? '')
    .normalize('NFKC')
    .replace(/[\p{P}\p{S}\s]/gu, '');
const count = (rows, test) => rows.filter(test).length;
function histogram(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]));
}
function repeats(values) {
  const lines = values.map(normalize).filter(Boolean);
  const unique = new Set(lines).size;
  return { 总数: lines.length, 不同: unique, 重复: lines.length - unique };
}

// Prefer the shortest period when two cycles cover the same number of episodes.
function longestLoop(tags) {
  let result = null,
    span = 0;
  for (let size = 1; size <= 6; size++) {
    let streak = 0;
    for (let i = size; i < tags.length; i++) {
      streak = tags[i] === tags[i - size] ? streak + 1 : 0;
      const times = Math.floor(streak / size) + 1;
      if (times < 2 || times * size <= span) continue;
      span = times * size;
      result = { 节奏: tags.slice(i - size + 1, i + 1), 轮数: times, 总集数: span };
    }
  }
  return result;
}

function pairs(text) {
  const chars = Array.from(normalize(text));
  return new Set(chars.slice(1).map((ch, i) => chars[i] + ch));
}
function similarity(texts) {
  const grams = texts.map(pairs).filter((set) => set.size);
  if (grams.length < 2) return null;
  let total = 0,
    near = 0;
  for (let i = 1; i < grams.length; i++) {
    let best = 0;
    for (let j = 0; j < i; j++) {
      const a = grams[i],
        b = grams[j];
      let overlap = 0;
      for (const token of a) if (b.has(token)) overlap++;
      best = Math.max(best, (2 * overlap) / (a.size + b.size));
    }
    total += best;
    if (best >= 0.6) near++;
  }
  return {
    可比较: grams.length - 1,
    最相似前篇均值: +(total / (grams.length - 1)).toFixed(3),
    达到六成: near,
  };
}

export function audit(state, first = 1, last = 36) {
  if (
    !Array.isArray(state?.chapters) ||
    !Array.isArray(state?.events) ||
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(last) ||
    first < 1 ||
    first > last
  )
    throw Error('Invalid journal or range');
  const along = state.chapters
    .filter((c) => c.background)
    .sort((a, b) => a.updatedAt - b.updatedAt);
  const window = along.slice(first - 1, last);
  if (!window.length) throw Error('Empty range');
  const byId = new Map(state.events.map((e) => [e.id, e]));
  const episodes = window.map((c) =>
    (c.sourceEventIds || []).map((id) => byId.get(id)).filter(Boolean),
  );
  const patterns = episodes
    .map((events) =>
      events
        .filter((e) => e.type !== 'recollection')
        .map((e) => e.type)
        .join('>'),
    )
    .filter(Boolean);
  const tags = window.map((c) => c.episodeTag || '其他');
  const cast = window.map((c) =>
    [...new Set(c.actorIds || [])].filter((id) => id !== 'self').sort(),
  );
  const duos = cast.filter((ids) => ids.length === 2).map((ids) => JSON.stringify(ids));
  const actions = window.map((c) => c.decision).filter((d) => present(d?.action));
  const deltas = actions
    .map((d) => d.delta)
    .filter((d) => [d?.closeness, d?.trust, d?.tension].some(Number.isFinite));
  const conflict = (c) =>
    opposition.has(c.episodeTag) || c.decision?.delta?.trust < 0 || c.decision?.delta?.tension > 0;

  // A label or previousId is not causal evidence. Only count a source pointing
  // to an earlier episode in this window. Exclude quotations of past events.
  const origins = new Map(),
    sources = new Set(),
    consequences = new Set();
  for (const [i, events] of episodes.entries()) {
    for (const e of events) {
      if (origins.has(e.id)) continue;
      if (e.type !== 'recollection' && origins.has(e.sourceId) && origins.get(e.sourceId) < i) {
        sources.add(origins.get(e.sourceId));
        consequences.add(i);
      }
      origins.set(e.id, i);
    }
  }
  return {
    区间: {
      起: first,
      止: first + window.length - 1,
      集数: window.length,
      离线推演: count(window, (c) => c.catchUp),
    },
    节奏: {
      集数分布: histogram(tags),
      相约或履约: count(tags, (t) => t === '相约' || t === '履约'),
      最长连续标签循环: longestLoop(tags),
      不同事件序列: new Set(patterns).size,
      同一事件序列最多出现: Math.max(0, ...Object.values(histogram(patterns))),
      标题: repeats(window.map((c) => c.title)),
      提问: repeats(
        episodes
          .flat()
          .filter((e) => e.type === 'proposal' && /[?？]/.test(e.text))
          .map((e) => e.text),
      ),
      复述前情: count(episodes, (events) => events.some((e) => e.type === 'recollection')),
      正文相似度: similarity(
        window.map((c, i) => c.summary || episodes[i].map((e) => e.text).join('')),
      ),
    },
    参与: {
      居民人数: new Set(cast.flat()).size,
      出场集数从高到低: Object.values(histogram(cast.flat())).sort((a, b) => b - a),
      独处: count(cast, (ids) => ids.length === 1),
      双人: duos.length,
      不同双人组: new Set(duos).size,
      最常出现组合集数: Math.max(0, ...Object.values(histogram(duos))),
    },
    选择: {
      有行动记录: actions.length,
      行动种类: new Set(actions.map((d) => d.action)).size,
      作出选择的居民人数: new Set(actions.map((d) => d.actorId).filter(Boolean)).size,
      有理由代价及备选: count(actions, (d) => [d.reason, d.cost, d.alternative].every(present)),
      分歧信号: count(window, conflict),
    },
    关系变化: deltas.length
      ? {
          有记录: deltas.length,
          信任上升: count(deltas, (d) => d.trust > 0),
          信任下降: count(deltas, (d) => d.trust < 0),
          紧张上升: count(deltas, (d) => d.tension > 0),
          紧张缓和: count(deltas, (d) => d.tension < 0),
          亲近上升: count(deltas, (d) => d.closeness > 0),
          亲近下降: count(deltas, (d) => d.closeness < 0),
        }
      : null,
    承接: {
      有上篇链接: count(window, (c) => c.previousId),
      引用了前集事件的集数: consequences.size,
      事件被后续引用的集数: sources.size,
      找不到来源事件的集数: count(
        window,
        (c, i) => c.sourceEventIds?.length !== episodes[i].length,
      ),
    },
    口径: [
      '统计区间内的离场章节。正文去标点后，以相邻两字集合计算 Dice 系数。每集取与此前各集的最高值，首集除外。',
      '最长循环统计周期不超过 6 集的标签序列。事件序列按每集事件类型排列，忽略前情复述。',
      '分歧信号来自冲突标签、信任下降或紧张上升。行动和关系按 decision 字段计，未记录差值时为 null。各变化可同时发生。',
      '承接仅统计区间内跨集的 sourceId，排除复述。引用未必改变后续选择，相似度也无法判断情节是否动人。',
    ],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, from, to, ...extra] = process.argv.slice(2);
  try {
    if (!file || extra.length || Boolean(from) !== Boolean(to)) throw Error();
    const save = JSON.parse(readFileSync(file, 'utf8'));
    const state = typeof save.raw === 'string' ? JSON.parse(save.raw) : (save.raw ?? save);
    const report = audit(state, Number(from ?? 1), Number(to ?? 36));
    console.log(JSON.stringify(report, null, 2));
  } catch {
    console.error('存档或集数范围无效。用法 node tests/audit.mjs <存档路径> [起始集 结束集]');
    process.exitCode = 1;
  }
}
