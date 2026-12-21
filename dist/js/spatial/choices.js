import {
  beginnings,
  byId,
  ensureAmbitions,
  free,
  issue,
  personality,
  relationship,
  blocked,
} from './ambitions.js';
import { places } from './life.js';
import { nextBroadcast, airChoices, airEffect, broadcast } from './airtime.js';
import { details, differentLine } from './voices.js';
import { prose } from './stories.js';

function publicExcerpt(w) {
  if (w.title === '一封信该等多久')
    return '邮局领取条　　□ 签收　　□ 不收。两项同样有效，不必说明理由。';
  if (w.kind === 'letter') return '只公布代转的办法。收件人有权不拆信，未获同意，原信留在邮局。';
  if (w.kind === 'portrait') return '关于人物的私人段落已隐去。这里只记下留白的理由。';
  if (w.kind === 'credit') return '两个人的说法分列在纸的两面，谁也没有替另一个人落笔。';
  return '仅保留双方都能确认的部分。' + issue(w.kind).detail + '有待复核。';
}
const clamp = (n) => Math.max(0, Math.min(100, n));
const recent = (s) =>
  s.chapters
    .filter((c) => c.decision)
    .slice(-6)
    .reverse();
const signature = (w) =>
  [w.projectId || w.seed, w.lastId || w.originId || '', w.phase || 'start'].join('|');

function partner(s, a, w, t, onsite) {
  if (w.peer) return byId(s, w.peer);
  const editorial = issue(w.kind).evaluator;
  const score = (b) => {
    const rel = relationship(a, b);
    const same = a.worldId === b.worldId;
    const together = recent(s).filter(
      (c) => c.actorIds.includes(a.id) && c.actorIds.includes(b.id),
    ).length;
    return (
      (b.id === editorial ? 6 : 0) +
      (same ? 2 : 0) +
      (rel.trust - rel.tension) / 18 -
      together * 2.8 +
      (b.social.interests.some((x) => a.social.interests.includes(x)) ? 2 : 0) -
      (blocked(a, b) ? 6 : 0) +
      (a.id === 'forest-post' && b.id === 'shiyi' ? 3 : 0)
    );
  };
  return s.actors
    .filter((b) => b !== a && free(s, b, t) && (!onsite || b.worldId === onsite))
    .sort((x, y) => score(y) - score(x))[0];
}
const desk = (a, w) => (places[a.worldId][w.place] ? w.place : 'table');
const advice = (a, w) =>
  a.advice && (!a.advice.projectId || a.advice.projectId === w.projectId) ? a.advice : null;

// Different residents compete for a turn. A pending request belongs to its
// recipient, not to the resident who would like to hear "yes".
export function propose(s, time, route, { onsite = false } = {}) {
  ensureAmbitions(s);
  const candidates = [],
    history = recent(s);
  function add(a, b, w, priority) {
    if (!free(s, a, time) || !free(s, b, time)) return;

    const local = a.worldId === b.worldId;
    const tip = advice(a, w);
    const fatigue = history
      .slice(0, 3)
      .reduce((v, c, i) => v + (c.decision.actorId === a.id ? 5 - i : 0), 0);
    const owed = w.turns ? Math.min(11, (s.chapters.length - w.lastAtIndex) * 2) : 0;
    const score =
      priority +
      owed -
      fatigue +
      (tip ? 22 : 0) +
      (a.drive.urgency || 0) +
      (w.phase === 'reply' && b.drive.mood === 'guarded' ? 1 : 0);
    if (
      onsite &&
      (!local ||
        a.worldId !== onsite ||
        s.meetings.some((m) => m.pair.includes(a.id) || m.pair.includes(b.id)))
    )
      return;
    candidates.push({ a, b, w, local, score, tip });
  }
  if (!onsite) {
    const w = nextBroadcast(s, time);
    if (w) add(byId(s, w.owner), byId(s, w.peer), w, w.weight);
  }
  for (const w of s.works) {
    if (onsite && w.kind === 'air') continue;
    if (w.closed) continue;
    const a = byId(s, w.next),
      b = byId(s, w.next === w.owner ? w.peer : w.owner);
    add(a, b, w, w.phase === 'reply' ? 11 : 8);
  }
  for (const a of s.actors) {
    if (!free(s, a, time)) continue;
    for (const w of beginnings(s, a)) {
      const b = partner(s, a, w, time, onsite);
      if (b && a !== b) add(a, b, { ...w, peer: b.id }, w.weight);
    }
  }
  for (const c of candidates.sort((x, y) => y.score - x.score)) {
    const { a, b, w, local } = c;
    const cast = local ? [a, b] : [a];
    const place = desk(a, w);
    const goals = onsite ? null : route(s, cast, place);
    if (!onsite && !goals) continue;
    const options = alternatives(s, c).filter(
      (o) => o.code !== 'check' || (!onsite && referee(s, a, b, w, time)),
    );
    if (!options.length) continue;
    return { ...c, parentId: w.previousId, cast, place, goals, options, signature: signature(w) };
  }
  return null;
}
export function alternatives(s, { a, b, w, tip }) {
  const rel = relationship(a, b),
    d = a.drive || personality(a);
  const care = d.care * 10,
    hurry = d.urgency * 10,
    margin = rel.trust / 10 - rel.tension / 8;
  const privateText = ['letter', 'portrait'].includes(w.kind);
  const own = a.id === w.owner;
  const choices = [];
  function offer(code, score, intent, desc) {
    const repeated = recent(s).filter((c) => c.decision.action === code).length;
    choices.push({
      code,
      score: score + (tip?.intent === intent ? 13 : 0) - repeated * 3,
      intent,
      desc,
    });
  }
  if (w.kind === 'space') {
    if (w.phase) {
      offer('respect', margin + 5, 'repair', '接受对方的条件，只恢复日常交往');
      offer('pass', rel.tension / 5 + 2, 'protect', '不接受这次尝试，各自保留距离');
    } else {
      offer('reopen', margin + 6, 'repair', '由先前要求距离的人重新开口，保留旧稿禁令');
      offer('alone', rel.tension / 6 + 1, 'protect', '不恢复往来，清楚告知对方');
    }
  } else if (w.kind === 'air') airChoices({ a, b, w }, offer);
  else if (!w.phase) {
    if (w.missing) {
      offer('challenge', care + 3, 'verify', '追问缺的照片，暂停联名，承担伤到对方的风险');
      offer('cover', hurry + margin / 2, 'share', '自己承担核对工作，放弃追究责任');
    } else {
      if (!blocked(a, b) && !blocked(b, a))
        offer('entrust', margin + hurry / 2, 'share', '交出草稿，请对方决定是否愿意参与');
      offer(
        'consult',
        care / 2 + (privateText ? 3 : 1),
        'verify',
        '隐去姓名，只把问题寄给对方，暂不签字',
      );
      if (blocked(a, b) || blocked(b, a))
        offer('withhold', care + (w.originId ? 0 : 4), 'protect', '收回合作请求，独自处理');
    }
  } else if (w.phase === 'reply') {
    if (w.missing) {
      offer('correct', care + margin, 'repair', '承认没有交接凭据，交还解释权');
      offer('defend', hurry + rel.tension / 6, 'protect', '反对把口头设想算作交付，退出联名');
    } else {
      offer(
        'refuse',
        (privateText ? 7 : 2) + care / 2 + rel.tension / 5,
        'protect',
        '不允许使用自己的名字，也不接下这份稿',
      );
      offer('amend', care + (own ? 0 : 1), 'verify', '指出缺口，要求改写后再决定');
      if (!blocked(a, b) && !blocked(b, a) && rel.trust >= 46 && w.action === 'entrust')
        offer('back', margin + hurry / 2, 'share', '同意一起署名并承担更正责任');
    }
  } else if (w.phase === 'revision') {
    if (w.action === 'defend' || w.action === 'refuse') {
      offer('withdraw', care + rel.tension / 8, 'protect', '撤回这份稿，不再催对方同意');
      offer('rewrite', hurry + margin / 2, 'repair', '删去对方的所有内容，只留下自己的版本');
    } else {
      offer(
        'check',
        care + (w.kind === 'evidence' ? 3 : 0),
        'verify',
        '放弃首发，向另一位居民求证',
      );
      offer('rewrite', hurry + margin / 2, 'repair', '只保留自己的部分，失去共同署名');
      if (w.action === 'back' && !blocked(a, b) && !blocked(b, a))
        offer('publish', margin + hurry, 'share', '两人署名，交给公共阅览架');
      if (w.action === 'correct')
        offer('forgive', margin + 3, 'repair', '接受更正，先试着交换一份副本');
    }
  } else if (w.phase === 'review') {
    offer(
      'return',
      care + rel.tension / 6 + (privateText ? 2 : 0),
      'protect',
      '不给缺少依据的内容背书，退还复核单',
    );
    offer('annotate', hurry + margin, 'verify', '给出有限意见，只为注明的部分负责');
  } else if (w.phase === 'edit') {
    offer(
      'shelve',
      care + (w.action === 'return' ? 4 : 0),
      'protect',
      '把原稿封存，保留未能证实的部分',
    );
    offer(
      'caption',
      hurry + (w.action === 'annotate' ? 3 : 0),
      'share',
      '放弃争议部分，公开一条署名勘误',
    );
  } else if (w.phase === 'repair') {
    offer('retry', margin + 5, 'repair', '只同意再交换一次副本，暂不恢复联名');
    offer('distance', care + rel.tension / 6, 'protect', '承认对方的让步，仍保持距离');
  }
  return choices.sort((x, y) => y.score - x.score);
}

export function choiceRequest(p) {
  if (!p) return null;
  const { a, b, w, local, options, tip } = p;
  const r = relationship(a, b);
  return {
    task: 'choose',
    choices: options.map((o) => o.code),
    context: [
      '你是' + a.name + '，你想' + a.drive.want + '。你担心' + a.drive.fear + '。',
      local ? '对面是' + b.name : '正在写信给' + b.name + '，不在同一座岛。',
      '你对这个人' +
        (r.boundary ? '仍有戒心，' + r.boundary : r.trust >= 58 ? '很熟悉' : '还在试探') +
        '。',
      w.phase ? '来信或眼前的上一件事：' + w.lastPublic : w.opening,
      '你正在处理《' +
        w.title +
        '》。只写眼前自己愿意付出的代价或不肯做的事，不要约下次，不要补写回忆。',
      '当前问题：' +
        issue(w.kind).subject +
        '。' +
        (tip
          ? '来访者建议过' +
            { verify: '先核对', repair: '听听解释', share: '争取公开', protect: '保留边界' }[
              tip.intent
            ] +
            '，你有权不同意。'
          : ''),
      '你目前最倾向于' +
        options[0].code +
        '。按自己的意愿决定。下面每一项的括号里是可以用自己的话说的意思，保留实物细节。' +
        options
          .map((o) => {
            const effect = w.kind === 'air' ? airEffect(p, o.code) : consequence(p, o.code);
            return o.code + '=' + o.desc + '（' + effect.line + '）';
          })
          .join('。'),
    ].join('\n'),
  };
}

// Effects are data, not model assertions. Five numbers describe how one
// decision is experienced differently by the two people involved.
function consequence({ a, b, w }, code) {
  const A = a.name,
    B = b.name,
    topic = issue(w.kind),
    sheet = topic.file,
    detail = topic.detail;
  const book = '《' + w.title + '》';

  // tag, title, choice, cost, observable consequence, line, phase, directed changes
  const listening = w.place === 'radio',
    here = a.worldId === b.worldId;
  const effects = {
    reopen: [
      '松口',
      listening ? '有一个条件' : '椅子之间',
      here
        ? listening
          ? A + '把音量拧高一点，朝空位偏了偏头。'
          : A + '把两把椅子拉开，留出一个人走过去的距离。'
        : A + '把一张空白信纸对折，写了一行字。',
      '冒着再次被拒绝的风险',
      '只有双方都同意才恢复往来，旧稿仍不公开。',
      here
        ? listening
          ? '本子留在口袋里，陪我听完这一首行吗？'
          : '你可以坐这边。今天咱们不谈那张纸，好吗？'
        : '可以给我写信了。那一页，咱们就别再提了。',
      'spaceReply',
      [3, -6, 1],
      [4, -8, 2],
    ],
    alone: [
      '独处',
      '留给自己的时间',
      here
        ? A + '把椅子转向窗外，背靠椅背坐了下来。'
        : A + '从邮袋里取回了写给' + B + '的那封信，另寄了一张便条。',
      '放弃这次和缓的机会',
      '两人照旧分开生活。',
      '我想过了。我还想一个人待一阵子。',
      null,
      [0, -2, 0],
      [-1, 1, -1],
    ],
    respect: [
      '和解',
      listening ? '空着的双手' : '另一把椅子',
      here
        ? listening
          ? A + '把本子放到另一头的桌上，回来时两手空空。'
          : A + '在另一把椅子上坐下，没有往前挪。'
        : A + '把夹在回信里的旧稿抽走，另起一页。',
      '放弃追问那件事的机会',
      '恢复日常往来。以前被拒绝的稿子仍不能发表。',
      here
        ? listening
          ? '我要是又哼跑了调，你可以笑。'
          : '就这么坐一小会儿吧。'
        : '我也有好多别的事想说。先从今天说起吧。',
      null,
      [12, -25, 6],
      [15, -28, 5],
    ],
    pass: [
      '婉拒',
      '这回轮到我',
      A + '写下一个“不”字，想了想，在后面添了一句。',
      '放弃一次靠近的机会',
      '不恢复往来，保留原来的界限。',
      '你想好了，可我还没想好。',
      null,
      [1, -3, -1],
      [-3, 3, -3],
    ],

    challenge: [
      '分歧',
      '空着的交接栏',
      A + '把交接簿摊在' + B + '面前，划去了联名栏里自己的名字。',
      '错过这次共同署名',
      '联名暂停，只接受有出处的副本。',
      w.line,
      'reply',
      [-16, 22, -7],
      [-4, 12, -4],
    ],
    cover: [
      '承担',
      '少一张也得做完',
      A + '把缺的那一栏圈起来，签上了自己的名字。',
      '独自承担复核工作',
      '另一人可以解释，但不能代签。',
      '先算在我头上。那张照片的事，你自己说。',
      'reply',
      [1, 6, 1],
      [4, -3, 3],
    ],
    entrust: [
      '托付',
      detail + '，交给你',
      A + '把' + sheet + '递了出去。' + book + '能不能再往下写，现在要看' + B + '的意思。',
      '失去单方面定稿的权利',
      '对方可以退回，也可以提出条件。',
      w.line,
      'reply',
      [4, -4, 2],
      [2, 1, 2],
    ],
    consult: [
      '求证',
      '先把' + detail + '遮住',
      A + '遮住' + detail + '，只留下一个问题，交给' + B + '。',
      '暂时放弃署名',
      '对方只收到隐去细节的问询。',
      w.line,
      'reply',
      [0, 2, 0],
      [1, 0, 1],
    ],
    withhold: [
      '撤回',
      '只剩一张空白回条',
      A + '把' + sheet + '收回，只通知' + B + '不用等了。',
      '失去另一个人作证的机会',
      '原稿留在作者手里。',
      '我还没准备好再把它交出去。',
      null,
      [-2, 6, -2],
      [-4, 5, -3],
    ],
    correct: [
      '坦白',
      '那天，手里是空的',
      A + '翻到去电台那一页，在自己的话后面补上了“未交接”。',
      '承认交付没有凭据',
      '另一人可以重查，也可以接受更正。',
      '去电台那天，我说了要带。可我找不到交给你的凭据。',
      'revision',
      [4, -7, 3],
      [8, -12, 2],
    ],
    defend: [
      '争执',
      '到场就算交了吗',
      A + '在' + sheet + '的签名处画了一道横线。',
      '不再参与这一次联名',
      '联名被拒，不能用对方的名字。',
      '你等的是照片。我以为那天，能陪你去就够了。',
      'revision',
      [-9, 14, -6],
      [-11, 18, -7],
    ],
    refuse: [
      '拒绝',
      B + '没等到落款',
      A + '把' + sheet + '推了回去。落款处还是空的。',
      '放弃成为共同作者',
      '不得使用对方的内容或姓名。',
      '那一段我不想给人看。连我的名字也请你拿掉。',
      'revision',
      [-7, 13, -4],
      [-4, 10, -3],
    ],
    amend: [
      '分歧',
      '铅笔停在' + detail + '上',
      A + '用铅笔圈出' + detail + '，把' + sheet + '退回给' + B + '。',
      '这一次不能定稿',
      '原稿需要修改或另找人复核。',
      '我只肯认亲眼见到的那部分。这一栏先空着。',
      'revision',
      [-2, 6, 0],
      [-3, 5, -1],
    ],
    back: [
      '担保',
      A + '把自己的名字也写上了',
      A + '把自己的名字签在' + B + '下方。',
      '承担日后共同更正的责任',
      '作者得到一次联名许可。',
      '真要改的时候，也得算上我。',
      'revision',
      [8, -9, 4],
      [10, -7, 5],
    ],
    check: [
      '转交',
      '多一双眼睛',
      A + '从' + sheet + '上誊出一份没有姓名的疑问，另寄了一处。',
      '让出本次发表机会',
      '第三人收到匿名复核单，原件未离手。',
      '只看那处有疑问的地方。请别猜是谁写的。',
      'review',
      [1, 0, 0],
      [1, 0, 0],
    ],
    withdraw: [
      '撤回',
      '两个人的名字都擦掉了',
      A + '把' + book + '装进封套，撕下了两个人的签名条。',
      '放弃整篇发表',
      '稿件封存，另一人可以选择是否再合作。',
      '你说不行，就到这里。',
      'repair',
      [2, -6, -1],
      [6, -9, 1],
    ],
    rewrite: [
      '让步',
      '把“我们”改成“我”',
      A + '另起一页，在第一行写下“我”。' + B + '的段落与署名都没留下。',
      '失去共同创作的版本',
      '只留独立草稿，不向外展示。',
      '这一页只算我自己的。你不欠我一个名字。',
      'repair',
      [2, -7, 1],
      [6, -12, 3],
    ],
    forgive: [
      '和解',
      '先借一份副本',
      A + '把' + sheet + '翻到背面，重新写了一条借阅规则。',
      '不再要求对方当场证明',
      '只恢复副本交换，原件仍由作者保管。',
      '原件我留着。你肯把那天的事说清楚，我就还愿意和你试一次。',
      'repair',
      [5, -10, 4],
      [3, -7, 3],
    ],
    publish: [
      '联名',
      '两行字，一起上架',
      A + '把' + book + '的联名版放上阅览架。两个人都得为它负责。',
      '占用阅览架唯一的展位',
      '联名版可以在会客厅翻阅。',
      '这回，我们一起签，一起改。',
      null,
      [7, -8, 5],
      [6, -9, 4],
    ],
    return: [
      '退回',
      '红笔写的“存疑”',
      A + '把“存疑”写进复核栏。' + detail + '，一笔也没补。',
      '拒绝为这份记录作证',
      '作者只能封存或公开更正。',
      '我不能让我的名字，替一处空白作证。',
      'edit',
      [-2, 5, -1],
      [-3, 6, -1],
    ],
    annotate: [
      '批注',
      '只肯签半页',
      A + '只在可核实的部分画了短短的一根线，标上“限此处”。',
      '只为画线的部分负责',
      '作者可以附上范围说明，不能声称全部核实。',
      '我能认的只有这一段。那边的空白要原样留着。',
      'edit',
      [3, -3, 1],
      [5, -4, 2],
    ],
    shelve: [
      '搁置',
      detail + '，仍然留白',
      A + '在' + book + '的封套上系了两道绳结，撤下展签。',
      '失去这一次展出机会',
      '保留原件，标为不可公开。',
      '我宁愿它一直空着。至少以后还有人能把它填对。',
      null,
      [1, 0, -1],
      [0, 0, 0],
    ],
    caption: [
      '更正',
      '展签上只剩一行',
      A + '把' + book + '换成一条只署自己名字的勘误。',
      '放弃原本的整篇稿件',
      '只公开勘误，争议部分不展出。',
      '证实不了的，我都从展签上拿下来了。',
      null,
      [2, -3, 1],
      [2, -2, 1],
    ],
    retry: [
      '试探',
      '一份副本的距离',
      A + '在回条上勾了“仅限副本”，留下自己的收信地址。',
      '继续承担复核的风险',
      '今后可以交换副本，不能代替彼此署名。',
      '可以再写信给我。下次别把我那一份也填了。',
      null,
      [7, -12, 3],
      [5, -9, 2],
    ],
    distance: [
      '疏远',
      '这页到此为止',
      A + '留下回条，合作期限那一格写的是“到此为止”。',
      '放弃下一份合作',
      '近期不再主动相邀，也不交换原稿。',
      '我看见你的改动了。不过接下来的事，我想自己做。',
      null,
      [-6, 12, -5],
      [-3, 7, -2],
    ],
  };
  const detailEffects = details(w, A, B);
  const [tag, title, beat, cost, result, line, phase, self, other] = effects[code];
  const override = detailEffects[code];
  if (override)
    return {
      tag,
      title: override[0],
      beat: override[1],
      line: override[2],
      cost,
      result,
      phase,
      self,
      other,
    };
  return { tag, title, beat, cost, result, line, phase, self, other };
}

function updateBond(a, b, event, shift, boundary, local) {
  const old = relationship(a, b),
    [trust, tension, closeness] = shift;
  const rel = {
    ...old,
    trust: clamp(old.trust + trust),
    tension: clamp(old.tension + tension),
    closeness: clamp(old.closeness + closeness),
    sourceId: event.id,
  };
  if (local) {
    rel.visits = (rel.visits || 0) + 1;
    rel.lastAt = event.time;
    rel.worldId = event.worldId;
    rel.place = event.place;
  }
  if (boundary !== undefined) rel.boundary = boundary;
  a.bonds[b.id] = rel;
  a.attitude[b.id] = { text: rel.boundary || event.text, sourceId: event.id };
  return {
    trust: rel.trust - old.trust,
    tension: rel.tension - old.tension,
    closeness: rel.closeness - old.closeness,
  };
}
// Generated dialogue is optional. Never ask the model to redact a private
// original for a third party or to execute an action merely suggested in prose.
function usable(s, { a, b, w }, output, code) {
  if (typeof output?.text !== 'string' || code === 'check') return false;
  const line = output.text.trim();
  if (
    line.length < 5 ||
    line.length > 58 ||
    !/[一-龥]/.test(line) ||
    /[<>“”「」{}]|来访者|下次|再约|一起去|系统|解释权|定稿权|对方|复核单|选择了|\d{3,}/.test(
      line,
    ) ||
    a.memories.some((e) => e.text === line) ||
    s.actors.some((x) => x !== a && x !== b && line.includes(x.name))
  )
    return false;
  if (
    !['publish', 'caption', 'back'].includes(code) &&
    /同意(联名|署名)|可以公开|已经(寄|送|发|签|给|交)|一起签|同意发/.test(line)
  )
    return false;
  if (['forgive', 'retry'].includes(code) && /原件|原稿/.test(line) && !/留|不|别/.test(line))
    return false;
  if (w.kind === 'space') return false;
  if (w.missing && code === 'defend' && /我等的是照片|你陪我/.test(line)) return false;
  if (w.kind === 'air' && !/钟|铃|拍|音|声|曲|词|听|响|唱|报幕/.test(line)) return false;
  if (
    w.title === '一封信该等多久' &&
    (!/收|拆|取|信封|送|邮局|格子/.test(line) || /写给你|写给我|信里写的|读我|等你/.test(line))
  )
    return false;
  if (w.title === '抬头的那一瞬' && /闭着眼|哭了|小时候/.test(line)) return false;
  const required = {
    challenge: /照|窗影|交给|凭据/,
    correct: /没|忘了|找不到/,
    defend: /陪|一起|到场|去了|到过/,
    refuse: /不能|别|拒绝|不想|不愿|不行|不要|不接|不许|不肯|不让|删|去掉/,
    back: /一起|同意|我也签|算我|两个格|一块|我签|一样大/,
    amend: /改|留空|核|查|哪|删|划|填|先|别|再看/,
    withdraw: /撤|收回|封|不发|不写|到这里|还给|不留/,
    retry: /再试|副本|抄件|复印/,
    distance: /不想|不再|不愿|先别|自己|到此/,
    shelve: /封|收|不发|留|空|不展/,
    forgive: /接受|愿意|副本|原谅|信你/,
    duet: /一半|四|五|接着|一起/,
    yield: /让|给你|归你/,
    claim: /用完|全|八|都要|留给我/,
  };
  return !required[code] || required[code].test(line);
}
function referee(s, a, b, w, t) {
  const evaluator = issue(w.kind).evaluator;
  return s.actors
    .filter((x) => x !== a && x !== b && free(s, x, t) && x.worldId !== a.worldId)
    .sort(
      (x, y) =>
        Number(y.id === evaluator) - Number(x.id === evaluator) ||
        relationship(a, y).trust - relationship(a, x).trust,
    )[0];
}
export function resolveChoice(s, time, p, output, flags, helpers) {
  const { id, witnessedEvent, setPosition } = helpers;
  const { a, w, options, place, goals, tip } = p;
  const ref = referee(s, a, p.b, w, time);
  const valid = options.filter((o) => o.code !== 'check' || (ref && !flags.onsite));
  // A suggestion can tip a close call. It cannot erase a strong preference
  // or restore a permission that the other resident withdrew.
  const preferred = valid[0];
  const choice =
    valid.find((o) => o.code === output?.choice && preferred.score - o.score <= 8) || preferred;
  const code = choice.code;
  const b = code === 'check' ? ref : p.b;
  const local = b.worldId === a.worldId;
  const effect = w.kind === 'air' ? airEffect({ ...p, b }, code) : consequence({ ...p, b }, code);
  const project = w.projectId ? w : { ...w, projectId: id('work'), turns: 0 };
  if (!w.projectId) s.works.push(project);
  const projectId = project.projectId;
  const cast = local ? [a, b] : [a];
  if (goals) cast.forEach((who, i) => setPosition(s, who, goals[i]));
  const episodeId = id('decision'),
    participants = [a.id, b.id],
    events = [];
  const sourceId = w.lastId || w.originId || null;
  const add = (type, who, text, witnessIds = participants, extra = {}) => {
    const e = witnessedEvent(s, time, type, who, text, {
      ...flags,
      episodeId,
      projectId,
      place,
      witnessIds,
      to: who === a ? b.id : a.id,
      channel: local ? 'scene' : 'letter',
      sourceId: events.at(-1)?.id || sourceId,
      ...extra,
    });
    events.push(e);
    return e;
  };
  if (!w.phase) {
    add('draft', a, w.opening, [a.id], { to: null });
  } else if (w.lastLine) {
    const lastAuthor = byId(s, w.lastSpeaker);
    const cue =
      lastAuthor !== b
        ? null
        : w.phase === 'reply' && w.missing
          ? '交接簿上还空着一格。'
          : w.phase === 'review'
            ? a.name + '拆开一张没有署名的复核单。'
            : w.phase === 'edit'
              ? b.name + '的批注和原稿并排放在一起。'
              : w.phase === 'reply'
                ? null
                : w.lastLine.length <= 42
                  ? '“' + w.lastLine + '”'
                  : null;
    if (cue) add('mail', a, cue, [a.id], { to: null });
  }
  const beat = local
    ? effect.beat
    : effect.beat.replace('递了出去', '寄了出去').replace('推了回去', '原样寄回');
  const toName = b.name;
  const action = add(code, a, beat);
  const model = choice.code === output?.choice && usable(s, p, output, code);
  let line = model ? output.text.trim() : differentLine(s, p, code, effect.line);
  if (!/[。？！…]$/.test(line)) line += '。';
  const said = add(local ? 'say' : 'letter', a, line, participants, {
    toName,
    voice: model ? 'model' : 'policy',
    ...(tip ? { adviceId: tip.eventId } : {}),
  });

  const boundary = ['challenge', 'defend', 'refuse', 'distance'].includes(code)
    ? effect.result
    : ['retry', 'forgive', 'back', 'publish'].includes(code)
      ? ''
      : undefined;
  const apply = (x, y, shift) => {
    const before = relationship(x, y);
    // A refusal belongs to the specific work. A later 'yes' on a
    // different work must not cancel it (or leave it impossible to repair).
    const limits = { ...(before.limits || {}) };
    if (before.boundary && !before.limits)
      limits[before.boundaryProject || projectId] = before.boundary;
    if (code === 'respect') {
      // Release the social hold, never the closed project's publication ban.
      delete limits[w.after];
      for (const old of s.works)
        if (
          old.action === 'withhold' &&
          [a.id, b.id].includes(old.peer) &&
          [a.id, b.id].includes(old.owner)
        )
          delete limits[old.projectId];
    }
    if (boundary) limits[projectId] = boundary;
    if (boundary === '') delete limits[projectId];
    const change = updateBond(x, y, action, shift, Object.values(limits).at(-1) || '', local);
    x.bonds[y.id].limits = limits;
    return change;
  };
  const delta = apply(a, b, effect.self);
  const otherDelta = apply(b, a, effect.other);
  const heard = b.bonds[a.id];
  heard.lastWords = line;
  heard.lastWordsId = said.id;
  if (code === 'check') {
    project.originalPeer = w.peer;
    project.peer = b.id;
  }
  if (w.kind === 'air' && !effect.phase) broadcast(s, w, code, action.id);
  if (code === 'publish' || code === 'caption') {
    const previous = s.readingDesk;
    if (previous) {
      s.deskHistory = [previous, ...(s.deskHistory || [])].slice(0, 12);
      add('replace', a, '上一份展签《' + previous.title + '》收进了阅览架下的存档匣。', [a.id], {
        to: null,
      });
    }
    s.readingDesk = {
      projectId,
      title: w.title,
      authors: code === 'publish' ? [a.id, b.id] : [a.id],
      kind: code,
      text:
        code === 'publish'
          ? publicExcerpt(w)
          : '关于' + issue(w.kind).detail + '的判断尚未核实，已从公开稿中撤下。',
      sourceId: action.id,
    };
  }
  const closed = !effect.phase;
  Object.assign(project, {
    action: code,
    phase: effect.phase,
    next: closed ? null : b.id,
    closed,
    turns: project.turns + 1,
    lastId: said.id,
    lastAtIndex: s.chapters.length + 1,
    lastLine: line,
    lastSpeaker: a.id,
    lastPublic: beat + ' “' + line + '”',
    previousId: 'life-' + episodeId,
    status: effect.result,
  });
  const active = effect.self[1] > 0 ? 'guarded' : effect.self[0] > 0 ? 'relieved' : 'intent';
  a.drive = { ...a.drive, focus: effect.result, mood: active };
  b.drive = {
    ...b.drive,
    focus: closed ? effect.result : '回应' + a.name + '的' + issue(w.kind).file,
    mood: effect.other[1] > 0 ? 'guarded' : 'intent',
  };
  if (tip) delete a.advice;
  if (closed)
    for (const resident of s.actors)
      if (resident.advice?.projectId === projectId) delete resident.advice;
  for (const x of [a, b]) x.lastAwayAt = time;
  let title = effect.title;
  if (s.chapters.some((c) => c.title === title)) title = w.title + ' · ' + title;
  const motive =
    w.kind === 'space'
      ? {
          reopen: '还想和对方相处，想先说好哪些事不能重来',
          alone: '暂时想把时间留给自己',
          respect: '还在乎这个人，愿意守住对方的界限',
          pass: '也需要时间决定要不要靠近',
        }[code]
      : w.kind === 'air'
        ? code === 'claim'
          ? '不想让自己的声音又被盖过去'
          : code === 'protest'
            ? '不愿替挤掉自己的人报幕'
            : code === 'yield'
              ? '想听听对方会不会给自己留位置'
              : code === 'keep'
                ? '想把自己的八拍从头放到尾'
                : code === 'duet'
                  ? '想让两段声音都被听见'
                  : '还想知道对方究竟想放什么'
        : {
            challenge: '想弄清楚，一句承诺怎么就成了已经交付的照片',
            defend: '以为两个人一起去的那趟路更要紧',
            correct: '不愿让对方为自己的含糊负责',
            cover: '不想让一张照片断了两个人的交情',
            back: '愿意跟对方分担写错的责任',
            amend: '想先把自己拿不准的地方挑出来',
            refuse: '不想把自己的名字交给另一个人决定',
            withdraw: '不愿为了留下这份稿，连对方的拒绝也抹掉',
            retry: '还愿意试一次，又想把原件留在自己手里',
            distance: '有些话说清了，信任却还没回来',
            publish: '想让人看见两个人共同认下的那一版',
          }[code];
  const reason =
    (tip && tip.intent === choice.intent ? '听取了来访者的意见，' : '') +
    (motive ||
      (['protect', 'verify'].includes(choice.intent) ? '怕' + a.drive.fear : '想' + a.drive.want));
  const alternative = valid.find((o) => o !== choice)?.desc || '暂不回复';
  const decision = {
    source: choice.code === output?.choice ? 'model' : 'policy',
    projectId,
    projectTitle: w.title,
    actorId: a.id,
    otherId: b.id,
    action: code,
    reason,
    alternative,
    cost: effect.cost,
    consequence: effect.result,
    delta,
    otherDelta,
    ...(w.kind === 'air' && closed ? { broadcast: structuredClone(s.frequency) } : {}),
    ...(tip ? { adviceId: tip.eventId, heeded: tip.intent === choice.intent } : {}),
  };
  const chapter = {
    id: 'life-' + episodeId,
    key: episodeId,
    kind: 'life',
    worldId: a.worldId,
    participants,
    actorIds: participants,
    previousId: p.parentId || w.originChapter || null,
    decision,
    episodeTag: effect.tag,
    title,
    updatedAt: time,
    readAt: null,
    ongoing: false,
    sourceEventIds: events.map((e) => e.id),
    summary: prose(events).join('\n\n'),
    edition: null,
    ...flags,
  };
  s.chapters.push(chapter);
  return { chapterId: chapter.id, eventId: said.id };
}
