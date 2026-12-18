import { storyText, exportStory, excerpt } from './stories.js';
import { meetingFor, places } from './life.js';

import {
  episodeIndex,
  readingOrder,
  isUnread,
  episodeDays,
  provenance,
  readingDuration,
} from './episodes.js';

const WORLD_NAMES = {
  origin: '群岛会客厅',
  tide: '潮汐档案馆',
  forest: '雾林邮局',
};

const EVENT_LABELS = {
  recollection: '前情',
  recollection: '上次的话',
  note: '写下手记',
  promise: '留下约定',
  kept: '履约',
  defer: '改期',
  solitude: '独处',
  speech: '开口',
  reply: '回答',
  give: '交接',
  mount: '挂上旧照',
  pickup: '拿起物品',
  return: '返航',
  arrival: '抵达',
  proposal: '提议',
  agreement: '应约',
  alternative: '另一个想法',
  decline: '婉拒',
  together: '一起抵达',
  reflection: '抵达之后',
  parted: '分别',
  recognition: '重逢',
  post_publish: '留下动态',
  post_seen: '看见动态',
  social_arrival: '来到身边',
  affection_invitation: '提出邀请',
  affection_reply: '回应邀请',
  publish: '留下动态',
  publishPost: '留下动态',
  publication: '留下动态',
  social_seen: '看见动态',
  social_reaction: '作出回应',
  social_comment: '接续话题',
  social_approach: '走近',
  social_arrive: '相遇',
  social_invite: '发出邀请',
  affection: '相处',
  photograph: '拍下照片',
  exhibit: '展出照片',
};

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const child of children.flat(Infinity)) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

function button(label, action, className = '') {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function timeLabel(value) {
  const stamp = new Date(value ?? Date.now());
  if (Number.isNaN(stamp.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(stamp);
}

function photoImage(dataUrl, className, alt) {
  if (
    typeof dataUrl !== 'string' ||
    !/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)
  )
    return null;
  const image = element('img', className);
  image.src = dataUrl;
  image.alt = alt;
  image.loading = 'lazy';
  return image;
}

function avatar(name, color, small = false, actorId = '') {
  const node = element(
    'span',
    'wl-avatar' + (small ? ' wl-avatar-small' : ''),
    Array.from(name || '你')[0],
  );
  if (/^#[a-f\d]{6}$/i.test(color || '')) node.style.setProperty('--resident-color', color);
  if (actorId) {
    const known = {
      self: 'shore-wanderer',
      'self-view': 'shore-wanderer',
      shiyi: 'shore-wanderer',
      wenxi: 'garden-muse',
      'forest-post': 'garden-muse',
      post: 'letter-keeper',
    };
    const variants = ['garden-muse', 'shore-wanderer', 'letter-keeper'];
    const hash = Array.from(actorId).reduce((sum, character) => sum + character.codePointAt(0), 0);
    const portrait = element('img', 'wl-avatar-portrait');
    portrait.src =
      'assets/models/' + (known[actorId] || variants[hash % variants.length]) + '.webp';
    portrait.alt = '';
    node.replaceChildren(portrait);
  }
  node.setAttribute('aria-hidden', 'true');
  return node;
}

export function mountWorldline(host, options) {
  const { store, close, enterWorld, notify = () => {} } = options;
  let state = options.getState ? options.getState() : store.snapshot();
  let tab = ['stories', 'feed', 'residents'].includes(options.initialTab)
    ? options.initialTab
    : 'stories';
  let selectedChapter = null;
  const { director, awaySince, awayUntil = Date.now(), background } = options;
  const windowBounds = { awaySince, awayUntil };
  let index = episodeIndex(state, windowBounds);
  const defaultFilter = () =>
    index.away.some(({ chapter }) => isUnread(chapter)) ? 'away' : 'all';
  let filter = defaultFilter(),
    partner = null,
    activeReading = '',
    editing = null,
    readingEdition = false,
    playing = false,
    timer = null;
  const pageSize = 18;
  let visibleCount = pageSize;
  let order = readingOrder(index, filter);
  const episode = (id) => index.byChapter.get(id);
  function openStory(id) {
    if (!episode(id)) return;
    if (selectedChapter !== id) editing?.abort();
    if (!order.entries.some((item) => item.chapter.id === id)) {
      filter = 'all';
      partner = null;
      stopPlayback();
    }
    selectedChapter = id;
    activeReading = '';
    readingEdition = false;
    const result = store.act('readChapter', { chapterId: id });
    if (!result.ok) notify(result.error);
    refresh();
    body.scrollTop = 0;
    body.querySelector('.wl-chapter-title')?.focus({ preventScroll: true });
    startPlayback();
  }
  function showList(scope, other = null) {
    stopPlayback();
    tab = 'stories';
    if (scope !== filter || other !== partner) visibleCount = pageSize;
    filter = scope;
    partner = other;
    selectedChapter = null;
    editing?.abort();
    updateHeader();
    renderStories();
    body.scrollTop = 0;
  }
  function coverFor(c) {
    const post = state.feed.find((p) => p.id === c.postId);
    const photo = photoImage(
      post?.photoDataUrl || state.photos.find((p) => p.id === c.photoId)?.dataUrl,
      'wl-story-image',
      '现场留影',
    );
    if (photo) return photo;
    const image = element('img', 'wl-story-image');
    const end = episode(c.id)?.events.findLast((e) => e.place) || {};
    image.loading = 'lazy';
    const key =
      c.worldId !== 'origin'
        ? c.worldId
        : end?.place === 'radio'
          ? 'radio'
          : c.kind === 'journey'
            ? 'tide'
            : end?.place === 'window'
              ? 'archipelago'
              : end?.place === 'table'
                ? 'tide'
                : c.kind === 'talk'
                  ? 'hero'
                  : 'arrival-garden';
    image.src = 'assets/' + key + '.webp';
    image.alt = '';
    return image;
  }
  let disposed = false;
  let photoId = options.composePhotoId || null;
  let scope = 'world';
  let photoSignature = '';
  let composer;
  let composerText;
  let composerError;
  let photoChoices;
  let submitButton;
  let postedText = '';
  const root = element('section', 'worldline');
  const header = element('header', 'wl-header');
  const heading = element(
    'div',
    'wl-title-wrap',
    element('span', 'wl-flower'),
    element(
      'div',
      '',
      element('h2', 'wl-title', '世界线'),
      element('p', 'wl-subtitle', '相遇之后，事情还在继续。'),
    ),
  );
  heading.querySelector('h2').id = 'panel-heading';
  const joinNow = button(
    '参与此刻 ↗',
    () => {
      const cast = episode(selectedChapter)?.chapter.actorIds || [];
      const available = cast.filter(
        (id) => id !== 'self' && id !== state.actorId && person(id).worldId,
      );
      const id = available.find((id) => person(id).worldId === state.worldId) || available[0];
      visitScene(id ? { mode: 'find', id, chapterId: selectedChapter } : {});
    },
    'wl-join-now wl-button wl-button-primary',
  );
  header.append(heading, joinNow, button('×', leave, 'wl-close'));
  header.lastElementChild.setAttribute('aria-label', '关闭世界线');

  const cover = element('div', 'wl-cover');
  const coverCopy = element(
    'div',
    'wl-cover-copy',
    element('span', 'wl-current-label', '当前所在'),
    element('h3', 'wl-current-world'),
    element('p', 'wl-current-person'),
  );
  const returnButton = button('进入现场', visitScene, 'wl-button wl-button-primary');
  const resume = button(
    '',
    () => {
      if (order.pick) openStory(order.pick.chapter.id);
    },
    'wl-button wl-button-primary wl-resume',
  );
  cover.append(coverCopy, resume, returnButton);
  const nav = element('nav', 'wl-nav');
  nav.setAttribute('aria-label', '世界线内容');
  const tabs = element('div', 'wl-tabs');
  const tabButtons = new Map();
  for (const [key, label] of [
    ['stories', '故事'],
    ['feed', '动态'],
    ['residents', '居民'],
  ]) {
    const item = button(label, () => changeTab(key), 'wl-tab');
    item.dataset.worldlineTab = key;
    tabButtons.set(key, item);
    tabs.append(item);
  }
  const hosting = element('label', 'wl-hosting');
  const hostingSwitch = element('input', '');
  hostingSwitch.type = 'checkbox';
  hostingSwitch.setAttribute('aria-label', '开启居民自主行动');
  const hostingLabel = element('span', '', '居民自主行动');
  hosting.append(hostingSwitch, element('span', 'wl-switch'), hostingLabel);
  hostingSwitch.addEventListener('change', () => {
    const result = store.act('setSocialEnabled', { enabled: hostingSwitch.checked });
    if (!result.ok) notify(result.error || '暂时无法调整托管状态。');
    refresh();
  });
  nav.append(tabs, hosting);
  const body = element('div', 'wl-body');
  const footer = element('footer', 'wl-footer');
  const modeNote = element(
    'details',
    'wl-mode-note',
    element('summary', '', '关于世界与记忆'),
    element(
      'p',
      '',
      (background
        ? '页面关闭后，本机服务会继续推进生活。电脑休眠或服务停止时，恢复后按离场时间推演。'
        : '页面关闭后，居民会在下次回来时按离场时间推演。') +
        '推演的故事会标明来源。随时可以暂停居民行动。阅读不会改写他们的记忆。',
    ),
  );
  footer.append(modeNote);
  const dock = element('nav', 'wl-reader-controls');
  dock.setAttribute('aria-label', '分集阅读');
  root.append(header, cover, nav, body, dock, footer);
  root.addEventListener('wheel', pausePlayback, { passive: true });
  body.addEventListener('pointerdown', pausePlayback);
  host.addEventListener('keydown', handleKeys);
  document.addEventListener('visibilitychange', pausePlayback);
  host.replaceChildren(root);
  host.classList.add('worldline-dialog');
  const unsubscribe = store.subscribe ? store.subscribe(update) : () => {};
  host.addEventListener('close', onHostClose);
  update(state);
  if (photoId && tab === 'feed') requestAnimationFrame(() => composerText?.focus());

  function currentName() {
    if (state.actorId === 'self') return state.self?.name || '你';
    return state.actors.find((actor) => actor.id === state.actorId)?.name || '旅人';
  }

  function person(id) {
    if (id === 'self') return { id, name: state.self?.name || '你', color: '#ac8c94' };
    return (
      state.actors.find((actor) => actor.id === id) || { id, name: '一位居民', color: '#a4afa3' }
    );
  }

  function worldName(id) {
    return WORLD_NAMES[id] || '群岛';
  }

  function refresh() {
    update(store.snapshot());
  }

  function leave() {
    if (disposed) return;
    close?.();
    if (host.open) host.close();
    dispose();
  }

  function visitScene(request) {
    leave();
    enterWorld?.(request?.mode ? request : {});
  }

  function changeTab(next) {
    tab = next;
    visibleCount = pageSize;
    stopPlayback();
    partner = null;
    filter = next === 'stories' ? defaultFilter() : 'all';
    activeReading = '';
    body.scrollTop = 0;
    selectedChapter = null;
    updateHeader();
    renderBody();
  }

  function updateHeader() {
    modeNote.querySelector('summary').textContent =
      (director?.model ? '本机语言模型' : '本地行为策略') + ' · 关于世界与记忆';
    root.classList.toggle('reading', !!selectedChapter && tab === 'stories');
    root.querySelector('.wl-current-label').textContent = '当前所在';
    root.querySelector('.wl-current-world').textContent = worldName(state.worldId);
    root.classList.remove('wl-away');
    hostingLabel.textContent = !state.socialSettings?.enabled
      ? '已暂停'
      : background
        ? '后台生活已开启'
        : '自主行动已开启';
    root.querySelector('.wl-current-person').textContent =
      state.actorId === 'self' ? '以本人身份参与' : '正在以「' + currentName() + '」的身份参与';
    hostingSwitch.checked = state.socialSettings?.enabled !== false;
    const unread = state.chapters.filter(isUnread).length;
    tabButtons.forEach((node, key) => {
      node.classList.toggle('active', tab === key);
      node.setAttribute('aria-current', tab === key ? 'page' : 'false');
      node.textContent =
        key === 'stories' && unread
          ? '故事 · ' + unread
          : key === 'stories'
            ? '故事'
            : key === 'feed'
              ? '动态'
              : '居民';
    });
  }

  function update(next) {
    if (disposed) return;
    const lastActor = state.actorId;
    state = next || store.snapshot();
    index = episodeIndex(state, windowBounds);
    if (lastActor !== state.actorId) {
      stopPlayback();
      body.replaceChildren();
      activeReading = '';
      readingEdition = false;
      photoId = null;
      photoSignature = '';
      postedText = '';
      composer = null;
    }
    updateHeader();
    renderBody();
  }

  function renderBody() {
    if (tab !== 'stories') stopPlayback();
    if (tab === 'feed') renderFeed();
    else if (tab === 'residents') renderResidents();
    else renderStories();
  }

  function empty(title, copy, actions = []) {
    return element(
      'div',
      'wl-empty',
      element('span', 'wl-empty-orbit'),
      element('h3', '', title),
      element('p', '', copy),
      element('div', 'wl-empty-actions', actions),
    );
  }

  function stopPlayback() {
    playing = false;
    cancelAnimationFrame(timer);
    timer = null;
  }

  function pausePlayback() {
    if (!playing) return;
    stopPlayback();
    renderControls();
  }

  function handleKeys(event) {
    if (!selectedChapter || tab !== 'stories' || event.altKey || event.metaKey || event.ctrlKey)
      return;
    if (['ArrowRight', 'ArrowLeft'].includes(event.key)) {
      event.preventDefault();
      moveBy(event.key === 'ArrowRight' ? 1 : -1);
    } else if (
      ['ArrowUp', 'ArrowDown', 'PageDown', 'PageUp', 'Home', 'End', 'Tab', ' '].includes(event.key)
    )
      pausePlayback();
  }

  function moveBy(step) {
    const i = order.entries.findIndex((item) => item.chapter.id === selectedChapter);
    const next = order.entries[i + step];
    if (next) openStory(next.chapter.id);
    else pausePlayback();
  }

  function renderControls() {
    const pos = order.entries.findIndex((item) => item.chapter.id === selectedChapter);
    if (pos < 0) return;
    const multi = order.entries.length > 1;
    const last = pos === order.entries.length - 1;
    if (!multi) stopPlayback();
    const key = [pos, order.entries.length, selectedChapter, playing, filter].join('/');
    if (dock.dataset.page === key) return;
    dock.dataset.page = key;
    const status = element(
      'span',
      'wl-page-no',
      (filter === 'away' ? '离场后 · ' : '') + (pos + 1) + ' / ' + order.entries.length,
    );
    status.setAttribute('aria-live', 'polite');
    const prev = button('‹ 上一集', () => moveBy(-1), 'wl-step');
    prev.disabled = !pos;
    const next = last
      ? button('回目录', () => showList(filter, partner), 'wl-step')
      : button('下一集 ›', () => moveBy(1), 'wl-step');
    const play = button(
      playing ? '暂停连读' : '自动连读',
      () => {
        if (playing) return pausePlayback();
        playing = true;
        renderControls();
        startPlayback();
      },
      'wl-auto',
    );
    play.disabled = last && !playing;
    play.setAttribute('aria-pressed', String(playing));
    dock.replaceChildren(status, prev, play, next);
    dock.hidden = !multi;
  }

  function startPlayback() {
    cancelAnimationFrame(timer);
    if (!playing || document.hidden) return;
    const prose = body.querySelector('.story-prose');
    const start = performance.now(),
      duration = readingDuration(prose.innerText);
    const initial = body.scrollTop;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frame = (now) => {
      if (!playing || disposed || document.hidden) return;
      if (!prose.isConnected) return pausePlayback();
      if (now - start >= duration) {
        moveBy(1);
        return;
      }
      const top =
        prose.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
      const distance = top + prose.offsetHeight - body.clientHeight + 30 - initial;
      if (distance > 0) {
        const t = Math.max(0, Math.min(1, (now - start - 2000) / (duration - 5000)));
        const chunk = Math.max(1, body.clientHeight - 50);
        body.scrollTop =
          initial +
          (reduce
            ? Math.min(distance, Math.floor(t * (1 + distance / chunk)) * chunk)
            : t * distance);
      }
      timer = requestAnimationFrame(frame);
    };
    timer = requestAnimationFrame(frame);
  }

  function buildFilter() {
    const bar = element('div', 'wl-filter');
    const add = (id, label, other = null) => {
      const item = button(label, () => showList(id, other), 'wl-filter-btn');
      item.setAttribute('aria-pressed', String(filter === id && partner === other));
      bar.append(item);
    };
    if (index.away.length) add('away', '离场后 · ' + index.away.length);
    add('all', '全部故事');
    if (partner) add(filter, person(filter).name + ' 和 ' + person(partner).name, partner);
    for (const id of ['self', ...state.actors.map((a) => a.id)]) {
      if (index.all.some(({ chapter }) => chapter.actorIds.includes(id)))
        add(id, id === 'self' ? '我参与的' : person(id).name);
    }
    return bar;
  }
  function renderStories() {
    if (filter === 'away' && !index.away.length) filter = 'all';
    order = readingOrder(index, filter, partner);
    const selected = episode(selectedChapter)?.chapter;
    root.classList.toggle('reading', !!selected);
    root.classList.toggle('wl-away', filter === 'away');
    if (selected) {
      const signature = [
        selected.id,
        selected.sourceEventIds.at(-1),
        !!selected.edition,
        !!selected.ongoing,
        !!director?.model,
        filter,
        state.worldId,
        state.chapters.find((c) => c.previousId === selected.id)?.id,
      ].join('/');
      if (signature !== activeReading) {
        const top = body.scrollTop;
        const expanded = activeReading && body.querySelector('.wl-chapter-source')?.open;
        renderChapter(selected);
        activeReading = signature;
        body.scrollTop = top;
        if (expanded) body.querySelector('.wl-chapter-source').open = true;
      }
      renderControls();
      return;
    }
    selectedChapter = null;
    activeReading = '';
    stopPlayback();
    const bar = buildFilter();
    const previousOffset = body.querySelector('.wl-filter')?.scrollLeft || 0;
    const showCards = (list) => {
      body.replaceChildren(bar, list);
      const active = bar.querySelector('[aria-pressed=true]');
      if (active && bar.scrollWidth > bar.clientWidth) {
        bar.scrollLeft = previousOffset;
        const chosen = active.getBoundingClientRect();
        const viewport = bar.getBoundingClientRect();
        if (chosen.left < viewport.left || chosen.right > viewport.right)
          bar.scrollLeft += chosen.left - viewport.left - (viewport.width - chosen.width) / 2;
      }
    };
    if (filter === 'away') {
      const total = order.entries.length;
      const count = order.unread.length;
      const next = order.entries.indexOf(order.pick) + 1;
      coverCopy.querySelector('.wl-current-label').textContent =
        '离场后  /  ' + timeLabel(awaySince) + ' — ' + timeLabel(awayUntil);
      coverCopy.querySelector('.wl-current-world').textContent = '你离开后的 ' + total + ' 集';
      coverCopy.querySelector('.wl-current-person').textContent = count
        ? '还有 ' + count + ' 集未读 · ' + excerpt(order.pick.chapter.title, 20)
        : '已全部读完 · 可以回到现场，听听他们现在的想法。';
      resume.textContent = count ? '从第 ' + next + ' 集读起  ›' : '从头重读  ›';
      const list = element('div', 'wl-stories wl-queue');
      let n = 0;
      for (const [stamp, episodes] of episodeDays(order.entries)) {
        const day = new Date(stamp).toLocaleDateString('zh-CN', {
          month: 'long',
          day: 'numeric',
          weekday: 'short',
        });
        list.append(element('h3', 'wl-day', day));
        for (const entry of episodes) list.append(storyCard(entry, n++));
      }
      showCards(list);
      return;
    }
    if (!order.entries.length) {
      const m = state.meetings.find((x) => x.worldId === state.worldId);
      const event = m && state.events.find((x) => x.id === m.lastEvent);
      const names = m?.pair.map((id) => person(id).name).join('和');
      body.replaceChildren(
        empty(
          !state.socialSettings.enabled
            ? '居民的行动已暂停'
            : m
              ? names + '的此刻'
              : '这里还没有写下故事',
          event
            ? event.actorName + '说，“' + event.text + '”'
            : m
              ? '两个人正在靠近。等他们说上话，第一段故事就会从这里开始。'
              : '你可以等一场相遇，也可以去和谁说说话。每个人都有自己的打算。',
          [
            button('去现场看看', visitScene, 'wl-button wl-button-primary'),
            button('留一条动态', () => changeTab('feed'), 'wl-button wl-button-quiet'),
          ],
        ),
      );
      return;
    }
    const list = element('div', 'wl-stories');
    for (const [n, entry] of order.entries.slice(-visibleCount).reverse().entries())
      list.append(storyCard(entry, n));
    const remaining = order.entries.length - visibleCount;
    if (remaining > 0) {
      const more = button(
        '更早的故事 · 还有 ' + remaining + ' 篇',
        () => {
          visibleCount += pageSize;
          renderStories();
        },
        'wl-button wl-button-quiet wl-more',
      );
      list.append(more);
    }
    showCards(list);
  }

  function storyCard(entry, n) {
    const { chapter: c, events } = entry;
    const queued = filter === 'away';
    const feature = queued ? entry === order.pick : n === 0;
    const card = button('', () => openStory(c.id), 'wl-story' + (feature ? ' wl-feature' : ''));
    const copy = element('div', 'wl-story-copy');
    const meta = element('div', 'wl-story-meta');
    if (queued) meta.append(element('strong', 'wl-episode-no', '第 ' + (n + 1) + ' 集'));
    const tag =
      c.episodeTag ||
      (c.ongoing ? '正在发生' : c.edition ? '短篇' : c.previousId ? '重逢' : '纪实');
    const badge = provenance(c, events);
    meta.append(element('span', '', queued ? tag : worldName(c.worldId) + ' · ' + tag));
    if (badge) meta.append(element('span', 'wl-recorded', badge));
    const stamp = queued
      ? new Date(entry.awayAt).toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      : timeLabel(c.updatedAt);
    meta.append(element('time', '', stamp));
    if (isUnread(c)) meta.prepend(element('span', 'wl-new-dot'));
    copy.append(meta, element('h3', '', c.title), element('p', '', excerpt(c.summary, 126)));
    const participants = element('div', 'wl-story-people');
    for (const id of c.actorIds.slice(0, 4)) {
      const a = person(id);
      const img = avatar(a.name, a.color, true, a.id);
      img.title = a.name;
      participants.append(img);
    }
    participants.append(
      element('span', 'byline', c.actorIds.map((id) => person(id).name).join(' · ')),
      element('b', '', isUnread(c) ? '阅读 ↗' : '重读 ↗'),
    );
    copy.append(participants);
    card.append(coverFor(c), copy);
    return card;
  }

  function renderChapter(c) {
    const events = episode(c.id).events;
    const elsewhere = c.worldId !== state.worldId;
    const returning = elsewhere && state.worldId !== 'origin';
    joinNow.textContent = returning ? '先返航 ↗' : elsewhere ? '查看航路 ↗' : '参与此刻 ↗';
    const page = element('article', 'wl-chapter');
    const head = element(
      'div',
      'edition-head',
      button(
        '‹ 故事目录',
        () => {
          showList(filter, partner);
        },
        'wl-back',
      ),
      element('span', '', worldName(c.worldId) + '  /  ' + timeLabel(c.updatedAt)),
    );
    const cover = coverFor(c);
    const byline = element('div', 'chapter-cast');
    for (const id of c.actorIds) {
      const a = person(id);
      byline.append(avatar(a.name, a.color, true, id), element('span', '', a.name));
    }
    const badge = provenance(c, events);
    if (c.episodeTag) byline.append(element('span', 'wl-recorded', c.episodeTag));
    if (badge && readingEdition) byline.append(element('span', 'wl-recorded', badge));

    const current = readingEdition ? c : { ...c, edition: null };
    const bookmark = button(
      '保存为文本',
      () => {
        const a = element('a', '');
        a.download = '源界・' + c.title.replace(/[\\/:*?"<>|]/g, '').slice(0, 42) + '.txt';
        a.href = URL.createObjectURL(
          new Blob([exportStory(current, events)], { type: 'text/plain;charset=utf-8' }),
        );
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      },
      'edition-link',
    );
    const tools = element(
      'div',
      'edition-tools',
      element(
        'span',
        '',
        c.ongoing
          ? '正在发生'
          : current.edition
            ? current.edition.kind === 'model'
              ? '文学改写 · 细节以原文为准'
              : '纪实短篇 · 保留原话'
            : badge || '现场纪实',
      ),
      bookmark,
    );
    if (c.edition)
      tools.append(
        button(
          readingEdition ? '切回纪实' : '阅读短篇',
          () => {
            readingEdition = !readingEdition;
            activeReading = '';
            renderStories();
          },
          'edition-link',
        ),
      );
    if (director && !c.edition && !c.ongoing) {
      const write = button(
        '读成短篇',
        async () => {
          if (editing) return;
          editing = new AbortController();
          write.disabled = true;
          write.textContent = '正在整理短篇…';
          try {
            const ok = await director.edit(c, events, editing.signal);
            if (!ok) write.textContent = '未通过核对 · 重试';
            else if (selectedChapter === c.id) {
              readingEdition = true;
              activeReading = '';
              renderStories();
            }
          } finally {
            editing = null;
            write.disabled = false;
          }
        },
        'edition-link',
      );
      tools.append(write);
    }
    const paragraphs = storyText(current, events)
      .split(/\n+/)
      .filter(Boolean)
      .map((line) => element('p', '', line));
    const story = element('div', 'story-prose', paragraphs);
    const timeline = element('div', 'wl-chapter-events');
    for (const event of events)
      timeline.append(
        element(
          'article',
          'wl-chapter-event',
          element('span', 'wl-event-dot'),
          element(
            'div',
            '',
            element(
              'span',
              'wl-caption',
              event.actorName +
                ' · ' +
                (EVENT_LABELS[event.type] || '现场') +
                (event.voice === 'model'
                  ? ' · 本机模型'
                  : event.voice === 'policy'
                    ? ' · 行为策略'
                    : ''),
            ),
            element('p', '', event.text),
            element('time', '', timeLabel(event.time)),
          ),
        ),
      );
    const source = element(
      'details',
      'wl-chapter-source',
      element('summary', '', '核对' + (badge || '现场记录') + ' · ' + events.length),
      timeline,
    );
    const footer = element('div', 'story-return');
    for (const id of c.actorIds) {
      const a = person(id);
      if (id !== 'self' && id !== state.actorId && a.worldId)
        footer.append(
          button(
            '去找' + a.name,
            () => visitScene({ mode: 'find', id, chapterId: c.id }),
            'wl-button wl-button-primary',
          ),
        );
    }
    if (elsewhere && footer.childElementCount) {
      footer.prepend(
        element(
          'p',
          'wl-crossing',
          returning
            ? '你现在位于' + worldName(state.worldId) + '。先返航，再去找他们。'
            : '沿航路前往' + worldName(c.worldId) + '，继续这段故事。',
        ),
      );
    }
    if (!footer.childElementCount)
      footer.append(button('回到现场', visitScene, 'wl-button wl-button-primary'));
    const previous = episode(c.previousId)?.chapter;
    const sequel = state.chapters.find((x) => x.previousId === c.id);
    const link = element('div', 'story-return');
    if (previous)
      link.append(button('前情 · ' + previous.title, () => openStory(previous.id), 'edition-link'));
    if (sequel)
      link.append(button('后来 · ' + sequel.title, () => openStory(sequel.id), 'edition-link'));
    page.append(
      head,
      cover,
      element('h3', 'wl-chapter-title', c.title),
      byline,
      tools,
      story,
      footer,
    );
    if (link.childElementCount) page.append(link);
    page.append(source);
    page.querySelector('.wl-chapter-title').tabIndex = -1;
    body.replaceChildren(page);
  }

  function makeComposer() {
    composer = element('form', 'wl-composer');
    const actor = person(state.actorId);
    const author = element(
      'div',
      'wl-composer-author',
      avatar(actor.name, actor.color, false, actor.id),
      element('div', '', element('b', '', currentName()), element('p', '', '把刚才的见闻留在这里')),
    );
    composerText = element('textarea', 'wl-compose-text');
    composerText.placeholder = '这一刻，你想分享什么？';
    composerText.setAttribute('aria-label', '动态内容');
    composerText.maxLength = 400;
    composerText.rows = 4;
    composerText.value = postedText;
    composerText.addEventListener('input', () => {
      postedText = composerText.value;
      updateSubmit();
    });
    photoChoices = element('div', 'wl-photo-choices');
    photoChoices.setAttribute('aria-label', '选择你拍下的照片');
    const selectPhotoButton = button(
      '选择留影',
      () => {
        photoChoices.hidden = !photoChoices.hidden;
        if (
          !photoChoices.hidden &&
          !(state.photos || []).some((photo) => photo.ownerId === state.actorId)
        ) {
          notify('先到现场拿起相机，拍下你眼前的画面。');
        }
      },
      'wl-attach-button',
    );
    photoChoices.hidden = !photoId;
    const scopeSelect = element('select', 'wl-scope');
    scopeSelect.setAttribute('aria-label', '谁可以看到动态');
    for (const [value, label] of [
      ['world', '当前世界可见'],
      ['circle', '有共同经历的居民'],
    ]) {
      const option = element('option', '', label);
      option.value = value;
      scopeSelect.append(option);
    }
    scopeSelect.value = scope;
    scopeSelect.onchange = () => {
      scope = scopeSelect.value;
    };
    submitButton = element('button', 'wl-button wl-button-primary', '发布动态');
    submitButton.type = 'submit';
    composerError = element('p', 'wl-compose-error');
    composerError.setAttribute('role', 'alert');
    const controls = element(
      'div',
      'wl-compose-controls',
      selectPhotoButton,
      scopeSelect,
      submitButton,
    );
    composer.append(author, composerText, photoChoices, composerError, controls);
    composer.onsubmit = (event) => {
      event.preventDefault();
      const payload = { text: composerText.value.trim(), visibility: scope };
      if (photoId) payload.photoId = photoId;
      const result = store.act('publishPost', payload);
      if (!result.ok) {
        composerError.textContent = result.error || '暂时没有发布成功，请再试一次。';
        return;
      }
      composerText.value = '';
      postedText = '';
      photoId = null;
      composerError.textContent = '';
      photoSignature = '';
      refresh();
      notify('动态已经发布。留一点时间，看看谁会看见。');
    };
    updatePhotoChoices();
    updateSubmit();
    return composer;
  }

  function updateSubmit() {
    if (submitButton) submitButton.disabled = !postedText.trim() && !photoId;
  }

  function updatePhotoChoices() {
    if (!photoChoices) return;
    const photos = (state.photos || [])
      .filter((photo) => photo.ownerId === state.actorId)
      .slice()
      .reverse();
    const signature = photos.map((photo) => photo.id).join('/') + '/' + (photoId || '');
    if (signature === photoSignature) return;
    photoSignature = signature;
    photoChoices.replaceChildren();
    if (!photos.length) {
      photoChoices.append(
        element('p', 'wl-photo-empty', '还没有自己的留影。'),
        button('去现场拍一张', () => visitScene({ mode: 'photo' }), 'wl-button wl-button-quiet'),
      );
      return;
    }
    for (const photo of photos) {
      const pick = button(
        '',
        () => {
          photoId = photoId === photo.id ? null : photo.id;
          updatePhotoChoices();
          updateSubmit();
        },
        'wl-photo-pick',
      );
      pick.classList.toggle('selected', photoId === photo.id);
      pick.setAttribute(
        'aria-label',
        (photo.title || '留影') + (photoId === photo.id ? '，已选择' : ''),
      );
      pick.setAttribute('aria-pressed', String(photoId === photo.id));
      const image = photoImage(photo.dataUrl, '', photo.title || '你的留影');
      if (image) pick.append(image);
      pick.append(element('span', '', photo.title || '留影'));
      photoChoices.append(pick);
    }
  }

  function renderFeed() {
    let layout = body.querySelector('.wl-feed-layout');
    if (!layout) {
      layout = element('div', 'wl-feed-layout');
      const stream = element('section', 'wl-stream');
      stream.setAttribute('aria-label', '世界里的动态');
      layout.append(element('div', 'wl-feed-main', makeComposer(), stream));
      const side = element(
        'aside',
        'wl-feed-aside',
        element('span', 'wl-small-star'),
        element('h3', '', '相遇可以慢一点'),
        element('p', '', '有人会接住一句话，也有人正在忙自己的事。每一次回应，都有它自己的时机。'),
        button('去现场看看', visitScene, 'wl-button wl-button-quiet'),
      );
      layout.append(side);
      body.replaceChildren(layout);
    }
    updatePhotoChoices();
    updateSubmit();
    const stream = layout.querySelector('.wl-stream');
    const posts = [...(state.feed || [])].sort((a, b) => b.time - a.time);
    stream.replaceChildren(...posts.map(postCard));
    if (!posts.length)
      stream.append(
        element(
          'div',
          'wl-feed-empty',
          element('p', '', '世界里还没有新的动态。'),
          element('span', '', '你可以从一张照片，或一句随意的分享开始。'),
        ),
      );
  }

  function postCard(post) {
    const author = person(post.actorId);
    const card = element('article', 'wl-post');
    const postHead = element(
      'div',
      'wl-post-head',
      avatar(post.actorName || author.name, author.color, false, post.actorId),
      element(
        'div',
        '',
        element('b', '', post.actorName || author.name),
        element('p', '', worldName(post.worldId) + ' · ' + timeLabel(post.time)),
      ),
    );
    card.append(postHead);
    if (post.text) card.append(element('p', 'wl-post-text', post.text));
    const image = photoImage(post.photoDataUrl, 'wl-post-image', post.text || '这条动态里的照片');
    if (image) card.append(image);
    const reactions = post.reactions || [];
    const postFoot = element('div', 'wl-post-foot');
    if (reactions.length)
      postFoot.append(
        element(
          'span',
          'wl-likes',
          reactions
            .map((reaction) => reaction.actorName || person(reaction.actorId).name)
            .join('、') + ' 喜欢了这条动态',
        ),
      );
    postFoot.append(
      element(
        'span',
        'wl-seen',
        post.seenBy?.length
          ? post.seenBy.length + ' 位居民看过'
          : post.visibility === 'circle'
            ? '共同经历可见'
            : '当前世界可见',
      ),
    );
    card.append(postFoot);
    const comments = element('div', 'wl-comments');
    for (const comment of post.comments || []) {
      comments.append(
        element(
          'article',
          'wl-comment',
          avatar(
            comment.actorName || person(comment.actorId).name,
            person(comment.actorId).color,
            true,
            comment.actorId,
          ),
          element(
            'div',
            '',
            element('b', '', comment.actorName || person(comment.actorId).name),
            element('p', '', comment.text),
            element('time', '', timeLabel(comment.time)),
          ),
        ),
      );
    }
    if (comments.childElementCount) card.append(comments);
    const waiting = (state.pendingSocial || []).some((item) => item.postId === post.id);
    if (waiting && !comments.childElementCount && state.socialSettings?.enabled !== false) {
      card.append(element('p', 'wl-post-waiting', '正在等感兴趣的居民看见'));
    }
    const related = state.chapters?.find((chapter) => chapter.postId === post.id);
    if (related)
      card.append(
        button(
          '这次分享有了后续',
          () => {
            tab = 'stories';
            filter = 'all';
            partner = null;
            openStory(related.id);
          },
          'wl-post-story-link',
        ),
      );
    return card;
  }

  function renderResidents() {
    const list = element('div', 'wl-residents');
    const knownEvents = new Map(state.events.map((event) => [event.id, event]));
    for (const actor of state.actors || []) {
      const intent = actor.socialIntent;
      const meeting = meetingFor(state, actor.id);
      const intentName =
        intent?.kind === 'approach'
          ? '想走近，再聊一会儿'
          : intent?.kind === 'invite'
            ? '留着一个想一起做的邀请'
            : '在自己的节奏里生活';
      const card = element(
        'article',
        'wl-resident',
        element(
          'div',
          'wl-resident-head',
          avatar(actor.name, actor.color, false, actor.id),
          element(
            'div',
            '',
            element('h3', '', actor.name),
            element('span', '', worldName(actor.worldId)),
          ),
        ),
        element('p', 'wl-resident-goal', actor.goal || '留意身边的人和事。'),
        element(
          'div',
          'wl-resident-intent',
          element('i', ''),
          element(
            'span',
            '',
            actor.id === state.actorId
              ? '正由你操控'
              : meeting
                ? meeting.place
                  ? '约在' + places[meeting.worldId][meeting.place][0]
                  : '正在找同伴'
                : intentName,
          ),
        ),
      );
      for (const [id, bond] of Object.entries(actor.bonds || {}).sort(
        (a, b) => (b[1].lastAt || 0) - (a[1].lastAt || 0),
      )) {
        const peer = person(id);
        const info = [
          bond.visits ? '同行 ' + bond.visits + ' 次' : null,
          bond.kept ? '履约 ' + bond.kept + ' 次' : null,
        ].filter(Boolean);
        if (Number.isFinite(bond.closeness)) info.push('亲近度 ' + bond.closeness);
        if (!info.length && !bond.promise) continue;
        const line = element('div', 'wl-bond');
        const shared = index.all.some(
          ({ chapter: c }) => c.actorIds.includes(actor.id) && c.actorIds.includes(id),
        );
        if (shared)
          line.append(
            button('和' + peer.name + '的故事  ›', () => showList(actor.id, id), 'wl-bond-link'),
          );
        else line.append(element('b', '', '和' + peer.name));
        line.append(element('span', '', info.join(' · ')));
        const memory = knownEvents.get(bond.lastWordsId);
        if (memory?.actorId === id && memory.witnessIds?.includes(actor.id)) {
          line.append(
            element(
              'blockquote',
              'wl-recalled',
              peer.name + '说过，“' + excerpt(memory.text, 48) + '”',
            ),
          );
        }
        const plan = bond.promise;
        if (plan) {
          const when = Number.isFinite(plan.due) ? timeLabel(plan.due) : '';
          const where = plan.label || places[actor.worldId]?.[plan.place]?.[0];
          line.append(
            element(
              'p',
              '',
              (plan.deferred ? '改约在' : '下次约在') +
                (where || '原处') +
                (when ? ' · ' + when : ''),
            ),
          );
        }
        card.append(line);
      }
      const attitude = actor.attitude?.[state.actorId];
      if (attitude?.text)
        card.append(element('p', 'wl-resident-relation', '与你 · ' + attitude.text));
      if (actor.id !== state.actorId)
        card.append(
          button(
            (actor.worldId !== state.worldId && state.worldId !== 'origin'
              ? '先返航，再去找'
              : '去找') + actor.name,
            () => visitScene({ mode: 'find', id: actor.id }),
            'edition-link',
          ),
        );
      const stories = state.chapters.filter((c) => c.actorIds.includes(actor.id));
      if (stories.length)
        card.append(
          button('读相关故事 · ' + stories.length, () => showList(actor.id), 'edition-link'),
        );
      list.append(card);
    }
    body.replaceChildren(
      element('p', 'wl-section-note', '看看他们在忙什么，翻一翻两个人之间的故事。'),
      list,
      button('回到现场相遇', visitScene, 'wl-button wl-button-primary'),
    );
  }

  function onHostClose() {
    if (!host.open) dispose();
  }

  function dispose() {
    if (disposed) return;
    stopPlayback();
    document.removeEventListener('visibilitychange', pausePlayback);
    host.removeEventListener('keydown', handleKeys);
    editing?.abort();
    disposed = true;
    unsubscribe();
    host.classList.remove('worldline-dialog');
    host.removeEventListener('close', onHostClose);
  }

  return { update, dispose };
}
