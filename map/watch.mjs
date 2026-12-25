const WATCHED = 'marvelJapanWatchedIds.v1';
const GOALS = 'marvelJapanMapGoals.v1';

// The regular map highlight intentionally stops at some bridges. A complete
// plan follows every incoming atlas edge, including branches outside this tab.
function parents(work) {
  return work.preview_before ? work.before.concat(work.preview_before) : work.before;
}
function ancestors(works, target, incoming) {
  const ids = new Set([target]);
  for (const id of ids) for (const parent of incoming(works.get(id))) ids.add(parent);
  return ids;
}
function planFor(works, target) {
  return [...ancestors(works, target, parents)].map(id => works.get(id)).sort((a, b) =>
    a.stage - b.stage || (a.year ?? Infinity) - (b.year ?? Infinity) || a.id.localeCompare(b.id));
}

export function mountWatch({doc, shell, controls, frame, buttons, catalogue, element, steps, select}) {
  const view = doc.defaultView;
  const works = new Map(catalogue.map(work => [work.id, work]));
  const node = (tag, cls, text) => element(doc, tag, cls, text);
  function action(cls, text, fn) {
    const button = node('button', cls, text);
    button.setAttribute('type', 'button');
    button.addEventListener('click', fn);
    return button;
  }
  const dialog = node('dialog', 'watch-dialog');
  dialog.setAttribute('aria-labelledby', 'watch-heading');
  const close = action('watch-close', '閉じる', () => dialog.close());
  const heading = node('h2', '', '');
  heading.setAttribute('id', 'watch-heading');
  const head = node('div', 'watch-head');
  head.append(heading, close);
  const content = node('div', 'watch-body');
  const notice = node('p', 'watch-notice');
  notice.setAttribute('aria-live', 'polite');
  dialog.append(head, notice, content);
  shell.append(dialog);
  const list = action('watch-list', '', showList);
  controls.append(list);
  let current = null;
  const title = node('strong', 'step-title');
  const back = action('step-before', '', () => neighbours(false));
  const forward = action('step-after', '', () => neighbours(true));
  const planButton = action('step-plan', '予習リスト', () => showPlan(current));
  const want = action('step-want', '☆', () => {
    if (current) update(GOALS, current, !goals.has(current));
  });
  const watchedButton = action('step-watched', '○', () => {
    if (current) update(WATCHED, current, !watched.has(current));
  });
  const openPlanFromHandle = () => { if (current) showPlan(current); };
  let suppressHandleClick = false;
  const handle = action('step-handle', '↕', event => {
    if (suppressHandleClick && event.detail > 0) {
      suppressHandleClick = false;
      return;
    }
    suppressHandleClick = false;
    openPlanFromHandle();
  });
  const more = action('step-more', '見たい・視聴済み', () => showMenu(current));
  more.setAttribute('aria-label', '見たい・視聴済みの設定');
  const clear = action('step-clear', '×', () => select(null));
  clear.setAttribute('aria-label', '選択を解除');
  want.setAttribute('aria-pressed', 'false');
  watchedButton.setAttribute('aria-pressed', 'false');
  handle.setAttribute('aria-label', '予習リストを開く。下へドラッグすると選択を解除');
  steps.append(title, back, forward, planButton, want, watchedButton, handle, more, clear);
  const after = new Map(catalogue.map(work => [work.id, []]));
  for (const work of catalogue) {
    for (const parent of parents(work)) after.get(parent).push(work.id);
  }
  const saveControls = new Map();
  const watchedControls = new Map();
  function setWork(id) {
    current = id;
    steps.hidden = !id;
    if (!id) {
      refresh();
      return;
    }
    const work = works.get(id);
    title.textContent = work.title;
    title.setAttribute('title', work.title);
    back.textContent = '← 前の作品 ' + parents(work).length;
    back.disabled = !parents(work).length;
    forward.textContent = '次の作品 ' + after.get(id).length + ' →';
    forward.disabled = !after.get(id).length;
    refresh();
  }
  function neighbours(next) {
    const work = works.get(current);
    const ids = next ? after.get(current) : parents(work);
    const links = ids.map(id => {
      const target = works.get(id);
      const preview = next ? target.preview_before?.includes(current) : work.preview_before?.includes(id);
      const label = (preview ? '【仮接続】' : '') + (watched.has(id) ? '✓ ' : '') + target.title;
      let link;
      if (buttons.has(id)) {
        link = action('step-link', label, () => {
          dialog.close();
          select(id);
          const card = buttons.get(id);
          card.focus?.({preventScroll:true});
          card.scrollIntoView?.({block:'nearest', inline:'center'});
        });
      } else {
        link = node('a', 'step-link', label + '　全作品地図で見る ↗');
        link.setAttribute('href', 'atlas.html?work=' + encodeURIComponent(id));
      }
      link.setAttribute('data-step-id', id);
      return link;
    });
    show(next ? 'この作品からつながる作品' : 'この作品につながる作品',
      node('h3', '', work.title), node('p', 'watch-hint', '全作品地図で矢印1本の距離にある作品です。'), ...links);
  }
  function show(title, ...items) {
    heading.textContent = title;
    content.replaceChildren(...items);
    content.scrollTop = 0;
    if (!dialog.open) dialog.showModal();
    else close.focus?.({preventScroll:true});
  }

  const memoryOnly = new Set();
  function read(key, fallback = new Set()) {
    if (memoryOnly.has(key)) return fallback;
    try {
      const values = JSON.parse(view.localStorage.getItem(key) ?? '[]');
      if (!Array.isArray(values)) throw new Error('invalid list');
      return new Set(values.filter(id => typeof id === 'string'));
    } catch {
      memoryOnly.add(key);
      notice.textContent = '保存を利用できません。変更はこのページを開いている間だけ有効です。';
      return fallback;
    }
  }
  let goals = read(GOALS), watched = read(WATCHED);
  function update(key, id, on) {
    const values = read(key, key === GOALS ? goals : watched);
    if (on) values.add(id);
    else values.delete(id);
    if (key === GOALS) goals = values;
    else watched = values;
    if (!memoryOnly.has(key)) {
      try { view.localStorage.setItem(key, JSON.stringify([...values])); }
      catch {
        memoryOnly.add(key);
        notice.textContent = '保存できませんでした。変更はこのページを開いている間だけ有効です。';
      }
    }
    refresh();
  }
  const knownGoals = () => [...goals].filter(id => works.has(id));
  function refresh() {
    list.textContent = '見たい・予習リスト (' + knownGoals().length + ')';
    const wanted = Boolean(current && goals.has(current));
    const seen = Boolean(current && watched.has(current));
    want.textContent = wanted ? '★' : '☆';
    want.setAttribute('aria-pressed', String(wanted));
    want.setAttribute('aria-label', wanted ? '「見たい」から外す' : '「見たい」に追加');
    watchedButton.textContent = seen ? '✓' : '○';
    watchedButton.setAttribute('aria-pressed', String(seen));
    watchedButton.setAttribute('aria-label', seen ? '視聴済みを解除' : '視聴済みにする');
    for (const [id, card] of buttons) {
      card.setAttribute('data-watched', String(watched.has(id)));
      card.setAttribute('data-wanted', String(goals.has(id)));
      const states = [goals.has(id) && '見たい', watched.has(id) && '視聴済み', '右クリック・長押しで作品メニュー'];
      card.setAttribute('aria-description', states.filter(Boolean).join('、'));
    }
    for (const updateTitle of saveControls.values()) updateTitle();
    for (const [id, {input, row}] of watchedControls) {
      const checked = watched.has(id);
      input.checked = checked;
      row.setAttribute('data-watched', String(checked));
    }
  }
  refresh();
  function reload() {
    goals = read(GOALS, goals);
    watched = read(WATCHED, watched);
    refresh();
    if (dialog.open) showList();
  }
  view.addEventListener?.('pageshow', event => { if (event.persisted) reload(); });
  view.addEventListener?.('storage', event => {
    if (!event.key || [GOALS, WATCHED].includes(event.key)) reload();
  });

  function saveButton(id) {
    const button = action('watch-save', '', () => {
      update(GOALS, id, !goals.has(id));
    });
    function updateTitle() {
      button.textContent = goals.has(id) ? '★ 「見たい」から外す' : '☆ 「見たい」に追加';
    }
    saveControls.set(id, updateTitle);
    updateTitle();
    return button;
  }
  function checkRow(work, text, changed) {
    const row = node('label', 'watch-row');
    const input = node('input', 'watch-check');
    input.setAttribute('type', 'checkbox');
    input.checked = watched.has(work.id);
    row.setAttribute('data-watched', String(input.checked));
    input.addEventListener('change', () => {
      update(WATCHED, work.id, input.checked);
      changed?.();
    });
    watchedControls.set(work.id, {input, row});
    row.append(input, node('span', '', text));
    return row;
  }
  function showMenu(id) {
    show(works.get(id).title, saveButton(id),
      action('watch-plan', '予習リストを見る', () => showPlan(id)),
      checkRow(works.get(id), '視聴済み'));
  }
  function showList() {
    const items = knownGoals().map(id => {
      const row = node('div', 'watch-goal-row');
      const remove = action('watch-remove', '外す', () => {
        update(GOALS, id, false);
        showList();
      });
      remove.setAttribute('aria-label', works.get(id).title + 'を見たいから外す');
      const goal = action('watch-goal', works.get(id).title, () => showPlan(id));
      const plan = planFor(works, id).slice(0, -1);
      const done = plan.filter(work => watched.has(work.id)).length;
      const label = plan.length ? '予習 ' + done + ' / ' + plan.length + ' 作品' : '前の作品なし';
      goal.append(node('span', 'goal-progress', label + (watched.has(id) ? '　✓ 本編視聴済み' : '')));
      row.append(goal, remove);
      return row;
    });
    show('見たい作品', node('p', 'watch-hint', items.length
      ? '作品名を選ぶと予習リストを開きます。'
      : '地図の作品を右クリック、スマホでは長押しして「見たい」に追加できます。'), ...items);
  }
  function showPlan(id) {
    const plan = planFor(works, id);
    const regular = ancestors(works, id, work => work.before);
    const goal = plan.pop();
    const counter = node('p', 'watch-progress');
    counter.setAttribute('aria-live', 'polite');
    const meter = node('progress', 'watch-meter');
    meter.setAttribute('aria-label', '予習の進み具合');
    meter.max = plan.length || 1;
    meter.hidden = !plan.length;
    const next = action('watch-next', '', () => {
      const index = plan.findIndex(w => !watched.has(w.id));
      const row = index < 0 ? last : rows[index];
      row.scrollIntoView?.({block:'center'});
      row.querySelector?.('input')?.focus({preventScroll:true});
    });
    function count() {
      const first = plan.find(w => !watched.has(w.id));
      meter.value = plan.filter(w => watched.has(w.id)).length;
      counter.textContent = plan.length
        ? '予習 ' + meter.value + ' / ' + plan.length + ' 作品を視聴済み'
        : '全作品地図で、この作品に入る矢印はありません。';
      next.textContent = first ? '次の未視聴　' + first.title
        : (plan.length ? '予習完了　' : 'ゴール　') + goal.title;
      for (const row of rows) row.setAttribute('data-next', String(row.getAttribute('data-plan-id') === first?.id));
    }
    const rows = plan.map((work, i) => {
      const year = work.year ? '（' + work.year + '）' : '';
      const prefix = regular.has(work.id) ? '' : '【仮接続】';
      const row = checkRow(work, (i + 1) + '. ' + prefix + work.title + year, count);
      row.setAttribute('data-plan-id', work.id);
      return row;
    });
    const last = checkRow(goal, 'ゴール　' + goal.title);
    last.setAttribute('data-plan-id', id);
    last.setAttribute('data-goal', 'true');
    count();
    show('予習リスト', node('h3', '', goal.title), saveButton(id), counter, meter, next,
      node('p', 'watch-hint', goal.preview_before
        ? '公開前の仮プランです。仮接続の作品とその前の作品は予習候補で、物語のつながりは未確認です。'
        : '全作品地図の矢印をすべてさかのぼり、前の作品から順に並べています。出典確認中の接続や寄り道も含みます。'),
      ...rows, last, action('watch-back', '見たい作品の一覧へ', showList));
  }

  let handlePointer;
  const handleThreshold = 24;
  handle.addEventListener('pointerdown', event => {
    if (event.isPrimary === false || (event.button !== undefined && event.button !== 0)) return;
    handlePointer = {id: event.pointerId, start: event.clientY, last: event.clientY};
    handle.setPointerCapture?.(event.pointerId);
  });
  handle.addEventListener('pointermove', event => {
    if (!handlePointer || handlePointer.id !== event.pointerId) return;
    if (Number.isFinite(event.clientY)) handlePointer.last = event.clientY;
  });
  handle.addEventListener('pointerup', event => {
    if (!handlePointer || handlePointer.id !== event.pointerId) return;
    const delta = handlePointer.last - handlePointer.start;
    handlePointer = undefined;
    suppressHandleClick = true;
    if (delta > handleThreshold) select(null);
    else openPlanFromHandle();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    handle.addEventListener(type, event => {
      if (handlePointer?.id === event.pointerId) {
        handlePointer = undefined;
        suppressHandleClick = false;
      }
    });
  }

  let timer, held = false;
  function cancel() { view.clearTimeout?.(timer); timer = undefined; }
  frame.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) cancel();
  }, {passive:true});
  frame.addEventListener('scroll', cancel, {passive:true});
  for (const [id, card] of buttons) {
    let x, y;
    card.setAttribute('aria-haspopup', 'dialog');
    card.setAttribute('title', '右クリック・長押しで「見たい」や視聴済みを設定');
    card.addEventListener('contextmenu', event => {
      event.preventDefault();
      cancel();
      if (!dialog.open) showMenu(id);
    });
    card.addEventListener('touchstart', event => {
      cancel();
      held = false;
      if (event.touches.length !== 1) return;
      x = event.touches[0].clientX;
      y = event.touches[0].clientY;
      timer = view.setTimeout(() => {
        held = true;
        showMenu(id);
      }, 500);
    }, {passive:true});
    card.addEventListener('touchmove', event => {
      const touch = event.touches[0];
      if (event.touches.length !== 1 || Math.hypot(touch.clientX - x, touch.clientY - y) > 10) cancel();
    }, {passive:true});
    card.addEventListener('touchend', event => {
      cancel();
      if (held && event.cancelable) event.preventDefault();
      held = false;
    }, {passive:false});
    card.addEventListener('touchcancel', cancel, {passive:true});
  }
  return {setWork, showList};
}
