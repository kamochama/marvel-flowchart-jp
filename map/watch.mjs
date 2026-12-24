const WATCHED = 'marvelJapanWatchedIds.v1';
const GOALS = 'marvelJapanMapGoals.v1';

// The regular map highlight intentionally stops at some bridges. A complete
// plan follows every incoming atlas edge, including branches outside this tab.
function planFor(works, target) {
  const ids = new Set([target]);
  for (const id of ids) for (const parent of works.get(id).before) ids.add(parent);
  return [...ids].map(id => works.get(id)).sort((a, b) =>
    a.stage - b.stage || (a.year ?? Infinity) - (b.year ?? Infinity) || a.id.localeCompare(b.id));
}

export function mountWatch({doc, shell, controls, frame, buttons, catalogue, element}) {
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
    for (const [id, card] of buttons) {
      card.setAttribute('data-watched', String(watched.has(id)));
      card.setAttribute('data-wanted', String(goals.has(id)));
      const states = [goals.has(id) && '見たい', watched.has(id) && '視聴済み', '右クリック・長押しで作品メニュー'];
      card.setAttribute('aria-description', states.filter(Boolean).join('、'));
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
      title();
    });
    function title() {
      button.textContent = goals.has(id) ? '★ 「見たい」から外す' : '☆ 「見たい」に追加';
    }
    title();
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
      row.setAttribute('data-watched', String(input.checked));
      changed?.();
    });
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
      row.append(action('watch-goal', works.get(id).title, () => showPlan(id)), remove);
      return row;
    });
    show('見たい作品', node('p', 'watch-hint', items.length
      ? '作品名を選ぶと予習リストを開きます。'
      : '地図の作品を右クリック、スマホでは長押しして「見たい」に追加できます。'), ...items);
  }
  function showPlan(id) {
    const plan = planFor(works, id);
    const goal = plan.pop();
    const counter = node('p', 'watch-progress');
    counter.setAttribute('aria-live', 'polite');
    function count() {
      counter.textContent = plan.length
        ? '予習 ' + plan.filter(w => watched.has(w.id)).length + ' / ' + plan.length + ' 作品を視聴済み'
        : '全作品地図で、この作品に入る矢印はありません。';
    }
    count();
    const rows = plan.map((work, i) => {
      const year = work.year ? '（' + work.year + '）' : '';
      const row = checkRow(work, (i + 1) + '. ' + work.title + year, count);
      row.setAttribute('data-plan-id', work.id);
      return row;
    });
    const last = checkRow(goal, 'ゴール　' + goal.title);
    last.setAttribute('data-plan-id', id);
    last.setAttribute('data-goal', 'true');
    show('予習リスト', node('h3', '', goal.title), saveButton(id), counter,
      node('p', 'watch-hint', '全作品地図の矢印をすべてさかのぼり、前の作品から順に並べています。出典確認中の接続や寄り道も含みます。'),
      ...rows, last, action('watch-back', '見たい作品の一覧へ', showList));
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
}
