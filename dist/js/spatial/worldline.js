import { storyText, exportStory, excerpt } from './stories.js';
import { meetingFor, places } from './life.js';

const WORLD_NAMES = {
  origin: '群岛会客厅',
  tide: '潮汐档案馆',
  forest: '雾林邮局',
};

const EVENT_LABELS = {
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
  const stamp = new Date(value || Date.now());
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
  let filter = 'all',
    activeReading = '',
    editing = null,
    readingEdition = false;
  const { director } = options;
  const facts = (c) => {
    const ids = new Set(c.sourceEventIds);
    return state.events.filter((e) => ids.has(e.id));
  };
  function openStory(id) {
    selectedChapter = id;
    activeReading = '';
    readingEdition = false;
    const result = store.act('readChapter', { chapterId: id });
    if (!result.ok) notify(result.error);
    refresh();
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
    const end = state.events.find((e) => e.id === c.sourceEventIds.at(-1));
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
  header.append(heading, button('×', leave, 'wl-close'));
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
  cover.append(coverCopy, returnButton);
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
      '居民在页面可见时行动。阅读不会改变他们的记忆。关闭页面后，世界暂停。故事和照片保存在这个浏览器。',
    ),
  );
  footer.append(modeNote);
  root.append(header, cover, nav, body, footer);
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
    filter = 'all';
    activeReading = '';
    body.scrollTop = 0;
    selectedChapter = null;
    renderBody();
    updateHeader();
  }

  function updateHeader() {
    modeNote.querySelector('summary').textContent =
      (director?.model ? '本机语言模型' : '本地行为策略') + ' · 关于世界与记忆';
    root.classList.toggle('reading', !!selectedChapter && tab === 'stories');
    root.querySelector('.wl-current-world').textContent = worldName(state.worldId);
    root.querySelector('.wl-current-person').textContent =
      state.actorId === 'self' ? '以本人身份参与' : '正在以「' + currentName() + '」的身份参与';
    hostingSwitch.checked = state.socialSettings?.enabled !== false;
    const unread = (state.chapters || []).filter(
      (chapter) => !chapter.readAt || chapter.updatedAt > chapter.readAt,
    ).length;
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
    if (lastActor !== state.actorId) {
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

  function renderStories() {
    const all = [...state.chapters].sort((a, b) => b.updatedAt - a.updatedAt);
    const chapters = all.filter((c) => filter === 'all' || c.actorIds.includes(filter));
    const selected = all.find((c) => c.id === selectedChapter);
    root.classList.toggle('reading', !!selected);
    if (selected) {
      const signature = [
        selected.id,
        selected.sourceEventIds.at(-1),
        !!selected.edition,
        !!selected.ongoing,
        !!director?.model,
        filter,
        all.find((c) => c.previousId === selected.id)?.id,
      ].join('/');
      if (signature !== activeReading) {
        const top = body.scrollTop;
        const expanded = body.querySelector('.wl-chapter-source')?.open;
        renderChapter(selected, chapters);
        activeReading = signature;
        body.scrollTop = top;
        if (expanded) body.querySelector('.wl-chapter-source').open = true;
      }
      return;
    }
    selectedChapter = null;
    activeReading = '';
    const bar = element('div', 'wl-filter');
    for (const id of ['all', 'self', ...state.actors.map((a) => a.id)]) {
      if (id !== 'all' && !all.some((c) => c.actorIds.includes(id))) continue;
      const item = button(
        id === 'all' ? '全部故事' : id === 'self' ? '我参与的' : person(id).name,
        () => {
          filter = id;
          renderStories();
          body.scrollTop = 0;
        },
        'wl-filter-btn',
      );
      item.setAttribute('aria-pressed', String(filter === id));
      bar.append(item);
    }
    if (!chapters.length) {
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
    for (const [index, c] of chapters.entries()) {
      const card = button(
        '',
        () => openStory(c.id),
        'wl-story' + (index === 0 ? ' wl-feature' : ''),
      );
      const copy = element('div', 'wl-story-copy');
      const meta = element(
        'div',
        'wl-story-meta',
        element('span', '', worldName(c.worldId)),
        element('span', '', c.ongoing ? '· 正在发生' : c.edition ? '· 短篇' : '· 纪实'),
        element('time', '', timeLabel(c.updatedAt)),
      );
      if (c.previousId) meta.append(element('span', '', '重逢'));
      if (!c.readAt || c.updatedAt > c.readAt) meta.prepend(element('span', 'wl-new-dot'));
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
        element('b', '', '阅读 ↗'),
      );
      copy.append(participants);
      card.append(coverFor(c), copy);
      list.append(card);
    }
    body.replaceChildren(bar, list);
  }

  function renderChapter(c, chapters) {
    const events = facts(c);
    const page = element('article', 'wl-chapter');
    const head = element(
      'div',
      'edition-head',
      button(
        '‹ 故事目录',
        () => {
          selectedChapter = null;
          renderStories();
          body.scrollTop = 0;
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
    const index = chapters.indexOf(c);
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
            : '现场纪实',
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
                (event.voice === 'model' ? ' · 本机模型' : ''),
            ),
            element('p', '', event.text),
            element('time', '', timeLabel(event.time)),
          ),
        ),
      );
    const source = element(
      'details',
      'wl-chapter-source',
      element('summary', '', '核对现场记录 · ' + events.length),
      timeline,
    );
    const footer = element('div', 'story-return');
    for (const id of c.actorIds) {
      const a = person(id);
      if (id !== 'self' && id !== state.actorId && a.worldId === state.worldId)
        footer.append(
          button(
            '去找' + a.name,
            () => visitScene({ mode: 'find', id }),
            'wl-button wl-button-primary',
          ),
        );
    }
    if (!footer.childElementCount)
      footer.append(button('回到现场', visitScene, 'wl-button wl-button-primary'));
    if (index > 0)
      footer.append(button('更新一篇', () => openStory(chapters[index - 1].id), 'edition-link'));
    if (index >= 0 && index + 1 < chapters.length)
      footer.append(button('更早一篇', () => openStory(chapters[index + 1].id), 'edition-link'));
    const previous = state.chapters.find((x) => x.id === c.previousId);
    const sequel = state.chapters.find((x) => x.previousId === c.id);
    const link = element('div', 'story-return');
    if (previous)
      link.append(
        button('上次相遇 · ' + previous.title, () => openStory(previous.id), 'edition-link'),
      );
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
            selectedChapter = related.id;
            readingEdition = false;
            activeReading = '';
            filter = 'all';
            store.act('readChapter', { chapterId: related.id });
            refresh();
          },
          'wl-post-story-link',
        ),
      );
    return card;
  }

  function renderResidents() {
    const list = element('div', 'wl-residents');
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
      const attitude = actor.attitude?.[state.actorId];
      if (attitude?.text)
        card.append(element('p', 'wl-resident-relation', '与你 · ' + attitude.text));
      if (actor.id !== state.actorId && actor.worldId === state.worldId)
        card.append(
          button(
            '去找' + actor.name,
            () => visitScene({ mode: 'find', id: actor.id }),
            'edition-link',
          ),
        );
      const stories = state.chapters.filter((c) => c.actorIds.includes(actor.id));
      if (stories.length)
        card.append(
          button(
            '读相关故事 · ' + stories.length,
            () => {
              filter = actor.id;
              tab = 'stories';
              selectedChapter = null;
              renderStories();
              updateHeader();
              body.scrollTop = 0;
            },
            'edition-link',
          ),
        );
      list.append(card);
    }
    body.replaceChildren(
      element('p', 'wl-section-note', '每一位居民，都有自己正在在意的事。'),
      list,
      button('回到现场相遇', visitScene, 'wl-button wl-button-primary'),
    );
  }

  function onHostClose() {
    if (!host.open) dispose();
  }

  function dispose() {
    if (disposed) return;
    editing?.abort();
    disposed = true;
    unsubscribe();
    host.classList.remove('worldline-dialog');
    host.removeEventListener('close', onHostClose);
  }

  return { update, dispose };
}
