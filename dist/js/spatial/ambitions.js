// Life goals belong to the resident. Projects start from witnessed events or
// from individual work, never from a literary edition or a reader's knowledge.
const drives = {
  wenxi: [
    '亲手认出旧码头的岸线，哪怕推翻自己的判断',
    '把想念当成证据，还拉别人一起签了字',
    '复核旧照',
    0.92,
    0.34,
  ],
  shiyi: [
    '把两个人相处时最容易忘掉的一瞬留下来',
    '等每个人都点头，最想写的那句已经忘了',
    '整理采访',
    0.35,
    0.95,
  ],
  post: [
    '让下一位查档的人能沿着记录复核每一笔',
    '一次好心的通融，会把猜测永久写进档案',
    '核对底本',
    0.95,
    0.24,
  ],
  'forest-post': [
    '让一封搁了太久的信抵达愿意读它的人',
    '以为自己在帮忙，却替别人打开了信',
    '清点退信',
    0.76,
    0.68,
  ],
};
export function personality(a) {
  const evidence = /找|核实|考|研究|真相|档案|查/.test(a.goal);
  const [want, fear, focus, care, urgency] = drives[a.id] || [
    a.goal.replace(/[。！]$/, ''),
    evidence ? '在证据不足时下结论' : '还没开口就失去机会',
    '整理线索',
    evidence ? 0.85 : 0.46,
    evidence ? 0.4 : 0.8,
  ];
  return { want, fear, focus, care, urgency, mood: 'neutral' };
}
export function ensureAmbitions(s) {
  for (const a of s.actors) a.drive ??= personality(a);
  s.works ??= [];
  return s;
}

export function relationship(a, b) {
  const bond = a.bonds?.[b.id] || {};
  return {
    ...bond,
    trust: bond.trust ?? Math.min(68, 44 + 2 * (bond.kept || 0) + (bond.visits ? 4 : 0)),
    tension: bond.tension || 0,
    closeness: bond.closeness || 0,
  };
}
export const blocked = (a, b) => {
  const r = relationship(a, b);
  return r.tension >= 42 || r.trust < 32 || !!r.boundary;
};
export const free = (s, a, t) =>
  a && a.id !== s.actorId && !a.held && !(a.availableAt > t) && !(a.socialIntent?.expiresAt > t);
export const byId = (s, id) => s.actors.find((a) => a.id === id);
const workTopics = {
  wenxi: [
    [
      'evidence',
      '底片里多出的一截',
      '旧照边缘有一段没把握的轮廓，裁掉就能让两条线重合。',
      '裁掉它，我就再也没法证明自己认错了。',
      'window',
    ],
    [
      'credit',
      '背面的两个名字',
      '同一个取景框，底下只空着一行署名。',
      '我想把自己的判断写清楚，不想让人替我认领。',
      'table',
    ],
    [
      'archive',
      '没标潮位的那一张',
      '照片可以贴上墙，拍照时的潮位却没有写在背面。',
      '只差一个潮位，就能差出一整座码头。',
      'gallery',
    ],
  ],
  shiyi: [
    [
      'portrait',
      '没录进歌里的那一秒',
      '电台的曲目单只记了歌名。歌与歌之间的停顿，没有地方填。',
      '我想写听歌的人，写完才想起还没问过。',
      'radio',
    ],
    [
      'credit',
      '删掉的第一人称',
      '两份口述都用了“我”，合在一起就只剩下一个人。',
      '把两个我都留着，读起来也许会很别扭。',
      'gallery',
    ],
    [
      'letter',
      '收件人一栏',
      '一篇写给旧相识的短文，写到称呼就停了笔。',
      '如果他根本不想认出自己呢？',
      'table',
    ],
  ],
  post: [
    [
      'archive',
      '白塔没有日期',
      '一张白塔方位索引只有方向，日期格空着。',
      '我能给人指方向，不能替它补一天。',
      'window',
    ],
    [
      'evidence',
      '对不齐的拓片',
      '底本的两端对得上，中间却得用手压住才肯贴平。',
      '手一松，那条缝又在。这条缝也得抄。',
      'table',
    ],
    [
      'credit',
      '铅笔写的第二行',
      '抄录人一栏只留了一个位置，复核人的名字只能写在页边。',
      '下次有人来查，凭什么只能查到我？',
      'gallery',
    ],
  ],
  'forest-post': [
    [
      'letter',
      '一封信该等多久',
      '退信格快装满了。最下面那封没有写最迟送达的日子。',
      '我可以替它等，不能替人家答应收。',
      'table',
    ],
    [
      'letter',
      '邮戳遮住的称呼',
      '寄件人把称呼写得太靠边，盖戳时得在名字和地址之间选。',
      '我宁愿让人认不出是谁，也不愿让整条街都认得。',
      'gallery',
    ],
    [
      'archive',
      '空着的回执联',
      '邮路簿上有一页签收栏空着，只能证明信曾经出门。',
      '送到门口和送到手里，是两件事。',
      'table',
    ],
  ],
};
const promptKinds = {
  space: { subject: '只恢复往来，不授权旧稿', file: '请求', detail: '彼此的距离', place: 'window' },
  air: { subject: '两段声音，只有八拍时间', file: '电台节目', detail: '节目单', place: 'radio' },
  evidence: {
    subject: '待核的原图',
    file: '比对页',
    detail: '照片上的边线',
    evaluator: 'post',
    place: 'window',
  },
  portrait: {
    subject: '一段私人回忆',
    file: '人物小传',
    detail: '那句写人的话',
    evaluator: 'forest-post',
    place: 'radio',
  },
  archive: {
    subject: '缺了一栏的索引',
    file: '查档单',
    detail: '没有出处的那栏',
    evaluator: 'post',
    place: 'gallery',
  },
  letter: {
    subject: '一封未获签收的信',
    file: '代转单',
    detail: '收信人的名字',
    evaluator: 'forest-post',
    place: 'table',
  },
  credit: {
    subject: '意见不一的合稿',
    file: '署名页',
    detail: '第二个名字',
    evaluator: 'forest-post',
    place: 'table',
  },
};
export const issue = (kind) => promptKinds[kind];
const cited = (s, e) => s.chapters.find((c) => c.sourceEventIds.includes(e.id))?.id;
const clean = (text) =>
  Array.from(text.replace(/[「」“”\n]/gu, ''))
    .slice(0, 42)
    .join('');
function threads(s, a) {
  const rows = [];
  // Keep an unfulfilled undertaking distinct from a verified photograph.
  for (const e of s.events.slice().reverse()) {
    if (
      !e.witnessIds.includes(a.id) ||
      e.projectId ||
      (e.actorId === 'self' && e.type === 'reflection')
    )
      continue;
    if (
      e.type === 'reflection' &&
      e.to === a.id &&
      /我带.{0,8}(?:新拍|窗影|照片)/.test(e.text) &&
      !s.events.some(
        (x) =>
          x.time > e.time &&
          x.actorId === e.actorId &&
          ['photograph', 'exhibit', 'give'].includes(x.type) &&
          x.witnessIds.includes(a.id),
      )
    ) {
      rows.push({
        topic: [
          'evidence',
          '说好带来的那张窗影',
          '那句“' + clean(e.text) + '”还在。两人的交接记录里，找不到那张新照片。',
          '我等的是一张能放在旧照旁边的照片。你交给我的是一句话。',
          'table',
        ],
        peer: e.actorId,
        e,
        weight: 28,
        missing: true,
      });
    }
    if (e.actorId === a.id && e.type === 'reflection' && /你.{0,6}笑.{0,2}抬头/.test(e.text)) {
      rows.push({
        topic: [
          'portrait',
          '抬头的那一瞬',
          '“' + clean(e.text) + '”被抄进了私人草稿，最后两个字底下多了一道铅笔线。',
          '我舍不得删这句。可我连你愿不愿意被写进去都不知道。',
          'radio',
        ],
        peer: e.to,
        e,
        weight: 16,
      });
    }
    if (e.actorId === a.id && e.type === 'reflection' && /两个.*说法/.test(e.text))
      rows.push({
        topic: [
          'credit',
          '照片背面的两种说法',
          '“' + clean(e.text) + '”写在页眉。纸翻过来，第一行该用谁的口吻？',
          '挤得下两个名字，挤不下两个人想说的全部。',
          'table',
        ],
        peer: e.to,
        e,
        weight: 9,
      });
    if (e.actorId === a.id && e.type === 'note' && e.id === a.privateNote?.eventId) {
      const topic = workTopics[a.id]?.[a.id === 'post' ? 1 : 0];
      if (
        topic &&
        (/信/.test(a.privateNote.text) || /对|复核|证|错位|线|记录/.test(a.privateNote.text))
      )
        rows.push({
          topic: [
            topic[0],
            topic[1],
            '翻回自己的手记，“' + clean(a.privateNote.text) + '”' + topic[2],
            topic[3],
            topic[4],
          ],
          e,
          weight: 8,
        });
    }
    if (
      ['give', 'return', 'exhibit', 'photograph', 'post_publish'].includes(e.type) &&
      e.controlledBy === 'human' &&
      e.worldId === a.worldId
    ) {
      const kind = e.type === 'return' ? 'archive' : 'evidence';
      if (s.works.some((w) => w.seed === e.id)) continue;
      rows.push({
        topic: [
          kind,
          {
            return: '返航时带回的东西',
            give: '从你手里接过的旧照',
            photograph: '你按下快门的那一刻',
            exhibit: '墙上的新照片',
            post_publish: '刚被看见的那句话',
          }[e.type],
          '记录里多了一笔。' + clean(e.text),
          '我只能替自己看到的部分作证。',
          'table',
        ],
        e,
        weight: 19,
      });
    }
  }
  return rows;
}

export function beginnings(s, a) {
  const own = s.works.filter((w) => w.owner === a.id);
  if (s.works.some((w) => !w.closed && (w.owner === a.id || w.next === a.id))) return [];
  // A person who backed away gets to reopen contact on their own terms.
  // Old permissions stay closed. There is no automatic daily forgiveness.
  const reconciliations = s.works
    .filter(
      (w) =>
        w.closed &&
        w.action === 'distance' &&
        w.lastSpeaker === a.id &&
        w.kind !== 'space' &&
        s.chapters.length - w.lastAtIndex >= 8 &&
        !own.some((item) => item.after === w.projectId),
    )
    .map((w) => {
      const peer = byId(s, w.owner);
      if (!peer || !relationship(a, peer).limits?.[w.projectId]) return null;
      const isPortrait = w.kind === 'portrait';
      return {
        kind: 'space',
        seed: 'space-' + w.projectId,
        after: w.projectId,
        owner: a.id,
        peer: peer.id,
        place: isPortrait ? 'radio' : 'window',
        weight: 5,
        title: isPortrait ? '不带本子的一首歌' : '隔一扇窗的距离',
        opening:
          '上一次，' +
          a.name +
          '说过，“' +
          clean(w.lastLine) +
          '”《' +
          w.title +
          '》已经收起。' +
          (isPortrait ? '电台空着一个位子。' : '窗边有两把椅子。'),
        originId: w.lastId,
        originChapter: w.previousId,
      };
    })
    .filter(Boolean);
  if (reconciliations.length) return reconciliations;
  const topics = workTopics[a.id] || [
    [
      'credit',
      '第一份提案',
      a.name + '写下了自己的打算。' + clean(a.goal),
      '我想亲自选一个合作者。',
      'table',
    ],
  ];
  const used = new Set(own.map((w) => w.seed));
  const available = threads(s, a)
    .map((t) => ({ ...t, seed: t.e.id }))
    .filter((t) => !used.has(t.seed));
  for (const [i, topic] of topics.entries()) {
    if (used.has('goal-' + i) || own.some((w) => w.title === topic[1])) continue;
    available.push({ topic, seed: 'goal-' + i, weight: 3 - i });
  }
  return available
    .filter(({ topic }) => !own.some((w) => w.title === topic[1]))
    .map(({ topic: [kind, title, opening, line, place], peer, e, weight, seed, missing }) => ({
      owner: a.id,
      kind,
      title,
      opening,
      line,
      place,
      peer,
      missing: !!missing,
      seed,
      weight,
      originId: e?.id || null,
      originChapter: e ? cited(s, e) : null,
    }));
}

// A new resident or a concrete new experience can reopen work. Quiet periods
// are allowed; nothing awards a daily episode simply for being in the same room.
export function adviceFor(text) {
  if (/不要公开|别公开|别发|保密|藏好|别署名|先别|拒绝|撤回|不要写|不能写|删掉/.test(text))
    return 'protect';
  if (/查证|证据|核对|核实|底本|比对|先查|求证|查档|复核/.test(text)) return 'verify';
  if (/原谅|道歉|说清楚|解释|听听|直接问|坦白|当面|重新来过/.test(text)) return 'repair';
  if (/展出|发表|公开|登出来|寄出|放手|尽管|去做|试试/.test(text)) return 'share';
  return null;
}
export function rememberAdvice(actor, event, chapter) {
  const intent = adviceFor(event.text);
  if (!intent) return;
  actor.advice = { intent, eventId: event.id, projectId: chapter?.decision?.projectId };
}
