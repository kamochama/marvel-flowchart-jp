const starters = [
  {fixedKey: 'iron', title: 'まずは1本', note: '発明家が自分の手でヒーローになる、MCUの出発点。',
    ids: ['iron-man-2008']},
  {fixedKey: 'assemble', title: 'アベンジャーズ結成まで', note: '別々の物語が初めて合流する瞬間を、フェーズ1の映画公開順で。',
    source: 'https://www.disneyplus.com/ja-jp/explore/articles/marvel-movies-in-order',
    ids: ['iron-man-2008', 'the-incredible-hulk-2008', 'iron-man-2-2010', 'thor-2011',
      'captain-america-the-first-avenger-2011', 'the-avengers-2012']},
  {fixedKey: 'raimi', title: 'スパイダーマン入門', note: '普通の高校生が力と責任に向き合う、サム・ライミ監督の3部作。',
    source: 'https://marvel.disney.co.jp/blog/maximum-guide/spider-man',
    ids: ['spider-man-2002', 'spider-man-2-2004', 'spider-man-3-2007']},
  {fixedKey: 'galaxy', title: '宇宙とコメディ', note: '懐かしい音楽に乗って、ガーディアンズの出会いから次の冒険まで。',
    ids: ['guardians-of-the-galaxy-2014', 'guardians-of-the-galaxy-vol-2-2017']},
  {fixedKey: 'ant', title: '気軽に楽しむヒーロー映画', note: '小さくなるスーツで大仕事に挑む、アントマンの痛快な泥棒劇。',
    ids: ['ant-man-2015']},
];

// Editorial viewing orders. Only the existing graph determines which lines light up.
const compact = [
  {fixedKey: 'finale', title: 'エンドゲームへ最短の2本', note: 'インフィニティ・ウォーから続く決戦を一気に。人物の出会いや過去は省きます。',
    ids: ['avengers-infinity-war-2018', 'avengers-endgame-2019']},
  {fixedKey: 'prep', title: 'ドゥームズデイの予習', note: 'ソーと2つのチームに絞った映画3本。X-MENの背景は別コースで追えます。',
    ids: ['thor-love-and-thunder-2022', 'thunderbolts-new-avengers-2025', 'the-fantastic-four-first-steps-2025'],
    goal: 'avengers-doomsday-2026-12-18'},
  {fixedKey: 'mutants', title: 'X-MENの新旧世代を追う', note: '旧三部作から若き日の仲間たちへ。単独作は「SAMURAI」に絞り、新旧が交わる「フューチャー＆パスト」まで。',
    ids: ['x-men-2000', 'x2-x-men-united-2003', 'x-men-the-last-stand-2006',
      'x-men-first-class-2011', 'the-wolverine-2013', 'x-men-days-of-future-past-2014']},
  {fixedKey: 'worlds', title: 'マルチバースを読み解く', note: 'エンドゲームを見た方へ。ワンダとロキを軸に、別世界と時間の分岐を追うドラマ3シーズンと映画3本。',
    ids: ['wandavision-2021', 'loki-s1-2021', 'spider-man-no-way-home-2021',
      'doctor-strange-in-the-multiverse-of-madness-2022', 'loki-s2-2023', 'deadpool-wolverine-2024']},
  {fixedKey: 'team', title: '映画だけで追うアベンジャーズ', note: 'アイアンマンからチームの結成、対立、エンドゲームまで。ドラマや短編、ほかのヒーローの単独作は省きます。',
    ids: ['iron-man-2008', 'iron-man-2-2010', 'the-avengers-2012', 'avengers-age-of-ultron-2015',
      'captain-america-civil-war-2016', 'avengers-infinity-war-2018', 'avengers-endgame-2019']},
];

const LAST_ROUTE = 'marvelJapanLastRoute.v1';
const depthNames = ['お手軽', 'おすすめ', 'じっくり'];
const WATCHED = 'marvelJapanWatchedIds.v1';
const GOALS = 'marvelJapanMapGoals.v1';

export function normalizeSearch(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[ぁ-ゖ]/gu,
    ch => String.fromCodePoint(ch.codePointAt(0) + 96)).replace(/[^\p{L}\p{N}]/gu, '');
}

export function titleKeys(work) {
  return [work.title, work.english, ...work.aliases.split('|')].map(normalizeSearch);
}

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

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return (hours ? hours + '時間' : '') + (rest || !hours ? rest + '分' : '');
}

export function mountWatch({doc, shell, controls, frame, buttons, catalogue, element, steps, select, jumpToWork, endStarter, viewingRoutes = [], officialGuides = {}, openSearch, runtimes = {}, synopses = {}, mapWorks, browseLane, localEdges}) {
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
  const help = node('dialog', 'watch-dialog help-dialog');
  help.setAttribute('aria-label', '使い方');
  const helpHead = node('div', 'watch-head');
  helpHead.append(node('h2', '', '使い方'), action('help-close', '閉じる', () => help.close()));
  const helpBody = node('div', 'watch-body');
  help.append(helpHead, helpBody);
  const topics = [
    ['map', '地図でつながりを見る',
      '「視聴ガイド」では質問に答えながら作品を選べます。記録は「見たい」と「視聴済み」にすぐ反映されます。「最初から」で質問をやり直しても記録は残ります。',
      '久しぶりに見るなら、最後に見た作品を検索して「次の作品」を開きましょう。未視聴だけに絞って、気になる作品を☆で「見たい」に保存できます。',
      '気になる作品を選ぶと、そこまでの道が光ります。同じ作品をもう一度選ぶか、地図の余白を押すと解除できます。',
      'PCはドラッグで移動、ホイールで拡大・縮小。スマホは指で移動、2本指で拡大・縮小できます。迷ったら左上のメニューから「全体を見る」を押してください。'],
    ['starter', 'はじめての方へ',
      '「次に見る」、地図の点灯、視聴済みの変更でルートを記録します。全作品地図の「続きから見る」で、前回のコースと最初の未視聴作品を確認できます。',
      '「目的別」では見る本数を3段階で選べます。従来の固定コースは「短縮版」から開けます。視聴済みの記録は全コース共通です。',
      '地図の番号は見る順番、光る線は作品同士のつながりです。「G」は予習時間に含めないゴールです。'],
    ['plan', '予習リストと残り時間',
      '「完全版」はつながりをたどった全前史です。公式が予習作品を挙げている場合だけ「公式おすすめ」も表示します。どちらを見ても地図の光る線は変わりません。',
      '見たい作品を選び「予習リスト」を押すと、全作品地図で手前の矢印をたどった作品が並びます。紫の破線は公開前の仮接続です。',
      '見た作品にチェックすると残り時間が減ります。「次の候補」は完全版では前の作品を見終えた作品、公式おすすめでは掲載順で最初の未視聴作品です。',
      '「予習合計」はゴールを除いた全作品分。「ゴール込み」には本編も含みます。時間不明の作品は件数で示します。'],
    ['unseen', '空き時間で未視聴を探す',
      '「未視聴」で時間の上限を選び、「短い順」や「★ 見たい」と組み合わせます。地図で光らせると、条件に合う作品の位置がわかります。',
      '時間は1作品ごとの目安です。シリーズは全話分で、時間が不明な作品は上限を指定すると除かれます。点灯を消すには「未視聴」をもう一度開いて解除します。'],
    ['saved', '見たい作品と視聴済みを記録する',
      '作品を選んで「見たい」や「視聴済み」を押します。PCは右クリック、スマホは長押しでも操作できます。',
      '保存した作品は左上のメニューから「見たい・予習リスト」で開けます。記録はこのブラウザに保存され、他の端末には同期されません。'],
    ['scope', '系列地図と全作品の違い',
      '「地図を選ぶ」で系列を絞ると、ほかの系列とのつながりが一部省略されます。作品を選んで全作品地図で開くと、系列をまたぐ経路も確認できます。'],
    ['search', '作品・人物の検索と公開予定',
      '検索欄や虫眼鏡から作品名や人物名で探せます。人物検索は登場を確認できた作品が対象です。MCUの公開予定は「フェーズ・予定」で確認できます。'],
  ];
  function showHelp(topic) {
    const ordered = [...topics].sort(([a], [b]) => Number(b === topic) - Number(a === topic));
    const intro = [];
    if (topic === 'map') {
      intro.push(node('p', 'about-map', '見たい新作や、最後に見た作品から、次の一本を探せる相関図です。すべて見る必要はありません。'));
      if (!local) {
        intro.push(action('help-welcome', '最初の案内を開く', () => { help.close(); showWelcome(); }),
          action('help-tour', '地図で使い方を試す', () => { help.close(); beginTour(); }));
      } else {
        const guide = node('a', 'time-source', '全作品地図で使い方を試す →');
        guide.setAttribute('href', 'atlas.html?guide=tour');
        intro.push(guide);
      }
    }
    helpBody.replaceChildren(...intro, ...ordered.map(([id, label, ...paragraphs]) => {
      const section = node('details', 'help-' + id);
      section.open = id === topic;
      section.append(node('summary', '', label), ...paragraphs.map(text => node('p', '', text)));
      return section;
    }));
    help.showModal();
    helpBody.scrollTop = 0;
  }
  function helpButton(cls, getTopic) {
    const button = action(cls, '?', () => showHelp(getTopic()));
    button.setAttribute('aria-label', '使い方');
    button.setAttribute('title', '使い方');
    button.setAttribute('aria-haspopup', 'dialog');
    return button;
  }
  const context = helpButton('help-context', () => contextTopic);
  let contextTopic;
  head.append(heading, context, close);
  const content = node('div', 'watch-body');
  const notice = node('p', 'watch-notice');
  notice.setAttribute('aria-live', 'polite');
  dialog.append(head, notice, content);
  shell.append(dialog, help);
  controls.append(helpButton('help-open', () => 'map'));
  const list = action('watch-list', '', showList);
  let lighting = null;
  const keys = new Map(catalogue.map(work => [work.id, titleKeys(work)]));
  function matches(id, filter) {
    return (!filter.limit || runtimes[id]?.minutes <= filter.limit) &&
      (!filter.wanted || goals.has(id)) &&
      (!filter.query || keys.get(id).some(key => key.includes(filter.query)));
  }
  const unseen = action('unseen-open', '未視聴', showUnseen);
  unseen.setAttribute('aria-haspopup', 'dialog');
  controls.append(list);
  let current = null;
  const title = node('strong', 'step-title');
  const format = node('span', 'step-format');
  const headingRow = node('div', 'step-heading');
  const date = node('span', 'step-date');
  const metadata = node('div', 'step-meta');
  const series = browseLane ? action('step-lane', '', () => browseLane(current)) : node('span', 'step-lane');
  if (browseLane) series.setAttribute('aria-haspopup', 'dialog');
  function timeLabel(id) {
    const info = runtimes[id];
    return info ? (info.per_episode ? '約' : '') + duration(info.minutes) : '時間未確認';
  }
  function totalTime(items) {
    let minutes = 0, missing = 0;
    for (const work of items) {
      if (runtimes[work.id]) minutes += runtimes[work.id].minutes;
      else missing++;
    }
    if (!minutes) return missing ? '時間不明' + missing + '件' : '0分';
    return '約' + duration(minutes) + (missing ? '＋不明' + missing + '件' : '');
  }
  function sourceLink(url, label) {
    const link = node('a', 'time-source', label + ' ↗');
    link.setAttribute('href', url);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    return link;
  }
  const runtime = action('step-runtime', '', () => {
    const info = runtimes[current];
    if (!info) return;
    const [min, max] = info.per_episode || [];
    const method = !info.count ? '上映・配信時間' : '全' + info.count + '話' +
      (!min ? 'の合計' : min === max ? ' × ' + min + '分' : ' × 1話' + min + '〜' + max + '分の中間値で概算');
    const tv = info.source.startsWith('https://www.tvmaze.com/');
    show('視聴時間の目安', node('h3', '', works.get(current).title),
      node('p', '', method + '　' + timeLabel(current)),
      node('p', 'watch-hint', '配信サービスや編集版によって時間が異なる場合があります。'),
      sourceLink(info.source, tv ? '出典 TVmaze（各話の時間を合算）' : '出典を見る'),
      ...(tv ? [sourceLink('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0')] : []));
  });
  runtime.setAttribute('aria-haspopup', 'dialog');
  metadata.append(format, date, runtime, series);
  headingRow.append(metadata, title);
  const storyText = node('span', 'story-text');
  function disneyLink() {
    const link = node('a', 'disney-link', 'Disney+');
    link.append(node('span', 'disney-action', 'で見る'), node('span', 'external-mark', '↗'));
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    link.setAttribute('aria-label', 'Disney+の作品ページを新しいタブで開く');
    return link;
  }
  const disney = disneyLink();
  function setDisney(link, entity) {
    link.hidden = !entity;
    if (entity) link.setAttribute('href', 'https://www.disneyplus.com/ja-jp/browse/entity-' + entity);
    else link.removeAttribute('href');
  }
  const story = action('step-story', '', () => {
    if (current && synopses[current]) {
      const heading = node('h3', 'story-heading');
      if (format.textContent) heading.append(node('span', 'story-format', format.textContent));
      heading.append(node('span', '', works.get(current).title));
      show('あらすじ', heading, node('p', 'story-full', synopses[current]));
      if (!disney.hidden) {
        const link = disneyLink();
        link.setAttribute('href', disney.getAttribute('href'));
        content.append(link);
      }
    }
  });
  story.setAttribute('aria-haspopup', 'dialog');
  story.append(node('span', 'story-label', 'あらすじ'), storyText, node('span', 'story-open', '全文 ›'));
  const back = action('step-before', '', () => neighbours(false));
  const forward = action('step-after', '', () => neighbours(true));
  function direction(button, label, count) {
    button.replaceChildren(node('span', '', label), node('span', 'step-count', String(count)));
    button.setAttribute('aria-label', label + ' ' + count + '件');
    button.disabled = !count;
  }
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
  steps.append(headingRow, back, forward, planButton, want, watchedButton, handle, more, clear, story, disney);
  const after = new Map(catalogue.map(work => [work.id, []]));
  for (const work of catalogue) {
    for (const parent of parents(work)) after.get(parent).push(work.id);
  }
  const local = localEdges && new Set(localEdges.map(edge => edge.source_work_id + '>' + edge.target_work_id));
  const scope = node('div', 'scope-bar');
  const note = node('span', 'scope-caption', 'この作品の前後に省略なし');
  const missing = action('scope-missing', '', () => {
    const items = [node('h3', '', works.get(current).title),
      node('p', 'watch-hint', '作品を選ぶと全作品地図で開きます。')];
    for (const next of [false, true]) {
      const ids = omitted(current, next);
      if (!ids.length) continue;
      items.push(node('p', 'watch-hint', next ? 'この作品からつながる作品' : 'この作品につながる作品'));
      for (const id of ids) {
        const preview = next ? works.get(id).preview_before?.includes(current) : works.get(current).preview_before?.includes(id);
        const link = node('a', 'step-link', (preview ? '【仮接続】' : '') + works.get(id).title);
        link.append(node('span', 'scope-arrow', '→'));
        link.setAttribute('href', atlasLink(id));
        link.setAttribute('data-step-id', id);
        items.push(link);
      }
    }
    show('この地図で省略したつながり', ...items);
  });
  missing.setAttribute('aria-haspopup', 'dialog');
  const atlas = node('a', 'scope-atlas', '全作品で見る →');
  function atlasLink(id) {
    return 'atlas.html?work=' + encodeURIComponent(id) + '&focus=1';
  }
  function omitted(workId, next) {
    const ids = next ? after.get(workId) : parents(works.get(workId));
    return [...new Set(ids)].filter(id => !local.has(next ? workId + '>' + id : id + '>' + workId));
  }
  if (local) {
    scope.append(note, missing, atlas);
    steps.append(scope);
  }
  const saveControls = new Map();
  const watchedControls = new Map();
  function setWork(id, laneLabel, laneColor) {
    current = id;
    if (local) guideButton.setAttribute('href', 'atlas.html?guide=watch' + (id ? '&work=' + encodeURIComponent(id) : ''));
    if (tourStep) guideStep(id ? 2 : 1);
    series.textContent = laneLabel || '';
    series.hidden = !laneLabel;
    series.style.setProperty('--route', laneColor || '');
    const card = mapWorks.get(id);
    setDisney(disney, card?.disney_plus_id);
    format.textContent = card?.format_ja || '';
    format.hidden = !format.textContent;
    // Upcoming titles already carry the territory, year and release qualifier.
    date.textContent = card?.release_label === '公開予定' ? '' :
      [card?.year && card.year + '年', card?.release_label].filter(Boolean).join(' · ');
    date.hidden = !date.textContent;
    runtime.textContent = timeLabel(id);
    runtime.disabled = !runtimes[id];
    storyText.textContent = synopses[id] || '';
    story.hidden = !storyText.textContent;
    steps.hidden = !id;
    refreshSelection();
    if (!id) {
      return;
    }
    const work = works.get(id);
    if (local) {
      const prev = omitted(id, false).length, next = omitted(id, true).length;
      missing.hidden = !prev && !next;
      note.hidden = !missing.hidden;
      missing.textContent = 'この地図で省略　前' + prev + '件・次' + next + '件 ›';
      atlas.setAttribute('href', atlasLink(id));
      atlas.setAttribute('aria-label', work.title + 'を全作品地図で見る');
    }
    title.textContent = work.title;
    title.setAttribute('title', work.title);
    direction(back, '前の作品', parents(work).length);
    direction(forward, '次の作品', after.get(id).length);
  }
  function neighbours(next) {
    const work = works.get(current);
    const ids = next ? after.get(current) : parents(work);
    let onlyUnseen = false;
    const results = node('div', 'neighbour-results');
    const filter = action('neighbour-filter', '', () => {
      onlyUnseen = !onlyUnseen;
      render();
    });
    function choice(id) {
      const target = works.get(id);
      const preview = next ? target.preview_before?.includes(work.id) : work.preview_before?.includes(id);
      const release = mapWorks.get(id)?.release_label;
      const meta = [watched.has(id) && '✓ 視聴済み', preview && '仮接続',
        release && !target.title.includes(release) && release,
        target.year && !target.title.includes(target.year + '年') && target.year + '年',
        target.format_ja, timeLabel(id)].filter(Boolean);
      let link;
      if (buttons.has(id)) {
        link = action('step-link', '', () => {
          dialog.close();
          select(id);
          const card = buttons.get(id);
          card.focus?.({preventScroll:true});
          card.scrollIntoView?.({block:'nearest', inline:'center'});
        });
      } else {
        link = node('a', 'step-link');
        link.setAttribute('href', 'atlas.html?work=' + encodeURIComponent(id));
        meta.push('全作品地図で見る ↗');
      }
      link.setAttribute('data-step-id', id);
      link.append(node('strong', '', target.title), node('small', 'neighbour-meta', meta.join(' · ')));
      const row = node('div', 'neighbour-row');
      row.setAttribute('data-watched', String(watched.has(id)));
      const save = action('neighbour-save', '', () => {
        update(GOALS, id, !goals.has(id));
        syncStar();
      });
      function syncStar() {
        const wanted = goals.has(id);
        save.textContent = wanted ? '★' : '☆';
        save.setAttribute('aria-pressed', String(wanted));
        save.setAttribute('aria-label', '見たい　' + target.title);
        save.setAttribute('title', wanted ? '「見たい」から外す' : '「見たい」に追加');
      }
      syncStar();
      row.append(link, save);
      return row;
    }
    function render() {
      const unseen = ids.filter(id => !watched.has(id));
      filter.hidden = !onlyUnseen && unseen.length === ids.length;
      filter.textContent = onlyUnseen ? 'すべて表示（' + ids.length + '）' : '未視聴だけ表示（' + unseen.length + '）';
      const rows = (onlyUnseen ? unseen : ids).map(choice);
      results.replaceChildren(...(rows.length ? rows : [node('p', 'neighbour-empty', 'すべて視聴済みです。')]));
    }
    show(next ? 'この作品からつながる作品' : 'この作品につながる作品',
      node('h3', '', work.title), node('p', 'watch-hint', '全作品地図で矢印1本の距離にある作品です。☆で「見たい」に追加できます。'), filter, results);
    render();
    refreshDialog = render;
  }
  let refreshDialog = null;
  function show(title, ...items) {
    showWithHelp(null, title, ...items);
  }
  function showWithHelp(topic, title, ...items) {
    contextTopic = topic;
    context.hidden = !topic;
    refreshDialog = null;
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
  function readRoute() {
    if (local) return null;
    try {
      const saved = JSON.parse(view.localStorage.getItem(LAST_ROUTE) ?? 'null');
      if (typeof saved?.fixedKey === 'string') {
        return [...starters, ...compact].find(r => r.fixedKey === saved.fixedKey) || null;
      }
      const topic = viewingRoutes.find(t => t.key === saved?.key);
      if (topic && [0, 1, 2].includes(saved.level)) return playlist(topic, saved.level);
    } catch {
      // A stale or inaccessible preference must not block the map or watched list.
    }
    return null;
  }
  let lastRoute = readRoute();
  const resumeTitle = node('span', 'continue-title');
  const resumeCount = node('span', 'continue-count');
  const resumeNext = node('span', 'continue-next');
  const progress = node('progress', 'continue-progress');
  progress.setAttribute('aria-label', 'ルートの視聴状況');
  const resume = action('continue-route', '', continueRoute);
  resume.setAttribute('aria-haspopup', 'dialog');
  resume.append(node('strong', 'continue-label', '続きから見る ›'), resumeCount, resumeTitle, progress, resumeNext);
  const drawerResume = action('drawer-continue', '続きから見る', continueRoute);
  drawerResume.setAttribute('aria-haspopup', 'dialog');
  function continueRoute() {
    if (lastRoute && !resume.hidden) showStarter(lastRoute);
  }
  function refreshResume() {
    const remaining = lastRoute?.ids.filter(id => !watched.has(id));
    resume.hidden = drawerResume.hidden = !remaining?.length;
    if (resume.hidden) return;
    const total = lastRoute.ids.length;
    progress.max = total;
    progress.value = total - remaining.length;
    resumeCount.textContent = progress.value + ' / ' + total;
    resumeTitle.textContent = [lastRoute.title, lastRoute.levelName || (compact.includes(lastRoute) ? '短縮版' : '入門')].join(' ｜ ');
    resumeNext.textContent = '次は ' + works.get(remaining[0]).title;
    resume.title = resumeTitle.textContent + '　' + resumeNext.textContent;
    drawerResume.textContent = '続きから見る　' + resumeCount.textContent;
  }
  function remember(route) {
    lastRoute = route;
    refreshResume();
    const saved = route.topic ? {key: route.topic.key, level: route.level} : {fixedKey: route.fixedKey};
    try { view.localStorage.setItem(LAST_ROUTE, JSON.stringify(saved)); }
    catch {
      memoryOnly.add(LAST_ROUTE);
      notice.textContent = 'ルートの記録はこのページを開いている間だけ有効です。';
    }
  }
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
  function refreshSelection() {
    const wanted = Boolean(current && goals.has(current));
    const seen = Boolean(current && watched.has(current));
    want.textContent = wanted ? '★' : '☆';
    want.setAttribute('aria-pressed', String(wanted));
    want.setAttribute('aria-label', wanted ? '「見たい」から外す' : '「見たい」に追加');
    watchedButton.textContent = seen ? '✓' : '○';
    watchedButton.setAttribute('aria-pressed', String(seen));
    watchedButton.setAttribute('aria-label', seen ? '視聴済みを解除' : '視聴済みにする');
  }
  function refresh() {
    refreshSelection();
    refreshResume();
    unseen.setAttribute('data-active', String(Boolean(lighting)));
    unseen.setAttribute('aria-label', lighting ? '未視聴一覧・点灯中' : '未視聴一覧');
    list.textContent = '見たい・予習リスト (' + knownGoals().length + ')';
    for (const [id, card] of buttons) {
      card.setAttribute('data-unseen-light', String(Boolean(lighting && !watched.has(id) && matches(id, lighting))));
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
    if (!memoryOnly.has(LAST_ROUTE)) lastRoute = readRoute();
    goals = read(GOALS, goals);
    watched = read(WATCHED, watched);
    refresh();
    if (dialog.open && refreshDialog) refreshDialog();
    else if (dialog.open) showList();
  }
  view.addEventListener?.('pageshow', event => { if (event.persisted) reload(); });
  view.addEventListener?.('storage', event => {
    if (event.key === LAST_ROUTE) {
      lastRoute = readRoute();
      refreshResume();
    } else if (!event.key || [GOALS, WATCHED].includes(event.key)) reload();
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
  function checkRow(work, text, changed, why) {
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
    const label = node('span', '', text);
    if (why) {
      label.append(node('small', 'route-why', why));
      row.setAttribute('data-explained', 'true');
    }
    row.append(input, label, node('small', 'row-time', timeLabel(work.id)));
    return row;
  }
  function playlist(topic, level) {
    const steps = topic.steps.filter(([, minimum]) => minimum <= level);
    return {topic, level, levelName: depthNames[level], title: topic.title, goal: topic.goal,
      note: topic.notes[level], ids: steps.map(([id]) => id), reasons: steps.map(step => step[2])};
  }
  function showStarters(group = 'intro') {
    const tabs = node('div', 'starter-tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'コースの種類');
    const groups = {
      intro: ['入門', starters, '初めてなら、好きな雰囲気から1本選んでみましょう。'],
      purpose: ['目的別', viewingRoutes.map(topic => playlist(topic, 1)), 'おすすめの本数と時間を表示中。各テーマで「お手軽」「じっくり」に切り替えられます。'],
      compact: ['短縮版', compact, '以前の目的別ルートはこちら。決まった本数で要点を振り返れます。'],
    };
    let active;
    for (const [key, [name]] of Object.entries(groups)) {
      const button = action(key + '-tab', name, () => showStarters(key));
      button.setAttribute('aria-pressed', String(key === group));
      if (key === group) active = button;
      tabs.append(button);
    }
    const [, routes, hint] = groups[group];
    const choices = routes.map(route => {
      const items = route.ids.map(id => works.get(id));
      const choice = action('starter-choice', '', () => showStarter(route));
      const remaining = items.filter(w => !watched.has(w.id));
      choice.append(node('small', '', (route.source ? '公式の公開順' : '当サイトの提案') +
        ' · ' + items.length + '作品 · ' + totalTime(items)),
        node('strong', '', route.title), node('span', '', route.note),
        node('small', 'starter-progress', !remaining.length ? '✓ 視聴済み' : remaining.length < items.length
          ? '残り ' + totalTime(remaining) : '最初の作品　' + items[0].title));
      return choice;
    });
    showWithHelp('starter', '視聴ルート', tabs, node('p', 'watch-hint', hint), ...choices);
    active.focus?.({preventScroll: true});
    refreshDialog = () => showStarters(group);
  }
  function showStarter(route) {
    const items = route.ids.map(id => works.get(id));
    const left = node('strong', 'starter-left');
    left.setAttribute('aria-live', 'polite');
    const timing = node('div', 'watch-time');
    timing.append(left, node('span', 'starter-total', '合計 ' + totalTime(items)));
    const activate = () => {
      remember(route);
      dialog.close();
      lighting = null;
      select(null, route);
    };
    const next = action('starter-next', '', () => {
      const target = items.find(w => !watched.has(w.id));
      if (!target) return;
      remember(route);
      dialog.close();
      jumpToWork(target.id);
    });
    function count() {
      const target = items.find(w => !watched.has(w.id));
      left.textContent = target ? '残り ' + totalTime(items.filter(w => !watched.has(w.id))) : '✓ すべて視聴済み';
      next.hidden = !target;
      if (target) next.textContent = '次に見る　' + target.title + ' ›';
    }
    const changed = () => { remember(route); count(); };
    const rows = items.map((work, i) => checkRow(work, (i + 1) + '. ' + work.title, changed, route.reasons?.[i]));
    count();
    const light = action('starter-light', route.goal ? '地図で予習とゴールを光らせる' : '地図で' + items.length + '作品を光らせる', activate);
    const goal = route.goal ? [action('starter-goal', 'G　' + works.get(route.goal).title + '（本編は集計外） ›', () => {
      dialog.close();
      jumpToWork(route.goal);
    })] : [];
    const selector = node('div', 'route-depth');
    let currentLevel;
    if (route.topic) {
      selector.setAttribute('role', 'group');
      selector.setAttribute('aria-label', '視聴コースの長さ');
      depthNames.forEach((name, level) => {
        const option = playlist(route.topic, level);
        const button = action('depth-option', name, () => showStarter(option));
        button.setAttribute('aria-pressed', String(level === route.level));
        button.append(node('small', '', option.ids.length + '作品'),
          node('small', '', totalTime(option.ids.map(id => works.get(id)))));
        selector.append(button);
        if (level === route.level) currentLevel = button;
      });
    }
    showWithHelp('starter', route.title, ...(route.topic ? [selector] : []),
      node('p', 'watch-hint', route.note), timing, light, next,
      node('p', 'watch-hint', '見た作品にチェックすると予習リストにも反映されます。'), ...rows,
      ...goal,
      ...(route.source ? [sourceLink(route.source, '公式の公開順を見る')] : []),
      action('starter-back', 'ほかのルートを見る', () => showStarters(route.topic ? 'purpose' : compact.includes(route) ? 'compact' : 'intro')));
    currentLevel?.focus?.({preventScroll: true});
    refreshDialog = count;
  }
  function showMenu(id) {
    show(works.get(id).title, saveButton(id),
      action('watch-plan', '予習リストを見る', () => showPlan(id)),
      checkRow(works.get(id), '視聴済み'));
  }
  function showUnseen() {
    const tools = node('div', 'unseen-tools');
    const query = node('input', 'unseen-query');
    query.setAttribute('type', 'search');
    query.setAttribute('placeholder', '未視聴から作品名で検索');
    query.setAttribute('aria-label', '未視聴から作品名で検索');
    query.value = lighting?.text || '';
    let wanted = lighting?.wanted || false;
    const limit = node('select', 'unseen-limit');
    limit.setAttribute('aria-label', '1作品の視聴時間の上限');
    for (const minutes of [0, 15, 30, 60, 90, 120, 150, 180, 360, 720]) {
      const option = node('option', '', minutes ? duration(minutes) + '以内' : '時間指定なし');
      option.value = String(minutes);
      limit.append(option);
    }
    limit.value = String(lighting?.limit || 0);
    let shortest = lighting?.shortest || false;
    const short = action('unseen-short', '短い順', () => {
      shortest = !shortest;
      change();
    });
    const filter = () => ({text: query.value, query: normalizeSearch(query.value), wanted,
      limit: Number(limit.value), shortest});
    let nextLighting;
    const change = () => {
      content.scrollTop = 0;
      render();
    };
    query.addEventListener('input', change);
    limit.addEventListener('change', change);
    const star = action('unseen-wanted', '★ 見たい', () => {
      wanted = !wanted;
      change();
    });
    const reset = action('unseen-reset', '絞り込み解除', () => {
      query.value = '';
      wanted = false;
      limit.value = '0';
      shortest = false;
      change();
      query.focus?.();
    });
    const toggle = action('unseen-light', '', () => {
      if (nextLighting) endStarter();
      lighting = nextLighting;
      refresh();
      dialog.close();
    });
    const progress = node('p', 'watch-progress');
    progress.setAttribute('aria-live', 'polite');
    tools.append(query, star, limit, short, progress, reset, toggle);
    const hint = node('p', 'watch-hint');
    const results = node('div', 'unseen-results');
    const ordered = [...mapWorks.values()].sort((a, b) =>
      (a.year ?? Infinity) - (b.year ?? Infinity) || a.title_ja.localeCompare(b.title_ja, 'ja'));
    const year = new Date().getFullYear();
    const pending = w => !w.year || w.release_label === '公開予定' || w.release_label === '日程確認中' || w.year > year;
    function render() {
      const all = ordered.filter(w => !watched.has(w.work_id));
      const filters = filter();
      const remaining = all.filter(w => matches(w.work_id, filters));
      star.setAttribute('aria-pressed', String(wanted));
      short.setAttribute('aria-pressed', String(shortest));
      if (shortest) {
        const minutes = work => runtimes[work.work_id]?.minutes ?? Infinity;
        remaining.sort((a, b) => minutes(a) - minutes(b));
      }
      hint.textContent = (filters.limit
        ? '1作品ごとの目安です。シリーズは全話の合計で、時間未確認の作品は除きます。'
        : '作品を選ぶと地図で開きます。公開予定も件数に含みます。')
        + (current ? '選択中は緑の下線で未視聴を示します。' : '');
      reset.hidden = !wanted && !query.value && !filters.limit && !shortest;
      progress.textContent = reset.hidden
        ? (local ? 'この系列' : '全作品') + '　未視聴 ' + all.length + ' / ' + ordered.length + '作品'
        : '未視聴' + all.length + '件中 ' + remaining.length + '件';
      const applied = lighting && lighting.query === filters.query && lighting.wanted === wanted
        && lighting.limit === filters.limit;
      const turnOff = applied || (lighting && !remaining.length);
      nextLighting = turnOff ? null : filters;
      toggle.textContent = turnOff ? '未視聴の点灯を解除' : remaining.length + '作品を地図で光らせる';
      toggle.disabled = !remaining.length && !lighting;
      const rows = [];
      for (const later of [false, true]) {
        const group = remaining.filter(w => pending(w) === later);
        if (later && group.length) rows.push(node('h3', 'unseen-later', '公開・配信予定／日程未定'));
        for (const work of group) {
          const id = work.work_id;
          const row = action('unseen-work', '', () => {
            dialog.close();
            jumpToWork(id);
          });
          row.setAttribute('data-unseen-id', id);
          row.append(node('span', 'lane-meta', [work.year && work.year + '年', work.format_ja,
            work.release_label, timeLabel(id), goals.has(id) && '★ 見たい'].filter(Boolean).join(' · ')),
            node('strong', '', work.title_ja));
          rows.push(row);
        }
      }
      if (!rows.length) rows.push(node('p', 'watch-hint', all.length
        ? '条件に合う未視聴作品がありません。' : 'この地図の作品はすべて視聴済みです。'));
      results.replaceChildren(...rows);
    }
    render();
    showWithHelp('unseen', '未視聴の作品', tools, hint, results);
    refreshDialog = render;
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
    showWithHelp('saved', '見たい作品', node('p', 'watch-hint', items.length
      ? '作品名を選ぶと予習リストを開きます。'
      : '地図の作品を右クリック、スマホでは長押しして「見たい」に追加できます。'), ...items);
  }
  function showPlan(id) {
    const full = planFor(works, id);
    const completeGoal = full.at(-1);
    const completePlan = full.slice(0, -1);
    const regular = ancestors(works, id, work => work.before);
    const guide = officialGuides[id];
    const guideIds = Array.isArray(guide?.ids) ? guide.ids : [];
    const hasOfficial = typeof guide?.url === 'string' && guide.url &&
      guideIds.some(guideId => typeof guideId === 'string' && works.has(guideId));
    const officialIds = [...new Set(guideIds)].filter(guideId => guideId !== id && works.has(guideId));
    let planMode = 'complete';
    const tabs = hasOfficial ? node('div', 'plan-tabs') : null;
    if (tabs) {
      tabs.setAttribute('role', 'group');
      tabs.setAttribute('aria-label', '予習リストの種類');
      for (const [key, label] of [['complete', '完全版'], ['official', '公式おすすめ']]) {
        const tab = action('plan-tab', label, () => {
          planMode = key;
          render();
          tab.focus?.({preventScroll: true});
        });
        tab.setAttribute('data-plan-mode', key);
        tabs.append(tab);
      }
    }
    function render() {
      const plan = planMode === 'official'
        ? officialIds.map(guideId => works.get(guideId))
        : completePlan;
      const goal = planMode === 'official' ? works.get(id) : completeGoal;
      const counter = node('p', 'watch-progress');
      counter.setAttribute('aria-live', 'polite');
      const meter = node('progress', 'watch-meter');
      meter.setAttribute('aria-label', '予習の進み具合');
      const timing = node('div', 'watch-time');
      const left = node('strong', 'watch-left');
      left.setAttribute('aria-live', 'polite');
      if (plan.length) timing.append(left, node('span', 'watch-total', '予習合計 ' + totalTime(plan)));
      timing.append(node('span', 'watch-inclusive', (plan.length ? 'ゴール込み ' : '本編 ') + totalTime([...plan, goal])));
      meter.max = plan.length || 1;
      meter.hidden = !plan.length;
      const filters = node('div', 'plan-filters');
      filters.setAttribute('role', 'group');
      filters.setAttribute('aria-label', '予習作品の絞り込み');
      filters.hidden = !plan.length;
      const hint = node('p', 'plan-hint');
      let mode = 'all';
      const choices = [['all', 'すべて'], ['unseen', '未視聴'], ['ready', '次の候補']].map(([key, label]) => {
        const button = action('plan-' + key, label, () => {
          mode = key;
          count();
          if (content.scrollTop > 0 && filters.getBoundingClientRect().top <= content.getBoundingClientRect().top + 1) {
            (hint.hidden ? rows[0] : hint).scrollIntoView({block:'start', container:'nearest'});
          }
        });
        filters.append(button);
        return {button, key, label};
      });
      const links = node('div', 'plan-links');
      const map = node('a', 'plan-map', '地図で見る ↗');
      map.setAttribute('target', '_blank');
      map.setAttribute('rel', 'noopener noreferrer');
      const stream = disneyLink();
      links.append(map, stream);
      const next = action('watch-next', '', () => {
        const index = plan.findIndex(work => !watched.has(work.id));
        const row = index < 0 ? last : rows[index];
        row.scrollIntoView?.({block:'center', container:'nearest'});
        row.querySelector?.('input')?.focus({preventScroll:true});
      });
      let rows = [];
      let last;
      function count() {
        const ready = new Set();
        if (planMode === 'official') {
          const firstOfficial = plan.find(work => !watched.has(work.id));
          if (firstOfficial) ready.add(firstOfficial.id);
        } else {
          // The complete plan is in dependency order. A watched sequel cannot fill an earlier gap.
          const complete = new Set();
          for (const work of plan) {
            if (!parents(work).every(parent => complete.has(parent))) continue;
            if (watched.has(work.id)) complete.add(work.id);
            else ready.add(work.id);
          }
        }
        const unseen = plan.filter(work => !watched.has(work.id));
        const first = unseen[0];
        left.textContent = '残り ' + totalTime(unseen);
        meter.value = plan.length - unseen.length;
        counter.textContent = plan.length
          ? '予習 ' + meter.value + ' / ' + plan.length + ' 作品を視聴済み'
          : '全作品地図で、この作品に入る矢印はありません。';
        const target = first || goal;
        const preview = planMode === 'complete' && first && !regular.has(first.id) ? '【仮接続】' : '';
        next.textContent = first ? '次の未視聴　' + preview + first.title
          : (plan.length ? '予習完了　' : 'ゴール　') + goal.title;
        map.setAttribute('href', 'atlas.html?work=' + encodeURIComponent(target.id));
        map.setAttribute('aria-label', target.title + 'を全作品地図で開く（別タブ）');
        setDisney(stream, target.disney_plus_id);
        stream.setAttribute('aria-label', target.title + 'をDisney+で開く（別タブ）');
        const totals = {all: plan.length, unseen: unseen.length, ready: ready.size};
        for (const {button, key, label} of choices) {
          button.textContent = label + ' ' + totals[key];
          button.setAttribute('aria-pressed', String(key === mode));
        }
        hint.hidden = mode === 'all' || !plan.length;
        hint.textContent = !first ? '予習は完了です。' : mode === 'ready'
          ? (planMode === 'official' ? '公式の掲載順で最初の未視聴作品です。' : '前の作品がないか、そこまでの予習が済んだ未視聴作品です。')
          : '視聴済みの予習作品を隠しています。';
        const focused = doc.activeElement?.closest?.('[data-plan-id]');
        for (const row of rows) {
          const key = row.getAttribute('data-plan-id');
          row.setAttribute('data-next', String(key === first?.id));
          row.hidden = mode === 'ready' ? !ready.has(key) : mode === 'unseen' && watched.has(key);
        }
        if (focused?.hidden) {
          const following = rows.slice(rows.indexOf(focused) + 1).find(row => !row.hidden);
          (following || rows.find(row => !row.hidden) || last).querySelector('input').focus();
        }
      }
      rows = plan.map((work, i) => {
        const year = work.year ? '（' + work.year + '）' : '';
        const prefix = planMode === 'complete' && !regular.has(work.id) ? '【仮接続】' : '';
        const row = checkRow(work, (i + 1) + '. ' + prefix + work.title + year, count);
        row.setAttribute('data-plan-id', work.id);
        return row;
      });
      last = checkRow(goal, 'ゴール　' + goal.title);
      last.setAttribute('data-plan-id', id);
      last.setAttribute('data-goal', 'true');
      count();
      const spotlight = node('div', 'plan-spotlight');
      spotlight.append(next, links);
      const items = [node('h3', '', goal.title), ...(tabs ? [tabs] : []), saveButton(id), counter, meter, timing, spotlight];
      if (planMode === 'official') {
        const source = sourceLink(guide.url, guide.title || '公式出典を見る');
        source.className = 'plan-source time-source';
        items.push(source);
      }
      items.push(
        node('p', 'watch-hint', planMode === 'official'
          ? '公式記事の掲載順です。すべて見る必要はありません。地図の点灯は変わりません。'
          : goal.preview_before
            ? '公開前の仮プランです。仮接続の作品とその前の作品は予習候補で、物語のつながりは未確認です。'
            : '全作品地図の矢印をすべてさかのぼり、前の作品から順に並べています。出典確認中の接続や寄り道も含みます。'),
        filters, hint, ...rows, last, action('watch-back', '見たい作品の一覧へ', showList));
      showWithHelp('plan', '予習リスト', ...items);
      refreshDialog = count;
      if (tabs) {
        for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.getAttribute('data-plan-mode') === planMode));
      }
    }
    render();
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
  const hasOmissions = local && [...buttons.keys()].some(id => omitted(id, false).length || omitted(id, true).length);
  // Only explicit card actions update the shared lists. Navigation never writes.
  let guideScreen;
  const guideButton = local ? node('a', 'guide-open', '視聴ガイド')
    : action('guide-open', '視聴ガイド', openGuide);
  if (local) {
    guideButton.setAttribute('aria-label', '全作品地図で視聴ガイドを開く');
  } else guideButton.setAttribute('aria-haspopup', 'dialog');
  controls.append(guideButton);

  function openGuide() {
    guideStep(0);
    if (guideScreen) return guideScreen();
    const stack = [];
    const decisions = new Map();
    const doom = 'avengers-doomsday-2026-12-18';

    function go(screen) {
      if (guideScreen) stack.push(guideScreen);
      guideScreen = screen;
      screen();
    }
    function restart() {
      guideScreen = null;
      openGuide();
    }
    function page(...items) {
      const nav = node('div', 'guide-nav');
      if (stack.length) nav.append(action('guide-back', '← 戻る', () => {
        guideScreen = stack.pop();
        guideScreen();
      }));
      if (stack.length) nav.append(action('guide-restart', '最初から', restart));
      const panel = node('section', 'guide-panel');
      panel.append(...(stack.length ? [nav] : []), ...items);
      show('視聴ガイド', panel);
      refreshDialog = guideScreen;
      const title = panel.querySelector?.('h3');
      title?.setAttribute('tabindex', '-1');
      title?.focus?.({preventScroll:true});
    }
    function question(title, yes, no, extra = []) {
      const answers = node('div', 'guide-answers');
      answers.append(action('guide-yes', 'はい', yes), action('guide-no', 'いいえ', no));
      page(node('h3', '', title), answers, ...extra);
    }
    function listButton() {
      return action('guide-summary', '選んだ作品を確認', () => go(summary));
    }
    function totals() {
      const picked = [...decisions.keys()].filter(id => goals.has(id)).map(id => works.get(id));
      const seen = [...decisions.keys()].filter(id => watched.has(id)).length;
      return node('p', 'guide-totals', '今回の記録　視聴済み ' + seen + ' ／ 見たい ' +
        picked.length + '　' + totalTime(picked));
    }
    function summary() {
      const rows = [];
      for (const id of decisions.keys()) {
        if (!goals.has(id) && !watched.has(id)) continue;
        const status = [watched.has(id) && '✓ 視聴済み', goals.has(id) && '★ 見たい'].filter(Boolean);
        const row = action('guide-review', works.get(id).title, () => go(() =>
          card(id, '登録の変更', () => { guideScreen = stack.pop(); guideScreen(); }, null, true)));
        row.append(node('small', '', status.join(' ・ ') + '　' + timeLabel(id)));
        rows.push(row);
      }
      page(node('h3', '', '今回選んだ作品'), totals(),
        node('p', 'watch-hint', rows.length ? '作品を選ぶと登録を修正できます。時間は再視聴を含む「見たい」の合計です。'
          : 'まだ登録はありません。「戻る」で作品を選べます。'), ...rows,
        action('guide-list', '見たい・予習リストを開く', showList));
    }
    function card(id, reason, next, source, editing = false) {
      const work = works.get(id);
      const box = node('div', 'guide-card');
      box.setAttribute('data-guide-id', id);
      const state = [watched.has(id) && '✓ 視聴済み', goals.has(id) && '★ 見たい'].filter(Boolean);
      box.append(node('p', 'guide-reason', reason), node('h3', '', work.title),
        node('p', 'guide-meta', [work.format_ja, work.year && work.year + '年', timeLabel(id), ...state].filter(Boolean).join(' · ')),
        node('p', 'guide-story', synopses[id]));
      const links = node('div', 'guide-links');
      links.append(action('guide-map', '地図で見る', () => {
        dialog.close();
        jumpToWork(id);
      }));
      if (work.disney_plus_id) {
        const link = disneyLink();
        setDisney(link, work.disney_plus_id);
        links.append(link);
      }
      function record(seen, want) {
        if (!decisions.has(id)) decisions.set(id, [watched.has(id), goals.has(id)]);
        if (seen !== watched.has(id)) update(WATCHED, id, seen);
        if (want !== goals.has(id)) update(GOALS, id, want);
        next();
      }
      const choices = node('div', 'guide-answers');
      const [wasSeen, wasWanted] = decisions.get(id) || [watched.has(id), goals.has(id)];
      choices.append(action('guide-seen', '✓ 見たことがある', () => record(true, wasWanted)),
        action('guide-want', '☆ 見たい', () => record(wasSeen, true)),
        action('guide-rewatch', 'もう一度見たい', () => record(true, true)),
        action('guide-skip', '変更せず次へ', next));
      if (decisions.has(id)) choices.append(action('guide-undo', 'この作品を登録前に戻す', () => {
        const [seen, want] = decisions.get(id);
        decisions.delete(id);
        if (seen !== watched.has(id)) update(WATCHED, id, seen);
        if (want !== goals.has(id)) update(GOALS, id, want);
        next();
      }));
      const references = [];
      if (source) {
        const link = sourceLink(source.url, source.title);
        link.className = 'guide-source';
        references.push(link);
      }
      page(box, choices, totals(), links, ...references,
        node('p', 'watch-hint', '選ぶと保存して次へ進みます。「もう一度見たい」は両方に登録します。以前の記録は残ります。'),
        ...(editing ? [] : [listButton()]));
    }
    function recommend(ids, reason, source) {
      let index = 0;
      function advance() {
        while (index < ids.length && watched.has(ids[index])) index++;
        if (index === ids.length) return go(summary);
        const id = ids[index++];
        const step = index;
        go(() => card(id, reason + '　' + step + '／' + ids.length, () => {
          index = step;
          advance();
        }, source));
      }
      advance();
    }
    function prep(id) {
      const workTitle = works.get(id).title;
      const source = officialGuides[id];
      const ids = source?.ids || planFor(works, id).filter(w => w.id !== id).map(w => w.id);
      const reason = source ? '公式おすすめ' : '全作品地図からの予習候補';
      go(() => card(id, '見たい作品の確認', () => recommend(ids, reason + ' · ' + workTitle, source)));
    }
    function search(returning) {
      const input = node('input', 'guide-query');
      const label = returning ? '最後に見た作品は？' : '見たい作品は？';
      input.setAttribute('type', 'search');
      input.setAttribute('aria-label', label);
      input.setAttribute('placeholder', '作品名で検索');
      const matches = node('div', 'guide-matches');
      function render() {
        const query = normalizeSearch(input.value || '');
        const results = catalogue.filter(w => keys.get(w.id).some(k => k.includes(query)));
        const rows = results.map(w => action('guide-result', w.title, () => {
          if (!returning) return prep(w.id);
          const ids = after.get(w.id);
          go(() => card(w.id, '最後に見た作品', () => recommend(ids, 'この作品から直接つながる作品')));
        }));
        matches.replaceChildren(...(rows.length ? rows : [node('p', 'watch-hint', '該当する作品がありません。')]));
      }
      input.addEventListener('input', render);
      render();
      page(node('h3', '', label), input, matches);
    }
    function beginner() {
      question('アベンジャーズに興味がありますか？',
        () => recommend(starters.find(r => r.fixedKey === 'assemble').ids, 'アベンジャーズ結成まで'),
        () => go(() => page(node('h3', '', 'どの作品から試してみますか？'),
          ...starters.filter(route => route.fixedKey !== 'assemble').map(route =>
            action('guide-route', route.title + '　›　' + works.get(route.ids[0]).title,
              () => recommend(route.ids, route.note))))));
    }
    function returning() {
      question('以前にマーベル作品を見たことがありますか？',
        () => go(() => search(true)), () => go(beginner),
        [action('guide-unsure', '覚えていないので入門から', () => go(beginner))]);
    }
    function target() {
      question('ほかに見たい作品が決まっていますか？',
        () => go(() => search(false)), () => go(returning));
    }
    go(() => question('『ドゥームズデイ』を見たいですか？',
      () => prep(doom), () => go(target), [
        ...(current && current !== doom ? [action('guide-current', '『' + works.get(current).title + '』を予習する', () => prep(current))] : []),
        node('p', 'watch-hint', '質問に答えて、気になる作品だけを保存できます。途中で閉じても記録は残ります。'),
      ]));
  }

  const seenIntro = 'marvelJapanWelcome.v1';
  let tourStep = 0;
  const welcomeBox = node('dialog', 'watch-dialog welcome');
  welcomeBox.setAttribute('aria-labelledby', 'welcome-title');
  const welcomeTitle = node('h2', '', 'どこから見よう？');
  welcomeTitle.setAttribute('id', 'welcome-title');
  const welcomeBody = node('div', 'watch-body');
  const rememberIntro = () => {
    try { view.localStorage.setItem(seenIntro, '1'); } catch { /* Navigation still works. */ }
  };
  function choice(cls, label, hint, run) {
    const button = action(cls, '', () => {
      rememberIntro();
      welcomeBox.close();
      run?.();
    });
    const text = node('span', '', label);
    if (hint) text.append(node('small', '', hint));
    button.append(text, node('span', 'welcome-arrow', '›'));
    return button;
  }
  function showWelcome() {
    guideStep(0);
    welcomeBox.showModal();
    welcomeBody.scrollTop = 0;
  }
  function welcome(params) {
    if (params.get('guide') === 'watch') { rememberIntro(); openGuide(); return; }
    if (params.has('work') || params.has('focus')) return;
    if (params.get('guide') === 'tour') { rememberIntro(); beginTour(); return; }
    if (params.has('guide')) return;
    try {
      if ([seenIntro, WATCHED, GOALS, LAST_ROUTE].some(key => view.localStorage.getItem(key))) return;
    } catch { return; }
    showWelcome();
  }
  const coach = node('aside', 'map-tour');
  coach.hidden = true;
  const message = node('div', 'tour-copy');
  message.setAttribute('aria-live', 'polite');
  const nextStep = action('tour-next', '', () => {
    if (tourStep === 1) {
      jumpToWork('iron-man-2-2010');
      // Let the compact tour layout settle before framing the example pair.
      view.requestAnimationFrame?.(() => {
        if (tourStep !== 2 || current !== 'iron-man-2-2010' || frame.clientWidth > 680) return;
        const card = buttons.get(current).getBoundingClientRect();
        frame.scrollTop += card.bottom - frame.getBoundingClientRect().bottom + 32;
      });
    }
    else if (tourStep === 3) planButton.click();
    else guideStep(tourStep === 5 ? 0 : tourStep + 1);
  });
  const exit = action('tour-exit', '終了', () => guideStep(0));
  const instructions = [
    ['作品を選ぶ', '地図の気になる作品を押すか、例で試してみましょう。', 'アイアンマン2で試す'],
    ['光る線をたどる', '矢印を逆にたどると、前の作品がわかります。', '次へ'],
    ['予習リストを開く', '見る順番と残り時間を確認したら、リストを閉じてください。', 'リストを開く'],
    ['見た作品を記録', '見終えていたら「視聴済み」を押します。予習の残り時間にも反映されます。', '次へ'],
    ['あとで見る作品を保存', '「☆ 見たい」に追加すると、メニューの「見たい・予習リスト」から開けます。', '完了'],
  ];
  function guideStep(step) {
    tourStep = step;
    coach.hidden = !step;
    if (!step) {
      shell.removeAttribute('data-tour');
      if (coach.contains?.(doc.activeElement)) (buttons.get(current) || frame).focus?.({preventScroll:true});
      return;
    }
    shell.setAttribute('data-tour', step);
    const [label, note, next] = instructions[step - 1];
    message.replaceChildren(node('strong', '', step + ' / 5　' + label), node('span', '', note));
    nextStep.textContent = next;
  }
  function beginTour() {
    guideStep(current ? 2 : 1);
    nextStep.focus?.({preventScroll:true});
  }
  if (!local) {
    welcomeBody.append(node('span', 'welcome-kicker', 'MARVEL STORY MAP'), welcomeTitle,
      node('p', '', '久しぶりでも、初めてでも。作品同士のつながりをたどって、次に見る一本を探せる地図です。'),
      choice('welcome-search', '作品名や人物名で探す', '最後に見た作品の続きや、新作の予習を探す', openSearch),
      choice('welcome-guide', '視聴ガイドで選ぶ', '質問に答えて、見たい作品を記録する', openGuide),
      choice('welcome-starters', '何から見ればいい？', '興味に合わせて入門ルートを選ぶ', () => showStarters()),
      choice('welcome-map', '相関図を眺めたい', '全作品の地図を自由に探索する'),
      choice('welcome-tour', '使い方を試す', '', beginTour));
    welcomeBox.append(welcomeBody);
    welcomeBox.addEventListener('cancel', rememberIntro);
    coach.append(message, nextStep, exit);
    shell.append(welcomeBox, coach);
    shell.addEventListener('keydown', event => {
      if (tourStep && event.key === 'Escape' && !shell.querySelector('dialog[open]')) guideStep(0);
    });
    planButton.addEventListener('click', () => {
      if (tourStep) dialog.addEventListener('close', () => {
        if (tourStep) guideStep(current ? 4 : 1);
      }, {once:true});
    });
    watchedButton.addEventListener('click', () => { if (tourStep === 4) guideStep(5); });
    want.addEventListener('click', () => { if (tourStep === 5) guideStep(0); });
  }
  return {setWork, showList, showHelp, welcome: local ? null : welcome, resume, drawerResume, showStarters: local ? null : showStarters, showStarter, hasOmissions, unseen};
}
