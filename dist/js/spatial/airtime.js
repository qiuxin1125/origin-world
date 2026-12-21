// A finite slot on a shared frequency. Each participant brings only their own
// phrase. The pair can disagree about how to spend the same eight beats.
import { byId, free, relationship, blocked } from './ambitions.js';

const music = {
  wenxi: [
    '退潮以后',
    '岸边忽近忽远的两拍',
    '潮水退得很慢。我不想让人把它听成一场大雨。',
    [57, 0, 64, 62, 0, 59, 57, 0],
  ],
  shiyi: [
    '忘词的人',
    '副歌前的吸气声',
    '我有点舍不得唱完。唱到最后，别人就会知道我没记住词。',
    [64, 67, 69, 0, 67, 64, 62, 60],
  ],
  post: [
    '白塔报时',
    '白塔用来校时的四声钟',
    '这四声钟要是迟了，有人会把手表也拨慢。',
    [72, 0, 72, 0, 72, 0, 60, 0],
  ],
  'forest-post': [
    '来信了',
    '邮局门上碰响的小铃',
    '只响一次就好。多响一次，好像我在催谁来开门。',
    [76, 72, 0, 0, 0, 0, 0, 0],
  ],
};
const phrase = (a) =>
  music[a.id] || [
    '岛上的新声音',
    '一小段自己哼的曲子',
    '我想让人听出是我。',
    [60, 64, 67, 0, 67, 0, 62, 60],
  ];
export function nextBroadcast(s, t) {
  const history = s.works.filter((w) => w.kind === 'air'),
    last = history.at(-1);
  if (last && !last.closed) return;
  const finished = s.works.filter((w) => w.kind !== 'air' && w.closed);
  if (!finished.length) return;
  const since = last ? s.chapters.length - last.lastAtIndex : Infinity;
  const waiting = last && since < 5;
  const pool = s.actors.filter(
    (a) => free(s, a, t) && !s.works.some((w) => !w.closed && w.next === a.id),
  );
  const pairs = [];
  for (const a of pool)
    for (const b of pool) {
      if (a.worldId === b.worldId) continue;
      const r = relationship(a, b);
      const n = history.filter((w) => w.owner === a.id && w.peer === b.id).length;
      const shared = finished.findLast(
        (w) => [w.owner, w.peer].includes(a.id) && [w.owner, w.peer].includes(b.id),
      );
      const timeSince = last ? t - last.at : Infinity;
      // A day between encores. Do not manufacture a new dispute every tick.
      if (last && (timeSince < 4 * 3600000 || (n && timeSince < 86400000))) continue;
      const losing = s.frequency?.lost === a.id;
      const score =
        (losing ? 9 : 0) +
        (shared ? 3 : 0) +
        r.tension / 12 -
        12 * n -
        (last?.owner === b.id ? 1 : 0) -
        history.slice(-2).filter((w) => w.peer === b.id || w.owner === a.id).length * 3;
      pairs.push({ a, b, score, shared, n });
    }
  if (!pairs.length) return;
  const { a, b, shared, n } = pairs.sort((x, y) => y.score - x.score)[0];
  const [title, part, line, notes] = phrase(a),
    [rival, other, , answer] = phrase(b);
  const reprise = n > 0;
  const seed = 'air-' + a.id + '-' + b.id + '-' + n;
  const cause = s.frequency?.lost === a.id ? last : shared;
  const theme = reprise ? title + '变奏 · ' + rival : title + '和' + rival;
  const picked = notes.map((note, i) => (note ? note + [0, 5, -3, 2, 7, -5][(i * n) % 6] : 0));
  return {
    owner: a.id,
    peer: b.id,
    title: theme,
    kind: 'air',
    place: 'radio',
    seed,
    weight: waiting ? -30 : 7,
    originId: cause?.lastId || null,
    originChapter: cause?.previousId || null,
    at: t,
    part,
    other,
    notes: picked,
    answer,
    line,
    reprise,
    opening:
      (s.frequency?.lost === a.id ? '上回被挤掉的那段声音，又回到了节目单上。' : '') +
      '电台只剩八拍。' +
      a.name +
      '想放' +
      part +
      '，' +
      b.name +
      '要放' +
      other +
      '。两段都放不下。',
  };
}

export function airChoices({ a, b, w }, offer) {
  const r = relationship(a, b);
  if (w.phase === 'airReply') {
    if (w.action === 'yield') {
      offer('keep', a.drive.urgency * 10 + 2, 'protect', '接下整段时间，只放自己的声音');
      offer('duet', r.trust / 6 - r.tension / 10 + 2, 'share', '只拿四拍，把另一半还给对方');
    } else {
      offer('protest', r.tension / 4 + 5, 'protect', '拒绝替对方报幕，退出这一次节目');
      offer('listen', a.drive.care * 8 + r.trust / 12, 'repair', '留下来听完，放弃自己这段');
    }
    return;
  }
  offer(
    'claim',
    a.drive.urgency * 9 + (blocked(a, b) ? 4 : 0),
    'protect',
    '用满整段，把对方挤出这次节目',
  );
  offer(
    'yield',
    a.drive.care * 6 + r.trust / 15 - r.tension / 10,
    'share',
    '把八拍让出去，同意对方取用自己的前四拍',
  );
}

export function airEffect({ a, b, w }, code) {
  const A = a.name,
    B = b.name;
  const spec = {
    claim: [
      '抢播',
      '八拍都归我',
      A + '把自己的声音推到最响。排在后面的' + w.other + '被挤出了这一轮。',
      '欠对方一次发声的机会',
      '另一人可以拒绝报幕。',
      w.line,
      [-4, 10, 0],
      [-10, 18, -4],
    ],
    yield: [
      '让出',
      '把旋钮拧到底',
      A + '一点点拧低了自己的那一路，直到指针落在零上。',
      '可能整段都听不见自己的声音',
      '对方可以独播，也可以把前四拍还回来。',
      '我给你八拍。要是用不完，前半段还给我就好。',
      [2, -2, 0],
      [6, -5, 3],
    ],
    keep: [
      '独奏',
      '第八拍也没留',
      A + '等到最后一拍才松开手。电台里，只有' + w.other + '。',
      '没给对方留下一拍',
      '本轮只播后一人的声音。',
      phrase(a)[2],
      [3, -3, 1],
      [-4, 8, -2],
    ],
    duet: [
      '合奏',
      '从第五拍接住你',
      A + '数到四，把' + w.other + '放在了' + w.part + '后面。',
      '自己的曲子只剩一半',
      '各占半段，两个声音都能在电台听见。',
      '数到四就停。剩下四拍，我想接着你那个音往下走。',
      [7, -9, 4],
      [9, -11, 4],
    ],
    protest: [
      '失和',
      '没有人报幕',
      A + '没有念出' + B + '的名字。红灯亮着，' + w.part + '就这样响了起来。',
      '放弃报幕和自己的节目',
      '本轮只有一段独奏，失去搭档的支持。',
      '要我用自己的声音告诉别人，今天没有我的位置？我不念。',
      [-8, 14, -5],
      [-4, 7, -3],
    ],
    listen: [
      '留下',
      '没有调走的频率',
      A + '听完了' + w.part + '。手指在桌沿跟着敲，敲到第八下才停。',
      '这次听不到自己的声音',
      '保留独奏，没能出声的人获得下一轮优先权。',
      '我还在听。可我也想知道，你听过我的那段没有？',
      [2, -5, -1],
      [5, -5, 2],
    ],
  };
  const [tag, title, beat, cost, result, line, self, other] = spec[code];
  return { tag, title, beat, cost, result, line, self, other, phase: w.phase ? null : 'airReply' };
}

export function broadcast(s, w, code, sourceId) {
  const shared = code === 'duet',
    second = code === 'keep';
  const authors = shared ? [w.owner, w.peer] : [second ? w.peer : w.owner];
  const title =
    authors.map((id) => phrase(byId(s, id))[0]).join(' × ') + (w.reprise ? ' · 变奏' : '');
  s.frequency = {
    title,
    sourceId,
    authors,
    lost: shared ? null : second ? w.owner : w.peer,
    notes: shared ? w.notes.slice(0, 4).concat(w.answer.slice(0, 4)) : second ? w.answer : w.notes,
  };
}
