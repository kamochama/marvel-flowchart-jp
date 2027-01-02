import { createRouteResolver } from './route.mjs?v=2d3cf03a9bbf';
import { mountWatch, normalizeSearch as normalize, titleKeys } from './watch.mjs?v=2d3cf03a9bbf';

const SVG = 'http://www.w3.org/2000/svg';
// Key the overview palette by series so inserting a lane cannot recolour the others.
const atlasColors = {
  legacy: '#b9a3ed', animated: '#f494c1', mutants: '#f8cd62', fox: '#56dbaf',
  pool: '#ff7696', tva: '#ffa56b', shorts: '#a7c4df', thor: '#67caff',
  steve: '#9bafff', team: '#ff5668', wakanda: '#d4a0ff', ant: '#ff927e',
  guardians: '#42d6cf', cosmic: '#a695ff', peter: '#ffb65c', spider: '#ff7f9c',
  sony: '#7db3ff', devil: '#ed91ab', defenders: '#a2d882',
};
const kinds = {
  callback: '旧作の役で再登場', preview: '仮接続',
  sequel: '同じ系列の続編', crossover: '別の世界からの合流', character_context: '人物の共有',
  assembly: '登場人物の合流', story: '物語のつながり', series: 'シリーズをたどる',
  lore: '世界設定の背景', character_link: '人物をたどる',
  bridge: 'マルチバースの接点', spinoff: 'スピンオフ',
  side_story: '視聴の寄り道',
};

function mapLayout(graph) {
  const incoming = new Map(graph.works.map(work => [work.work_id, []]));
  const outgoing = new Map(graph.works.map(work => [work.work_id, []]));
  for (const edge of graph.edges) {
    incoming.get(edge.target_work_id).push(edge.source_work_id);
    outgoing.get(edge.source_work_id).push(edge.target_work_id);
  }
  if (graph.stages) {
    const ranks = new Map(Object.entries(graph.stages));
    return { ranks, incoming, outgoing, last: Math.max(...ranks.values()) };
  }
  const ranks = new Map();
  const visiting = new Set();
  function rank(id) {
    if (visiting.has(id)) throw new Error('layout cycle: ' + id);
    if (!ranks.has(id)) {
      visiting.add(id);
      ranks.set(id, 1 + Math.max(0, ...incoming.get(id).map(rank)));
      visiting.delete(id);
    }
    return ranks.get(id);
  }
  for (const work of graph.works) rank(work.work_id);
  // Keep a terminal side story out of a longer sibling's approach to a junction.
  for (const [id, next] of outgoing) {
    if (!next.length && incoming.get(id).length === 1) {
      const siblings = outgoing.get(incoming.get(id)[0]);
      ranks.set(id, Math.max(...siblings.map(rank)));
    }
  }
  // Work backwards so a short branch lines up just before its first meeting.
  // A placement change must never add a connection or change the route.
  for (const id of [...ranks.keys()].reverse()) {
    const next = outgoing.get(id);
    if (next.length) ranks.set(id, Math.min(...next.map(rank)) - 1);
  }
  // Independent films in one lane can feed the same junction. Give each a
  // slot and move downstream cards with it, without adding story edges.
  const laneOf = new Map(graph.lanes.flatMap(lane => lane.work_ids.map(id => [id, lane.lane_id])));
  const occupied = new Map();
  for (const id of [...ranks.keys()].sort((a, b) => rank(a) - rank(b))) {
    const lane = laneOf.get(id);
    const slot = Math.max(rank(id), (occupied.get(lane) || 0) + 1, ...incoming.get(id).map(prev => rank(prev) + 1));
    ranks.set(id, slot);
    occupied.set(lane, slot);
  }
  return { ranks, incoming, outgoing, last: Math.max(...ranks.values()) };
}

function isProvisional(relation) {
  return relation.fact_refs.some(fact => (fact.fact_table === 'work_relations.csv' || relation.kind === 'character_link')
    && fact.verification_status === 'legacy_seed');
}

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function routeCurve(from, to, bendStart, bendEnd) {
  return [from, [bendStart, from[1]], [bendEnd, to[1]], to];
}

function clearsCards(curve, cards) {
  const [a, b, c, d] = curve;
  // A cubic stays within its control points' bounding box. Keep a small
  // margin for rounding at the boundaries of horizontal/vertical segments.
  const left = Math.min(a[0], b[0], c[0], d[0]) - 1e-6;
  const right = Math.max(a[0], b[0], c[0], d[0]) + 1e-6;
  const top = Math.min(a[1], b[1], c[1], d[1]) - 1e-6;
  const bottom = Math.max(a[1], b[1], c[1], d[1]) + 1e-6;
  const nearby = cards.filter(box => box.right >= left && box.left <= right &&
    box.bottom >= top && box.top <= bottom);
  if (!nearby.length) return true;
  for (let i = 1; i < 100; i++) {
    const t = i / 100;
    const u = 1 - t;
    const at = axis => u ** 3 * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t ** 3 * d[axis];
    const x = at(0), y = at(1);
    if (nearby.some(box => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)) return false;
  }
  return true;
}

// The marker extends from the end of the line towards the card.
const arrowLength = 10;
function edgePath(source, target, board, vertical, fraction, obstacles, usedTracks) {
  const gap = 5;
  // Route in one coordinate system, then rotate axes for the vertical view.
  const from = vertical ? [source.bottom + gap, source.left + source.width / 2]
    : [source.right + gap, source.top + source.height / 2];
  const to = vertical ? [target.top - gap - arrowLength, target.left + target.width * fraction]
    : [target.left - gap - arrowLength, target.top + target.height * fraction];
  // Stagger short parallel approaches to the same junction in the free gap.
  const span = to[0] - from[0];
  const middle = (from[0] + to[0]) / 2 + (fraction - .5) * Math.min(42, span * .8);
  const normal = routeCurve(from, to, middle, middle);
  let chosen = [normal];
  if (obstacles.length) {
    const boxes = vertical
      ? obstacles.map(box => ({ left: box.top, right: box.bottom, top: box.left, bottom: box.right }))
      : obstacles;
    const available = boxes.filter(box => box.right >= from[0] && box.left <= to[0]);
    if (!clearsCards(normal, available)) {
      const bends = new Set([middle, from[0] + 4, to[0] - 4]);
      for (const box of available) {
        bends.add(box.left - 5);
        bends.add(box.right + 5);
      }
      for (const turn of [...bends].sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))) {
        if (turn <= from[0] || turn >= to[0]) continue;
        const a = [Math.max(from[0], turn - 3), from[1]];
        const b = [Math.min(to[0], turn + 3), to[1]];
        const candidate = [routeCurve(from, a, from[0], a[0]), routeCurve(a, b, turn, turn),
          routeCurve(b, to, b[0], to[0])];
        if (candidate.every(segment => clearsCards(segment, available))) {
          chosen = candidate;
          break;
        }
      }
      // For long links blocked at both ends, use a free gutter between lanes.
      if (chosen[0] === normal) {
        const start = from[0] + 4, end = to[0] - 4;
        const tracks = [...new Set(boxes.flatMap(box => [box.top - 6, box.bottom + 6, box.top - 3.5, box.bottom + 3.5]))];
        const cost = y => Math.abs(y - from[1]) + Math.abs(y - to[1])
          + (usedTracks.some(t => Math.abs(t.y - y) < 6 && t.end > start && t.start < end) ? 80 : 0);
        for (const y of tracks.sort((a, b) => cost(a) - cost(b))) {
          if (available.some(box => box.top <= y && box.bottom >= y)) continue;
          const p = [start, y], q = [end, y];
          const candidate = [routeCurve(from, p, start, start), routeCurve(p, q, start, end),
            routeCurve(q, to, end, end)];
          if (candidate.every(segment => clearsCards(segment, available))) {
            chosen = candidate;
            usedTracks.push({start, end, y});
            break;
          }
        }
      }
    }
  }
  const format = ([u, v]) => vertical ? `${v - board.left},${u - board.top}` : `${u - board.left},${v - board.top}`;
  return `M${format(from)} ${chosen.map(curve => 'C' + curve.slice(1).map(format).join(' ')).join(' ')}`;
}

function appendReasons(doc, panel, selected, route, graph, works, lanes, relations) {
  const target = works.get(selected);
  const heading = element(doc, 'h2', '', target.title_ja);
  const guides = graph.watch_guidance.filter(guide => guide.target_work_id === selected);
  const contents = [heading];
  for (const map of graph.related_maps?.[selected] ?? []) {
    const link = element(doc, 'a', 'map-transfer', map.label + 'でこの作品を見る →');
    link.setAttribute('href', map.page + '?work=' + encodeURIComponent(selected));
    contents.push(link);
  }
  if (guides.length) {
    const list = element(doc, 'ul', 'watch-guidance');
    for (const guide of guides) {
      const label = lanes.get(guide.lane_id).label_ja;
      list.append(element(doc, 'li', '', `${label} · ${guide.note_ja}`));
    }
    contents.push(list);
  } else if (!route.edgeIds.length) {
    const outgoing = graph.edges.some(edge => edge.source_work_id === selected);
    contents.push(element(doc, 'p', '', outgoing
      ? 'この地図では、この作品から系列をたどれます。'
      : 'この地図では、関連作品への道筋を確認中です。'));
  }
  const active = new Set(route.edgeIds);
  const edges = graph.edges.filter(edge => active.has(edge.edge_id));
  function reasonFor(edge) {
    const from = works.get(edge.source_work_id).title_ja;
    const to = works.get(edge.target_work_id).title_ja;
    const item = element(doc, 'details', 'edge-reason');
    item.append(element(doc, 'summary', '', `${from} → ${to}`));
    const relation = relations.get(edge.relation_id);
    const review = relation && isProvisional(relation) ? '（視聴の参考・出典確認中）' : '';
    item.append(element(doc, 'p', '', `${kinds[edge.kind]}${review} · ${edge.explanation_ja}`));
    if (edge.anchor_note_ja) item.append(element(doc, 'p', 'anchor-note', edge.anchor_note_ja));
    const links = new Map();
    for (const fact of relation?.fact_refs ?? []) {
      for (const source of fact.sources) links.set(source.source_id, source);
    }
    if (links.size) {
      const references = element(doc, 'ul', 'source-links');
      for (const source of links.values()) {
        const link = element(doc, 'a', '', new URL(source.url).hostname);
        link.setAttribute('href', source.url);
        const li = element(doc, 'li');
        li.append(link);
        references.append(li);
      }
      item.append(references);
    }
    return item;
  }
  if (edges.length) {
    const group = element(doc, 'details', 'connection-reasons');
    group.append(element(doc, 'summary', '', `つながりの理由（${edges.length}件）`));
    function populate() {
      if (!group.open) return;
      group.removeEventListener('toggle', populate);
      group.append(...edges.map(reasonFor));
    }
    if (graph.stages) group.addEventListener('toggle', populate);
    else group.append(...edges.map(reasonFor));
    contents.push(group);
  }
  panel.replaceChildren(...contents);
}

function searchPanel(doc, works, header, jump) {
  const panel = element(doc, 'section', 'work-search');
  panel.setAttribute('role', 'search');
  const input = element(doc, 'input');
  input.setAttribute('type', 'search');
  input.setAttribute('aria-label', 'すべての地図から作品名・人物名を検索');
  input.setAttribute('placeholder', '作品名・人物名で検索');
  const toggle = element(doc, 'button', 'search-toggle');
  toggle.setAttribute('type', 'button');
  toggle.setAttribute('aria-label', '作品名・人物名で検索');
  toggle.setAttribute('aria-controls', 'work-search');
  panel.setAttribute('id', 'work-search');
  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    panel.setAttribute('data-open', String(open));
    formats.replaceChildren(...(open ? choices : []));
  }
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    expand(open);
    if (open) input.focus?.();
  });
  header?.append(toggle);
  doc.addEventListener?.('pointerdown', event => {
    if (!panel.contains(event.target) && !toggle.contains(event.target)) expand(false);
  });
  input.addEventListener('focus', () => expand(true));
  input.addEventListener('click', () => expand(true));
  const results = element(doc, 'div', 'search-results');
  const formats = element(doc, 'div', 'search-formats');
  formats.setAttribute('role', 'group');
  formats.setAttribute('aria-label', '作品の種類で絞り込み');
  let format = 'すべて';
  const choices = ['すべて', '映画', 'ドラマ', 'アニメ', '短編', 'スペシャル'].map(label => {
    const button = element(doc, 'button', '', label === 'スペシャル' ? 'SP' : label);
    button.setAttribute('type', 'button');
    button.setAttribute('data-format', label);
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.addEventListener('click', () => {
      format = label;
      update();
    });
    return button;
  });
  expand(false);
  const entries = element(doc, 'div', 'search-entries');
  results.append(formats, entries);
  const status = element(doc, 'p', 'search-status');
  status.setAttribute('aria-live', 'polite');
  const index = works.map(work => ({work, keys: titleKeys(work)}));
  const people = new Map();
  for (const work of works) {
    for (const person of work.characters || []) {
      if (!people.has(person.id)) people.set(person.id, {
        name: person.name, keys: [person.name, person.english || ''].map(normalize), works: [],
      });
      people.get(person.id).works.push(work);
    }
  }
  function result(work, map, cls) {
    const hit = element(doc, 'a', cls, work.title);
    hit.setAttribute('href', map.page + '?work=' + encodeURIComponent(work.id));
    hit.append(element(doc, 'span', '', [work.format_ja, work.year, map.label + ' →'].filter(Boolean).join(' · ')));
    if (jump && map.page === 'atlas.html') hit.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      input.value = '';
      format = 'すべて';
      update();
      expand(false);
      jump(work.id);
    });
    return hit;
  }
  function update() {
    const query = normalize(input.value || '');
    const filtered = format !== 'すべて';
    for (const button of choices) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-format') === format));
    }
    const accepts = work => !filtered || work.format_ja?.includes(format);
    const matches = query || filtered ? index.filter(item =>
      accepts(item.work) && (!query || item.keys.some(key => key.includes(query)))) : [];
    const characters = query ? [...people].filter(([, p]) => p.keys.some(k => k.includes(query)))
      .map(([id, p]) => [id, {...p, works: p.works.filter(accepts)}])
      .filter(([, p]) => p.works.length) : [];
    const rows = [];
    const personRows = element(doc, 'div', 'search-people-results');
    const titleRows = element(doc, 'div', 'search-title-results');
    if (characters.length && matches.length) {
      const filters = element(doc, 'div', 'search-filters');
      const peopleButton = element(doc, 'button', 'search-people', '登場人物 ' + characters.length);
      const titlesButton = element(doc, 'button', 'search-titles', '作品名 ' + matches.length);
      function filter(byTitle) {
        personRows.hidden = byTitle;
        titleRows.hidden = !byTitle;
        peopleButton.setAttribute('aria-pressed', String(!byTitle));
        titlesButton.setAttribute('aria-pressed', String(byTitle));
        entries.scrollTop = 0;
      }
      peopleButton.addEventListener('click', () => filter(false));
      titlesButton.addEventListener('click', () => filter(true));
      filters.append(peopleButton, titlesButton);
      rows.push(filters);
      filter(matches.some(item => item.keys[0] === query));
    }
    if (characters.length) {
      rows.push(personRows);
      personRows.append(element(doc, 'p', 'search-caption', '出典確認済みの登場作品のみ'));
      for (const [id, person] of characters) {
        const group = element(doc, 'details', 'character-group');
        group.setAttribute('data-character', id);
        group.open = characters.length === 1;
        const summary = element(doc, 'summary', '', person.name);
        summary.append(element(doc, 'span', '', person.works.length + '作品'));
        group.append(summary, ...person.works.map(work =>
          result(work, work.maps.find(map => map.page === 'atlas.html'), 'character-hit')));
        personRows.append(group);
      }
    }
    if (matches.length) rows.push(titleRows);
    for (const {work} of matches) {
      const [main, ...others] = work.maps;
      titleRows.append(result(work, main, 'search-hit'));
      if (others.length) {
        const group = element(doc, 'details', 'search-categories');
        group.append(element(doc, 'summary', '', 'カテゴリ別に開く（' + others.length + '）'),
          ...others.map(map => result(work, map, 'search-hit')));
        titleRows.append(group);
      }
    }
    status.textContent = !query && !filtered ? '' : rows.length
      ? '人物' + characters.length + '件、作品名' + matches.length + '件' : '該当なし';
    if (query && !rows.length) rows.push(element(doc, 'p', 'search-caption', '該当なし。人物名は出典確認済みの登場記録から検索します。'));
    if (!query && filtered) rows.unshift(element(doc, 'p', 'search-caption', format + ' · ' + matches.length + '作品'));
    entries.replaceChildren(...rows);
    entries.scrollTop = 0;
  }
  update();
  input.addEventListener('input', () => {
    expand(true);
    update();
  });
  input.addEventListener('keydown', closeSearch);
  results.addEventListener('keydown', closeSearch);
  function closeSearch(event) {
    if (event.key === 'Escape' && !event.isComposing) {
      input.value = '';
      format = 'すべて';
      update();
      if (toggle.offsetWidth) toggle.focus();
      else input.focus?.();
      expand(false);
    }
  }
  panel.append(input, status, results);
  return panel;
}

function phoneMenu(doc, shell, watch, fit, reset, milestones) {
  const header = doc.querySelector?.('.page-heading');
  if (!header || !watch) return;
  const drawer = element(doc, 'dialog', 'phone-drawer');
  if (!drawer.showModal) return;
  drawer.setAttribute('id', 'phone-drawer');
  drawer.setAttribute('aria-label', '地図メニュー');
  const trigger = element(doc, 'button', 'phone-menu-button');
  trigger.setAttribute('type', 'button');
  trigger.setAttribute('aria-label', 'メニューを開く');
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-controls', 'phone-drawer');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.append(element(doc, 'span', 'menu-lines'));
  function close() {
    if (drawer.open) drawer.close();
    trigger.setAttribute('aria-expanded', 'false');
  }
  function action(cls, label, run) {
    const button = element(doc, 'button', cls, label);
    button.setAttribute('type', 'button');
    button.addEventListener('click', () => { close(); run?.(); });
    return button;
  }
  const head = element(doc, 'div', 'drawer-head');
  head.append(element(doc, 'h2', '', 'メニュー'), action('drawer-close', '閉じる'));
  const tools = element(doc, 'div', 'drawer-tools');
  tools.append(action('drawer-fit', '全体を見る', () => fit.click()),
    action('drawer-reset', '等倍に戻す', () => reset.click()));
  drawer.append(head);
  if (watch.showStarters) {
    watch.drawerResume.addEventListener('click', close, {capture: true});
    drawer.append(watch.drawerResume);
  }
  drawer.append(action('drawer-plans', '★  見たい・予習リスト', watch.showList),
    element(doc, 'h3', '', '地図の表示'), tools);
  if (milestones) {
    drawer.append(element(doc, 'h3', '', 'MCUの合流点へ移動'));
    for (const jump of milestones.children) {
      drawer.append(action('drawer-jump', jump.textContent, () => jump.click()));
    }
  }
  if (watch.showStarters) {
    drawer.append(action('drawer-starters', 'はじめての方へ', watch.showStarters),
      action('drawer-purpose', '目的別ルート', () => watch.showStarters('purpose')));
  } else {
    const link = element(doc, 'a', 'time-source', 'はじめての方へ（全作品地図）');
    link.setAttribute('href', 'atlas.html?guide=start');
    const purpose = element(doc, 'a', 'time-source', '目的別ルート（全作品地図）');
    purpose.setAttribute('href', 'atlas.html?guide=purpose');
    drawer.append(link, purpose);
  }
  drawer.append(action('drawer-help', '使い方', () => watch.showHelp('map')));
  trigger.addEventListener('click', () => {
    drawer.showModal();
    drawer.scrollTop = 0;
    trigger.setAttribute('aria-expanded', 'true');
  });
  drawer.addEventListener('close', () => {
    if (!drawer.open) trigger.setAttribute('aria-expanded', 'false');
  });
  drawer.addEventListener('click', event => {
    if (event.target === drawer && event.clientX > drawer.getBoundingClientRect().right) close();
  });
  header.prepend(trigger);
  shell.append(drawer);
  return close;
}

function setChanged(node, name, value) {
  if (node.getAttribute(name) !== String(value)) node.setAttribute(name, String(value));
}

function createLocator(doc, shell, frame, buttons) {
  const panel = element(doc, 'aside', 'map-locator');
  const toggle = element(doc, 'button', 'locator-toggle', '現在地');
  toggle.setAttribute('type', 'button');
  toggle.setAttribute('aria-expanded', 'true');
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const viewport = doc.createElementNS(SVG, 'rect');
  viewport.setAttribute('class', 'locator-view');
  const dots = new Map();
  for (const [id, card] of buttons) {
    const dot = doc.createElementNS(SVG, 'rect');
    dot.setAttribute('fill', card.style.getPropertyValue?.('--route') || '#9bcfff');
    dots.set(id, dot);
    svg.append(dot);
  }
  svg.append(viewport);
  panel.append(toggle, svg);
  shell.append(panel);
  let width, height, scale, selectedCard;
  function rect(node, x, y, w, h) {
    setChanged(node, 'x', x);
    setChanged(node, 'y', y);
    setChanged(node, 'width', w);
    setChanged(node, 'height', h);
  }
  let scrollBounds;
  function update(scrolling = false) {
    if (!scrolling) scrollBounds = null;
    if (panel.hidden || !scale) return;
    const x = frame.scrollLeft, y = frame.scrollTop;
    // The card and the viewport move together on page scroll. Within the map
    // the overlap depends only on its scroll offsets until geometry changes.
    if (!scrollBounds) {
      const card = selectedCard?.getBoundingClientRect();
      const bounds = card && frame.getBoundingClientRect();
      scrollBounds = {
        w: Math.min(width, frame.clientWidth / scale),
        h: Math.min(height, frame.clientHeight / scale),
        minX: card && card.left + x - bounds.right,
        maxX: card && card.right + x - bounds.right + panel.offsetWidth + 16,
        minY: card && card.top + y - bounds.top - panel.offsetHeight - 16,
        maxY: card && card.bottom + y - bounds.top,
      };
    }
    const {w, h, minX, maxX, minY, maxY} = scrollBounds;
    const overlap = selectedCard && x > minX && x < maxX && y > minY && y < maxY;
    rect(viewport, Math.max(0, Math.min(width - w, x / scale)),
      Math.max(0, Math.min(height - h, y / scale)), w, h);
    setChanged(panel, 'data-side', overlap ? 'left' : 'right');
    if (!scrolling) scrollBounds = null;
  }
  frame.addEventListener('scroll', () => update(true), {passive: true});
  frame.addEventListener('scrollend', () => { scrollBounds = null; }, {passive:true});
  toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
    update();
  });
  svg.addEventListener('click', event => {
    const box = svg.getBoundingClientRect();
    frame.scrollLeft = (event.clientX - box.left) / box.width * width * scale - frame.clientWidth / 2;
    frame.scrollTop = (event.clientY - box.top) / box.height * height * scale - frame.clientHeight / 2;
  });
  return {
    layout(outer, boxes) {
      width = outer.width;
      height = outer.height;
      svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
      for (const [id, box] of boxes) {
        rect(dots.get(id), box.left - outer.left, box.top - outer.top, box.width, box.height);
      }
    },
    zoom(value, fitted) {
      scale = value;
      panel.hidden = fitted;
      update();
    },
    select(id, lit, hidden) {
      panel.hidden = hidden;
      selectedCard = buttons.get(id);
      scrollBounds = null;
      if (scale) update();
      for (const [key, dot] of dots) {
        setChanged(dot, 'data-selected', key === id);
        setChanged(dot, 'data-lit', lit.has(key));
      }
    },
  };
}

function phasePicker(doc, shell, strip, catalogue, jump, schedule) {
  const films = catalogue.filter(w => w.mcu_phase)
    .sort((a, b) => a.us_release_date.localeCompare(b.us_release_date));
  if (!films.length) return;
  const phases = [...new Set(films.map(w => w.mcu_phase))].sort((a, b) => a - b);
  const open = element(doc, 'button', 'phase-open', 'フェーズ・予定');
  open.setAttribute('type', 'button');
  open.setAttribute('aria-haspopup', 'dialog');
  const dialog = element(doc, 'dialog', 'watch-dialog phase-dialog');
  dialog.setAttribute('aria-labelledby', 'phase-heading');
  const head = element(doc, 'div', 'watch-head');
  const title = element(doc, 'h2', '', 'MCUフェーズと新作予定');
  title.setAttribute('id', 'phase-heading');
  const close = element(doc, 'button', 'watch-close', '閉じる');
  close.addEventListener('click', () => dialog.close());
  head.append(title, close);
  const nav = element(doc, 'div', 'phase-nav');
  nav.setAttribute('role', 'group');
  nav.setAttribute('aria-label', 'フェーズを選択');
  const body = element(doc, 'div', 'watch-body');
  const future = element(doc, 'button', 'phase-future', '公開・配信予定');
  future.addEventListener('click', () => show(null));
  const beyond = element(doc, 'button', 'phase-beyond', 'フェーズ7以降');
  beyond.addEventListener('click', () => show('beyond'));
  nav.append(future);
  if (schedule?.saga && schedule.outlook) nav.append(beyond);
  else future.style.setProperty('grid-column', '1 / -1');
  const choices = phases.map(number => {
    const button = element(doc, 'button', '', String(number));
    button.setAttribute('aria-label', 'フェーズ' + number);
    button.setAttribute('data-phase', number);
    button.addEventListener('click', () => show(number));
    nav.append(button);
    return button;
  });
  function mapLink(id, cls) {
    const link = element(doc, 'a', cls);
    link.setAttribute('href', 'atlas.html?work=' + encodeURIComponent(id));
    if (jump) link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      dialog.close();
      jump(id);
    });
    return link;
  }
  function reference(label, url) {
    const link = element(doc, 'a', 'phase-source', label + ' ↗');
    link.setAttribute('href', url);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    return link;
  }
  function showSchedule(postSaga) {
    const dated = films.filter(w => w.phase_upcoming).map(w => ({
      id: w.id, title: w.phase_title, date: w.us_release_date, label: '米国公開予定 · フェーズ' + w.mcu_phase,
    }));
    const entries = [...dated, ...(schedule?.entries ?? [])].filter(entry => !postSaga || entry.after_secret_wars);
    const items = postSaga ? [
      element(doc, 'h3', '', 'ミュータント・サーガの始まり'),
      element(doc, 'p', 'phase-outlook', 'ケヴィン・ファイギ氏によると、『シークレット・ウォーズ』の後、2028年の『X-MEN』から新しいサーガが始まります。'),
      element(doc, 'p', 'phase-outlook', '計画中の次の3フェーズを、ここでは7・8・9と表記します。各作品の所属は未確認です。'),
      reference('新サーガの話（動画）', schedule.saga),
      reference('3フェーズの構想', schedule.outlook),
    ] : [element(doc, 'h3', '', '今後の公開・配信予定'),
      element(doc, 'p', 'watch-hint', '日程やタイトルは変更される場合があります。')];
    let year;
    const sortKey = entry => entry.date.length === 4 ? entry.date + '-99-99' : entry.date;
    for (const entry of entries.sort((a, b) => sortKey(a).localeCompare(sortKey(b)))) {
      if (year !== entry.date.slice(0, 4)) {
        year = entry.date.slice(0, 4);
        items.push(element(doc, 'h3', 'schedule-year', year + '年'));
      }
      const row = entry.id ? mapLink(entry.id, 'phase-film') : element(doc, 'a', 'phase-film');
      if (!entry.id) {
        row.setAttribute('href', entry.source);
        row.setAttribute('target', '_blank');
        row.setAttribute('rel', 'noopener noreferrer');
      }
      row.setAttribute('data-upcoming', 'true');
      const when = entry.date.length === 4 ? '月日未定' : entry.date.slice(5).replace('-', '/');
      row.append(element(doc, 'span', 'lane-meta', when + '　' + entry.label),
        element(doc, 'strong', 'schedule-title', entry.title),
        element(doc, 'span', 'schedule-action', entry.id ? '地図で見る' : entry.report ? '公開日報道 ↗' : '公式発表 ↗'));
      items.push(row);
    }
    if (schedule?.slots?.length) {
      const slots = schedule.slots;
      items.push(element(doc, 'h3', 'schedule-year', slots[0].date.slice(0, 4) + '年 · 作品名未発表'),
        element(doc, 'p', 'schedule-slots', slots.map(s => s.date.slice(5).replace('-', '/')).join('　·　')),
        element(doc, 'p', 'watch-hint', '米国のマーベル映画の公開枠です。作品名や所属フェーズは未確認です。'));
      for (const url of new Set(slots.map(s => s.source))) {
        const months = slots.filter(s => s.source === url).map(s => Number(s.date.slice(5,7)) + '月');
        items.push(reference(months.join('・') + 'の報道', url));
      }
    }
    if (schedule) items.push(element(doc, 'p', 'watch-hint', schedule.checked + ' 確認 · 数字はMCU映画のフェーズです。'));
    body.replaceChildren(...items);
  }
  function show(number) {
    body.scrollTop = 0;
    future.setAttribute('aria-pressed', String(number === null));
    beyond.setAttribute('aria-pressed', String(number === 'beyond'));
    choices.forEach((button, i) => button.setAttribute('aria-pressed', String(phases[i] === number)));
    if (number === null || number === 'beyond') return showSchedule(number === 'beyond');
    const group = films.filter(w => w.mcu_phase === number);
    const heading = element(doc, 'h3', '', 'フェーズ' + number + '　' + group.length + '作品');
    const note = element(doc, 'p', 'watch-hint', '米国公開順。公開予定日は変更される場合があります。');
    const items = group.map(work => {
      const row = mapLink(work.id, 'phase-film');
      row.setAttribute('data-phase-work', work.id);
      if (work.phase_upcoming) row.setAttribute('data-upcoming', 'true');
      row.append(element(doc, 'span', 'lane-meta', work.us_release_date.replaceAll('-', '.') + (work.phase_upcoming ? '　公開予定' : '')),
        element(doc, 'strong', '', work.phase_title));
      return row;
    });
    body.replaceChildren(heading, note, ...items);
    body.scrollTop = 0;
  }
  open.addEventListener('click', () => {
    show(null);
    dialog.showModal();
  });
  dialog.append(head, nav, body);
  shell.append(dialog);
  if (strip) strip.after(open);
  else shell.append(open);
}

function lanePicker(doc, shell, lanes, colors, works, buttons, jump) {
  const dialog = element(doc, 'dialog', 'watch-dialog lane-dialog');
  const head = element(doc, 'div', 'watch-head');
  const title = element(doc, 'h2', '');
  title.setAttribute('id', 'lane-heading');
  dialog.setAttribute('aria-labelledby', 'lane-heading');
  const close = element(doc, 'button', 'lane-close', '閉じる');
  close.setAttribute('type', 'button');
  close.addEventListener('click', () => dialog.close());
  const body = element(doc, 'div', 'watch-body');
  head.append(title, close);
  dialog.append(head, body);
  shell.append(dialog);

  function show(lane) {
    const back = element(doc, 'button', 'lane-back', '← 系列一覧');
    back.addEventListener('click', () => overview(lane.lane_id));
    title.textContent = lane.label_ja;
    const rows = lane.work_ids.map(id => {
      const work = works.get(id);
      const row = element(doc, 'button', 'lane-work');
      row.setAttribute('data-browse-work', id);
      row.style.setProperty('--route', colors.get(lane.lane_id));
      const card = buttons.get(id);
      if (card.getAttribute('aria-pressed') === 'true') row.setAttribute('aria-current', 'true');
      const meta = [work.format_ja, work.year && work.year + '年', work.release_label,
        card.getAttribute('data-wanted') === 'true' && '★ 見たい',
        card.getAttribute('data-watched') === 'true' && '✓ 視聴済み'];
      row.append(element(doc, 'span', 'lane-meta', meta.filter(Boolean).join(' · ')),
        element(doc, 'strong', '', work.title_ja));
      row.addEventListener('click', () => {
        dialog.close();
        jump(id);
      });
      return row;
    });
    body.replaceChildren(back, ...rows);
    body.scrollTop = 0;
    if (!dialog.open) dialog.showModal();
    const current = rows.find(row => row.getAttribute('aria-current') === 'true');
    (current || back).focus?.();
  }

  function overview(returnTo) {
    title.textContent = '系列から探す';
    const grid = element(doc, 'div', 'lane-grid');
    let focus;
    for (const lane of lanes.values()) {
      const item = element(doc, 'button', 'lane-choice');
      item.setAttribute('data-browse-lane', lane.lane_id);
      item.style.setProperty('--route', colors.get(lane.lane_id));
      item.append(element(doc, 'strong', '', lane.label_ja),
        element(doc, 'span', 'lane-meta', lane.work_ids.length + '作品'));
      item.addEventListener('click', () => show(lane));
      if (lane.lane_id === returnTo) focus = item;
      grid.append(item);
    }
    body.replaceChildren(grid);
    body.scrollTop = 0;
    if (!dialog.open) dialog.showModal();
    if (focus) focus.focus?.();
  }
  return id => id ? show(lanes.get(id)) : overview();
}

export function mountMap(root, graph, initialWork = null) {
  if (graph.schema_version !== 1) throw new Error('unsupported pilot graph schema');
  if (graph.previews?.length) graph = {...graph, edges: [...graph.edges, ...graph.previews]};
  const doc = root.ownerDocument;
  const tabs = [...(doc.querySelectorAll?.('.map-tabs a') ?? [])].map(link => [link, link.getAttribute('href')]);
  const current = doc.querySelector?.('.map-tabs [aria-current="page"]');
  const strip = doc.querySelector?.('.map-tabs');
  if (strip) {
    const menu = strip.querySelector('.category-dialog');
    strip.querySelector('.category-open').addEventListener('click', () => {
      menu.showModal();
      if (menu.contains(current)) current.focus();
      else menu.querySelector('.watch-body').scrollTop = 0;
    });
  }
  const resolve = createRouteResolver(graph);
  const works = new Map(graph.works.map(work => [work.work_id, work]));
  const lanes = new Map(graph.lanes.map(lane => [lane.lane_id, lane]));
  const relations = new Map(graph.relations.map(relation => [relation.relation_id, relation]));
  const cautions = new Map(graph.inventory.filter(row => row.kind === 'work_caution').map(row => [row.id, row.note_ja]));
  const board = element(doc, 'div', 'map-board');
  if (graph.stages) board.setAttribute('data-atlas', 'true');
  board.setAttribute('role', 'group');
  board.setAttribute('aria-label', '系列ごとの作品と合流点');
  const lines = doc.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'map-lines');
  lines.setAttribute('aria-hidden', 'true');
  const defs = doc.createElementNS(SVG, 'defs');
  const arrow = doc.createElementNS(SVG, 'marker');
  arrow.setAttribute('id', 'pilot-map-arrow');
  arrow.setAttribute('viewBox', '0 0 11 10');
  arrow.setAttribute('refX', '1');
  arrow.setAttribute('refY', '5');
  arrow.setAttribute('markerWidth', '11');
  arrow.setAttribute('markerHeight', '10');
  arrow.setAttribute('markerUnits', 'userSpaceOnUse');
  const tip = doc.createElementNS(SVG, 'path');
  // A solid neck joins even a dashed stroke without letting it run into the point.
  tip.setAttribute('d', 'M0,3.5 H4 V0 L11,5 L4,10 V6.5 H0 Z');
  tip.setAttribute('fill', 'context-stroke');
  arrow.append(tip);
  defs.append(arrow);
  lines.append(defs);
  board.append(lines);

  const panel = element(doc, 'section', 'map-inspection');
  const status = element(doc, 'p', 'sr-only');
  status.setAttribute('role', 'status');
  const buttons = new Map();
  const laneByWork = new Map();
  const paths = new Map();
  const { ranks, incoming, outgoing, last } = mapLayout(graph);
  const junctions = new Set([...incoming].filter(([, sources]) => sources.length > 1).map(([id]) => id));
  const mainLane = graph.main_lane_id;
  const colors = mainLane
    ? ['#bca4f4', '#dd9cca', '#f3cc7e', '#6ee0bc', 'var(--mcu)', '#ffa789', '#ff8496', '#79d8de', '#ebdd9b']
    : ['var(--raimi)', 'var(--mcu)', 'var(--webb)', '#e6c67a'];
  const laneColors = new Map(graph.lanes.map((lane, i) => {
    const fallback = lane.lane_id === mainLane ? '#ff5668' : colors[i % colors.length];
    return [lane.lane_id, graph.stages ? atlasColors[lane.lane_id] ?? fallback : fallback];
  }));
  const slots = [];
  const phoneWidth = doc.defaultView.matchMedia('(max-width: 680px)');
  let vertical;
  let selected = null;
  const rail = mainLane ? element(doc, 'div', 'main-rail') : null;
  if (rail) {
    rail.setAttribute('aria-hidden', 'true');
    board.append(rail);
  }

  const approachByColumn = new Map();
  graph.lanes.forEach((lane, laneIndex) => {
    const number = laneIndex + 1;
    const label = element(doc, 'h2', 'lane-label', lane.label_ja);
    label.setAttribute('data-lane', lane.lane_id);
    label.style.setProperty('--route', laneColors.get(lane.lane_id));
    const start = graph.stages ? 1 : ranks.get(lane.entry_work_id);
    slots.push({ node: label, desktop: [start, 2 * number - 1], phone: [number, start] });
    board.append(label);
    lane.work_ids.forEach(id => {
      const work = works.get(id);
      const button = element(doc, 'button', 'work-node');
      button.setAttribute('type', 'button');
      button.setAttribute('data-work-id', id);
      button.setAttribute('data-lane', lane.lane_id);
      if (lane.lane_id === mainLane) button.setAttribute('data-main-route', 'true');
      button.style.setProperty('--route', laneColors.get(lane.lane_id));
      const isolated = !incoming.get(id).length && !outgoing.get(id).length;
      const entry = graph.stages ? !incoming.get(id).length && !isolated : lane.entry_work_id === id;
      const junction = junctions.has(id);
      const split = outgoing.get(id).length > 1;
      const level = ranks.get(id);
      const count = incoming.get(id).length;
      if (count >= 3) {
        const extra = 12 * (count - 1);
        const column = graph.stages ? level + 1 : level;
        approachByColumn.set(column, Math.max(extra, approachByColumn.get(column) || 0));
        button.style.setProperty('--approach', extra + 'px');
        button.setAttribute('data-dense', 'true');
      }
      const wide = !mainLane && junction && level === last && incoming.get(id).every(source => ranks.get(source) === level - 1)
        && [...ranks.values()].filter(rank => rank === level).length === 1;
      if (junction) button.setAttribute('data-junction', 'true');
      if (wide) button.setAttribute('data-wide', 'true');
      const upcoming = work.release_label === '公開予定';
      if (upcoming) {
        button.setAttribute('data-upcoming', 'true');
        button.append(element(doc, 'span', 'release-badge', '米国 ' + work.year + '年公開予定'));
      }
      const meta = [!upcoming && work.year, !upcoming && work.release_label, entry ? '入口' : null, junction ? '合流点' : null, split ? '分岐' : null].filter(Boolean).join(' · ');
      if (graph.stages) button.append(element(doc, 'span', 'starter-badge'));
      button.append(element(doc, 'span', 'work-title', work.title_ja), element(doc, 'span', 'work-meta', meta));
      if (graph.stages && isolated) button.append(element(doc, 'span', 'work-caution', '接続確認中'));
      if (cautions.has(id)) button.append(element(doc, 'span', 'work-caution', cautions.get(id)));
      slots.push({
        node: button,
        desktop: [graph.stages ? level + 1 : level, 2 * number],
        phone: [wide ? '1 / -1' : number, level + 1],
      });
      button.addEventListener('click', () => select(selected === id ? null : id));
      buttons.set(id, button);
      laneByWork.set(id, lane.lane_id);
      board.append(button);
    });
  });

  // Several incoming edges can describe the same card. Keep each label once.
  function addCardLabel(id, cls, text) {
    const card = buttons.get(id);
    if (![...card.children].some(child => child.className === cls && child.textContent === text)) {
      card.append(element(doc, 'span', cls, text));
    }
  }
  for (const edge of graph.edges) {
    const source = laneByWork.get(edge.source_work_id);
    if (edge.kind === 'lore' && isProvisional(relations.get(edge.relation_id))) {
      addCardLabel(edge.target_work_id, 'work-caution', '世界設定の背景は出典確認中');
    } else if (['side_story', 'spinoff', 'bridge'].includes(edge.kind)) {
      addCardLabel(edge.target_work_id, 'work-context', kinds[edge.kind]);
    } else if (!graph.stages && edge.kind === 'story' && source !== laneByWork.get(edge.target_work_id)) {
      addCardLabel(edge.target_work_id, 'work-context', lanes.get(source).label_ja + 'との接点');
    }
  }
  const laneIndex = new Map(graph.lanes.map((lane, i) => [lane.lane_id, i]));
  for (const sources of incoming.values()) {
    sources.sort((a, b) => laneIndex.get(laneByWork.get(a)) - laneIndex.get(laneByWork.get(b)));
  }
  for (const edge of graph.edges) {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('data-edge-id', edge.edge_id);
    path.setAttribute('data-kind', edge.kind);
    path.setAttribute('data-lane', laneByWork.get(edge.source_work_id));
    if (laneByWork.get(edge.source_work_id) === mainLane && laneByWork.get(edge.target_work_id) === mainLane) {
      path.setAttribute('data-main-route', 'true');
    }
    path.style.setProperty('--route', laneColors.get(laneByWork.get(edge.source_work_id)));
    if (edge.kind === 'preview') {
      buttons.get(edge.target_work_id).append(element(doc, 'span', 'preview-label', '紫の破線は仮接続'));
    } else if (isProvisional(relations.get(edge.relation_id))) path.setAttribute('data-review', 'legacy_seed');
    path.setAttribute('marker-end', 'url(#pilot-map-arrow)');
    paths.set(edge.edge_id, path);
    lines.append(path);
  }

  const legend = element(doc, 'div', 'map-legend');
  if (graph.previews?.length) legend.append(element(doc, 'span', 'legend-preview', '紫の破線は公開前の仮接続'));
  const direction = element(doc, 'span', 'map-direction');
  if (graph.edges.some(e => e.kind === 'sequel')) legend.append(element(doc, 'span', 'legend-sequel', kinds.sequel));
  if (graph.edges.some(e => e.kind === 'crossover')) legend.append(element(doc, 'span', 'legend-crossover', kinds.crossover));
  if (graph.edges.some(e => e.kind === 'lore')) legend.append(element(doc, 'span', 'legend-lore', kinds.lore));
  if (graph.relations.some(r => ['story', 'assembly', 'series', 'spinoff', 'bridge'].includes(r.kind) && !isProvisional(r))) {
    legend.append(element(doc, 'span', 'legend-story', '物語の接点'));
  }
  if (graph.relations.some(isProvisional)) {
    legend.append(element(doc, 'span', 'legend-seed', '視聴の参考（出典確認中）'));
  }
  legend.append(direction);
  const frame = element(doc, 'div', 'map-frame');
  frame.setAttribute('role', 'group');
  frame.setAttribute('aria-label', '作品の相関図');
  const stage = element(doc, 'div', 'map-stage');
  stage.append(board);
  frame.append(stage);
  const controls = element(doc, 'div', 'map-zoom');
  const fit = element(doc, 'button', 'map-fit', '全体を見る');
  const reset = element(doc, 'button', 'map-reset', '等倍');
  const percent = element(doc, 'span', 'map-percent');
  for (const button of [fit, reset]) button.setAttribute('type', 'button');
  const shell = element(doc, 'div', 'map-shell');
  const steps = element(doc, 'section', 'step-bar');
  steps.setAttribute('aria-label', '選択した作品のつながり');
  steps.hidden = true;
  const dock = element(doc, 'div', 'map-dock');
  const intro = element(doc, 'div', 'map-intro');
  const starterBar = element(doc, 'div', 'starter-bar');
  starterBar.hidden = true;
  const resume = element(doc, 'button', 'starter-resume');
  const exit = element(doc, 'button', 'starter-exit', '解除');
  let starter = null;
  resume.addEventListener('click', () => watch.showStarter(starter));
  function endStarter() {
    if (!starter) return;
    starter = null;
    select(null);
    fit.click();
  }
  exit.addEventListener('click', endStarter);
  starterBar.append(resume, exit);
  const entryId = lanes.get(mainLane)?.entry_work_id;
  function jumpToWork(id) {
    select(id);
    reset.click();
    buttons.get(id).focus?.({ preventScroll: true });
  }
  const browse = graph.stages && lanePicker(doc, shell, lanes, laneColors, works, buttons, jumpToWork);
  if (graph.stages && entryId) {
    const start = element(doc, 'button', 'map-start', works.get(entryId).title_ja + 'から見る');
    start.setAttribute('type', 'button');
    start.addEventListener('click', () => jumpToWork(entryId));
    const picker = element(doc, 'button', 'lane-open', '系列から探す');
    picker.setAttribute('type', 'button');
    picker.setAttribute('aria-haspopup', 'dialog');
    picker.addEventListener('click', () => browse());
    const guide = element(doc, 'button', 'starter-open', 'はじめての方へ');
    guide.setAttribute('type', 'button');
    guide.setAttribute('aria-haspopup', 'dialog');
    guide.addEventListener('click', () => watch.showStarters());
    if (graph.search) intro.append(guide);
    intro.append(start, picker, element(doc, 'span', 'map-count', '全' + works.size + '作品'),
      element(doc, 'span', 'map-hint', 'ホイールで拡大・縮小　ドラッグで移動'),
      element(doc, 'span', 'map-touch-hint', 'ピンチで拡大・縮小'));
    dock.append(intro, starterBar);
  } else if (graph.search && !graph.stages) {
    dock.append(intro);
  }
  dock.append(steps, controls);
  const peek = element(doc, 'div', 'map-peek');
  const peekTitle = element(doc, 'strong', 'peek-title');
  const peekMeta = element(doc, 'span', 'peek-meta');
  peek.append(peekTitle, peekMeta);
  peek.setAttribute('aria-hidden', 'true');
  shell.append(frame, dock, peek);
  const locator = graph.stages ? createLocator(doc, shell, frame, buttons) : null;
  const hidePeek = () => { if (!peek.hidden) peek.hidden = true; };
  hidePeek();
  frame.addEventListener('scroll', hidePeek);
  // Selecting a work resizes the map and can move a different card under the cursor.
  let pressedAt = null;
  frame.addEventListener('pointerdown', event => {
    hidePeek();
    pressedAt = [Math.floor(event.clientX), Math.floor(event.clientY)];
  });
  shell.addEventListener('keydown', event => { if (event.key === 'Escape') hidePeek(); });
  for (const [id, button] of buttons) {
    function preview(event) {
      if (event.buttons || phoneWidth.matches || !peek.hidden) return;
      if (pressedAt && event.clientX === pressedAt[0] && event.clientY === pressedAt[1]) return;
      pressedAt = null;
      const work = works.get(id);
      const lane = laneByWork.get(id);
      peekTitle.textContent = work.title_ja;
      peekMeta.textContent = [work.format_ja, work.year, work.release_label, lanes.get(lane).label_ja].filter(Boolean).join(' · ');
      peek.style.setProperty('--route', laneColors.get(lane));
      peek.hidden = false;
      const box = button.getBoundingClientRect();
      const bounds = frame.getBoundingClientRect();
      const x = Math.min(box.left + (box.width - peek.offsetWidth) / 2, bounds.right - peek.offsetWidth - 6);
      const y = box.top - peek.offsetHeight - 8;
      peek.style.setProperty('left', Math.max(bounds.left + 6, x) + 'px');
      peek.style.setProperty('top', (y < bounds.top ? box.bottom + 8 : y) + 'px');
    }
    button.addEventListener('mouseenter', preview);
    button.addEventListener('mousemove', preview);
    button.addEventListener('mouseleave', hidePeek);
  }
  const toggleZoom = element(doc, 'button', 'step-zoom', '作品を拡大');
  toggleZoom.setAttribute('type', 'button');
  toggleZoom.addEventListener('click', () => (fitted ? reset : fit).click());
  const smaller = element(doc, 'button', 'map-zoom-out', '−');
  const larger = element(doc, 'button', 'map-zoom-in', '＋');
  const full = element(doc, 'button', 'map-fullscreen', '全画面');
  smaller.setAttribute('aria-label', '縮小');
  larger.setAttribute('aria-label', '拡大');
  for (const button of [smaller, larger, full]) button.setAttribute('type', 'button');
  controls.append(fit, reset, smaller, percent, larger, element(doc, 'span', 'touch-tip', '2本指で拡大・縮小'));
  controls.append(element(doc, 'span', 'wheel-tip', 'ホイールで拡大・縮小　ドラッグで移動'));
  if (doc.fullscreenEnabled && shell.requestFullscreen) {
    controls.append(full);
    full.addEventListener('click', async () => {
      try {
        if (doc.fullscreenElement === shell) await doc.exitFullscreen();
        else await shell.requestFullscreen();
      } catch {
        full.textContent = '全画面を利用できません';
      }
    });
    doc.addEventListener('fullscreenchange', () => {
      full.textContent = doc.fullscreenElement === shell ? '全画面を終了' : '全画面';
      fitted = true;
      draw();
    });
  }
  const coarse = doc.defaultView.matchMedia('(pointer: coarse)');
  let zoomable = false, scale = 1, minimum = 1, fitted = !phoneWidth.matches;
  let width = 0, height = 0, pinch = null, ignoreClickUntil = 0;

  let pendingZoom = null, zoomScheduled = false;
  const clampScale = value => Math.max(minimum, Math.min(3, value));
  function zoom(value) {
    pendingZoom = null;
    hidePeek();
    scale = clampScale(value);
    fitted = scale === minimum;
    toggleZoom.textContent = fitted ? '作品を拡大' : '全体を見る';
    toggleZoom.hidden = fitted && minimum === 1;
    fit.setAttribute('aria-current', String(fitted));
    reset.setAttribute('aria-current', String(!fitted && scale === 1));
    smaller.disabled = fitted;
    larger.disabled = scale === 3;
    board.style.setProperty('transform', 'scale(' + scale + ')');
    stage.style.setProperty('width', Math.ceil(width * scale) + 'px');
    stage.style.setProperty('height', Math.ceil(height * scale) + 'px');
    percent.textContent = Math.round(scale * 100) + '%';
    locator?.zoom(scale, fitted || Boolean(starter));
    const pannable = width * scale > frame.clientWidth || height * scale > frame.clientHeight;
    frame.setAttribute('tabindex', pannable ? '0' : '-1');
    board.setAttribute('data-pannable', String(pannable));
  }
  function stepZoom(factor) {
    const x = (frame.scrollLeft + frame.clientWidth / 2 - stage.offsetLeft) / scale;
    const y = (frame.scrollTop + frame.clientHeight / 2) / scale;
    zoom(scale * factor);
    if (selected) buttons.get(selected).scrollIntoView?.({ block: 'nearest', inline: 'center' });
    else {
      frame.scrollLeft = x * scale + stage.offsetLeft - frame.clientWidth / 2;
      frame.scrollTop = y * scale - frame.clientHeight / 2;
    }
  }
  smaller.addEventListener('click', () => stepZoom(0.8));
  larger.addEventListener('click', () => stepZoom(1.25));
  fit.addEventListener('click', () => {
    zoom(minimum);
    frame.scrollIntoView?.({ block: 'nearest' });
  });
  reset.addEventListener('click', () => {
    zoom(1);
    const target = selected || lanes.get(mainLane)?.entry_work_id || graph.works[0].work_id;
    buttons.get(target).scrollIntoView?.({ block: 'center', inline: 'center', container: 'nearest' });
  });

  function boardPoint(x, y) {
    const rect = board.getBoundingClientRect();
    return { x: (x - rect.left) / scale, y: (y - rect.top) / scale };
  }
  function flushZoom() {
    if (!pendingZoom) return;
    const {value, anchor, x, y} = pendingZoom;
    if (pinch?.viewport && anchor === pinch) {
      // Keep the scroll extent and layout fixed while the fingers move.
      // Clamp to the same centered margins and scroll limits as the final stage.
      const {left, top, w, h, fullWidth, fullHeight, originX, originY} = pinch.viewport;
      const sw = Math.ceil(width * value), sh = Math.ceil(height * value);
      const fits = sw <= fullWidth && sh <= fullHeight;
      const offset = (position, size, space) => size <= space
        ? (space - size) / 2 : Math.max(space - size, Math.min(0, position));
      const dx = offset(x - left - anchor.x * value, sw, fits ? fullWidth : w) - originX;
      const dy = offset(y - top - anchor.y * value, sh, fits ? fullHeight : h) - originY;
      stage.style.setProperty('transform', `translate(${dx}px, ${dy}px) scale(${value / scale})`);
      pinch.last = pendingZoom;
      pendingZoom = null;
      return;
    }
    zoom(value);
    const rect = board.getBoundingClientRect();
    frame.scrollLeft += rect.left + anchor.x * scale - x;
    frame.scrollTop += rect.top + anchor.y * scale - y;
  }
  function queueZoom(value, anchor, x, y) {
    pendingZoom = {value: clampScale(value), anchor, x, y};
    if (!doc.defaultView.requestAnimationFrame) return flushZoom();
    if (zoomScheduled) return;
    zoomScheduled = true;
    doc.defaultView.requestAnimationFrame(() => {
      zoomScheduled = false;
      flushZoom();
    });
  }
  frame.addEventListener('wheel', event => {
    if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey
        || event.shiftKey || event.altKey || pinch) return;
    const { deltaMode, deltaY, deltaX, clientX, clientY } = event;
    if (!deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return;
    const currentScale = pendingZoom?.value ?? scale;
    if (deltaY > 0 ? currentScale === minimum : currentScale === 3) return;
    event.preventDefault();
    // One typical wheel tick is three lines or about 100 CSS pixels.
    const unit = deltaMode === 1 ? 1 / 3 : deltaMode === 2 ? 1 : 1 / 100;
    const ticks = Math.max(-1, Math.min(1, deltaY * unit));
    // Accumulate every tick. A moving pointer needs a fresh anchor.
    if (pendingZoom && (pendingZoom.x !== clientX || pendingZoom.y !== clientY)) flushZoom();
    queueZoom(currentScale * 1.2 ** -ticks, pendingZoom?.anchor ?? boardPoint(clientX, clientY), clientX, clientY);
  }, { passive: false });

  function finishPinch() {
    if (!pinch) return;
    const last = pendingZoom ?? pinch.last;
    pinch = null;
    stage.style.setProperty('transform', '');
    stage.style.setProperty('will-change', '');
    frame.style.setProperty('overflow-x', '');
    frame.style.setProperty('overflow-y', '');
    pendingZoom = last;
    flushZoom();
  }
  function gesture(event) {
    if (event.touches.length === 1 && event.type === 'touchstart') ignoreClickUntil = 0;
    if (!zoomable || event.touches.length !== 2 || event.type === 'touchcancel') {
      const ending = pinch && event.type === 'touchend';
      finishPinch();
      frame.removeEventListener('touchmove', gesture);
      if (ending) {
        ignoreClickUntil = Date.now() + 500;
        if (fitted) frame.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    if (event.cancelable) event.preventDefault();
    ignoreClickUntil = Date.now() + 500;
    const [a, b] = event.touches;
    const distance = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    const x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2;
    if (!pinch) {
      flushZoom();
      const rect = board.getBoundingClientRect();
      pinch = {distance, scale, x:(x - rect.left) / scale, y:(y - rect.top) / scale};
      if (frame.clientWidth && frame.clientHeight) {
        const {left, top, width: fullWidth, height: fullHeight} = frame.getBoundingClientRect();
        pinch.viewport = {left, top, w:frame.clientWidth, h:frame.clientHeight,
          fullWidth, fullHeight,
          originX:rect.left - left, originY:rect.top - top};
        // A transformed stage can introduce scrollbars and shift auto margins.
        // Keep the original scrollport until the final size is committed.
        const horizontal = frame.scrollWidth > frame.clientWidth;
        const verticalScroll = frame.scrollHeight > frame.clientHeight;
        frame.style.setProperty('overflow-x', horizontal ? 'scroll' : 'hidden');
        frame.style.setProperty('overflow-y', verticalScroll ? 'scroll' : 'hidden');
        stage.style.setProperty('will-change', 'transform');
      }
      frame.addEventListener('touchmove', gesture, {passive:false});
      return;
    }
    queueZoom(pinch.scale * distance / pinch.distance, pinch, x, y);
  }
  for (const name of ['touchstart', 'touchend', 'touchcancel']) {
    frame.addEventListener(name, gesture, { passive: false });
  }
  frame.addEventListener('click', event => {
    if (event.detail && Date.now() < ignoreClickUntil) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  const notes = graph.inventory.filter(row => row.kind === 'map_caution').map(row => {
    const note = element(doc, 'p', 'map-caution', row.note_ja);
    note.setAttribute('data-fact-id', row.id);
    return note;
  });
  const header = doc.querySelector?.('.page-heading');
  const search = graph.search ? [searchPanel(doc, graph.search, header, graph.stages && jumpToWork)] : [];
  const milestones = graph.milestones?.length ? element(doc, 'nav', 'milestones') : null;
  if (milestones) {
    milestones.setAttribute('aria-label', 'MCUの主な合流点');
    for (const id of graph.milestones) {
      const jump = element(doc, 'button', '', works.get(id).title_ja);
      jump.setAttribute('type', 'button');
      jump.setAttribute('data-jump-work', id);
      jump.addEventListener('click', () => {
        select(id);
        buttons.get(id).scrollIntoView?.({ block: 'nearest', inline: 'center' });
      });
      milestones.append(jump);
    }
  }
  const watch = graph.search && mountWatch({
    jumpToWork, endStarter,
    localEdges: graph.stages ? null : graph.edges,
    viewingRoutes: graph.viewing_routes,
    officialGuides: graph.official_guides,
    openSearch: () => {
      const panel = search[0];
      if (panel.getAttribute('data-open') !== 'true') header?.querySelector('.search-toggle')?.click();
      panel.querySelector('input').focus();
    },
    runtimes: graph.runtimes, synopses: graph.synopses, mapWorks: works, browseLane: browse && (id => browse(laneByWork.get(id))),
    doc, shell, controls: header || controls, frame, buttons, catalogue: graph.search, element, steps, select,
  });
  if (watch && graph.stages) intro.append(watch.resume);
  if (watch) steps.append(toggleZoom);
  if (watch && !graph.stages) {
    intro.append(element(doc, 'span', 'scope-note', watch.hasOmissions
      ? '系列地図 · つながりを一部省略しています'
      : '系列地図 · この系列の作品を表示中'));
  }
  const closeMenu = phoneMenu(doc, shell, watch, fit, reset, milestones);
  if (graph.search) phasePicker(doc, shell, strip, graph.search, graph.stages && jumpToWork, graph.schedule);
  if (watch) {
    if (strip) strip.after(watch.unseen);
    else controls.append(watch.unseen);
  }
  if (header && search.length) {
    header.append(...search);
    header.setAttribute('data-focus', 'true');
    const heading = header.querySelector?.('h1');
    if (heading) {
      heading.setAttribute('aria-label', heading.textContent);
      heading.textContent = 'MARVEL STORY MAP';
    }
  }
  root.replaceChildren(...(header ? [] : search), ...notes, ...(milestones ? [milestones] : []), shell, legend, status, panel);
  const hint = header?.querySelector?.('p');
  if (hint) legend.append(hint);
  frame.addEventListener('click', event => {
    if (event.detail && !event.defaultPrevented && event.target === frame && !dragged && Number.isFinite(event.clientX)) select(null);
  });
  let drag = null;
  let dragged = false;
  board.addEventListener('pointerdown', event => {
    dragged = false;
    if (event.target !== board || event.pointerType !== 'mouse' || event.button !== 0
        || (frame.scrollWidth <= frame.clientWidth && frame.scrollHeight <= frame.clientHeight)) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: frame.scrollLeft, top: frame.scrollTop };
    board.setPointerCapture?.(event.pointerId);
  });
  board.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const delta = drag.x - event.clientX;
    const dy = drag.y - event.clientY || 0;
    if (!dragged && Math.hypot(delta, dy) < 5) return;
    dragged = true;
    frame.scrollLeft = drag.left + delta;
    frame.scrollTop = drag.top + dy;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    board.addEventListener(type, event => {
      if (drag?.id === event.pointerId) drag = null;
    });
  }
  board.addEventListener('click', event => {
    if (event.target === board && !dragged) select(null);
  });

  let geometry;
  function layoutPaths(outer) {
    const boxes = new Map([...buttons].map(([id, button]) => [id, button.getBoundingClientRect()]));
    // Scrolling translates the board and every card together. Only changes
    // relative to the board affect routing, including moves of unrelated obstacles.
    if (geometry && geometry.vertical === vertical &&
        geometry.outer.width === outer.width && geometry.outer.height === outer.height) {
      const previous = geometry.outer;
      let same = true;
      for (const [id, box] of boxes) {
        const old = geometry.boxes.get(id);
        if (old.left - previous.left !== box.left - outer.left ||
            old.top - previous.top !== box.top - outer.top ||
            old.width !== box.width || old.height !== box.height) {
          same = false;
          break;
        }
      }
      if (same) return;
    }
    lines.setAttribute('viewBox', `0 0 ${outer.width} ${outer.height}`);
    locator?.layout(outer, boxes);
    const usedTracks = [];
    for (const edge of graph.edges) {
      const sources = incoming.get(edge.target_work_id);
      const fraction = (sources.indexOf(edge.source_work_id) + 1) / (sources.length + 1);
      const source = boxes.get(edge.source_work_id);
      const target = boxes.get(edge.target_work_id);
      const obstacles = [...boxes.values()].filter(box => box !== source && box !== target);
      const d = edgePath(source, target, outer, vertical, fraction, obstacles, usedTracks);
      paths.get(edge.edge_id).setAttribute('d', d);
    }
    geometry = {outer, boxes, vertical};
  }

  let measuredWidth;
  function sizeFrame(viewport) {
    const screen = doc.defaultView.innerHeight || height;
    const top = viewport.top + (doc.fullscreenElement === shell ? 0 : doc.defaultView.scrollY || 0);
    const footer = dock.offsetHeight || Math.max(controls.offsetHeight || 0, steps.hidden ? 0 : steps.offsetHeight || 0);
    const room = Math.floor(Math.max(120, screen - top - footer - 12));
    frame.style.setProperty('height', room + 'px');
    frame.style.setProperty('max-height', room + 'px');
    const fitHeight = vertical ? Math.min(room, screen * .75) : room;
    const available = Math.floor(viewport.width);
    minimum = Math.min(1, (vertical ? frame.clientWidth || available : available) / width, fitHeight / height);
  }

  // Opening the detail bar changes the available space, not the grid. Board
  // and card ResizeObserver entries still trigger a full geometry pass.
  function resizeFrame() {
    const viewport = frame.getBoundingClientRect();
    if (!width || !height || vertical !== phoneWidth.matches ||
        measuredWidth !== Math.floor(viewport.width)) return draw();
    sizeFrame(viewport);
    if (!pinch) {
      flushZoom();
      zoom(fitted ? minimum : scale);
    }
  }

  function draw() {
    finishPinch();
    flushZoom();
    if (vertical !== phoneWidth.matches) {
      vertical = phoneWidth.matches;
      if (!vertical) closeMenu?.();
      arrow.setAttribute('orient', vertical ? '90' : '0');
      fitted = !vertical || (!!graph.stages && !selected);
      scale = 1;
      pinch = null;
      const tracks = vertical ? graph.lanes.length : last + (graph.stages ? 1 : 0);
      const minimum = !vertical ? '7.5rem' : graph.lanes.length > 4 ? '4.25rem' : '0';
      const columns = Array.from({length:tracks}, (_, i) => {
        const space = !vertical && approachByColumn.get(i + 1);
        return space ? `minmax(calc(7.5rem + ${space}px), 1fr)` : `minmax(${minimum}, 1fr)`;
      });
      board.style.setProperty('grid-template-columns', columns.join(' '));
      board.style.setProperty('--extra', [...approachByColumn.values()].reduce((a,b) => a+b, 0) + 'px');
      board.style.setProperty('--lanes', String(graph.lanes.length));
      board.setAttribute('data-many-lanes', String(graph.lanes.length > 4));
      board.style.setProperty('--stages', String(vertical ? last : tracks));
      for (const { node, desktop, phone } of slots) {
        const [column, row] = vertical ? phone : desktop;
        node.style.setProperty('grid-column', String(column));
        node.style.setProperty('grid-row', String(!vertical && graph.stages ? Math.ceil(row / 2) : row));
      }
      if (rail) {
        const axis = laneIndex.get(mainLane) + 1;
        rail.style.setProperty('grid-column', vertical ? String(axis) : '1 / -1');
        rail.style.setProperty('grid-row', vertical ? `1 / span ${last + 1}` : String(axis));
      }
    }
    zoomable = vertical || coarse.matches;
    // Measure in unscaled board coordinates so SVG paths and cards share one transform.
    board.style.setProperty('transform', '');
    const viewport = frame.getBoundingClientRect();
    const available = Math.floor(viewport.width);
    measuredWidth = available;
    board.style.setProperty('width', available ? available + 'px' : '');
    const outer = board.getBoundingClientRect();
    if (outer.width && outer.height) {
      if (width !== outer.width || height !== outer.height) pinch = null;
      width = outer.width;
      height = outer.height;
      sizeFrame(viewport);
    }
    const overflow = frame.scrollWidth > frame.clientWidth;
    frame.setAttribute('tabindex', overflow ? '0' : '-1');
    board.setAttribute('data-pannable', String(overflow));
    direction.textContent = vertical
      ? (overflow ? '下へたどる ↓　左右に動かして系列を見る ↔' : '下へたどる ↓')
      : '右へたどる →';
    if (!outer.width || !outer.height) return;
    layoutPaths(outer);
    zoom(fitted ? minimum : scale);
  }

  function frameStarter(ids) {
    const boxes = ids.map(key => buttons.get(key).getBoundingClientRect());
    const bounds = board.getBoundingClientRect();
    const left = Math.min(...boxes.map(b => b.left));
    const top = Math.min(...boxes.map(b => b.top));
    const w = Math.max(...boxes.map(b => b.left + b.width)) - left;
    const h = Math.max(...boxes.map(b => b.top + b.height)) - top;
    if (!w || !h || !frame.clientWidth || !frame.clientHeight) return;
    const x = (left - bounds.left + w / 2) / scale;
    const y = (top - bounds.top + h / 2) / scale;
    zoom(Math.min(1.3, (frame.clientWidth - 42) * scale / w, (frame.clientHeight - 60) * scale / h));
    frame.scrollLeft = stage.offsetLeft + x * scale - frame.clientWidth / 2;
    frame.scrollTop = y * scale - frame.clientHeight / 2;
  }

  let previousLit = new Set();
  function select(id, guide = null) {
    starter = guide;
    const guided = Boolean(starter);
    const guideIds = starter?.goal ? [...starter.ids, starter.goal] : starter?.ids;
    const route = guided ? {
      workIds: guideIds,
      edgeIds: graph.edges.filter(e => guideIds.includes(e.source_work_id) &&
        guideIds.includes(e.target_work_id)).map(e => e.edge_id),
    } : resolve(id);
    starterBar.hidden = !guided;
    if (guided) resume.textContent = [starter.title, starter.levelName, '一覧 ›'].filter(Boolean).join('　');
    selected = id;
    hidePeek();
    intro.hidden = Boolean(id || guided);
    const lane = laneByWork.get(id);
    watch?.setWork(id, lanes.get(lane)?.label_ja, laneColors.get(lane));
    for (const [link, page] of tabs) {
      const carriesWork = id && (link === current || graph.related_maps?.[id]?.some(map => map.page === page));
      setChanged(link, 'href', carriesWork ? page + '?work=' + encodeURIComponent(id) : page);
    }
    const { location, history } = doc.defaultView;
    if (location && history && /^https?:$/.test(location.protocol)) {
      const url = new URL(location.href);
      if (['start', 'purpose', 'tour', 'watch'].includes(url.searchParams.get('guide'))) url.searchParams.delete('guide');
      if (id) url.searchParams.set('work', id);
      else url.searchParams.delete('work');
      if (url.href !== location.href) {
        try {
          history.replaceState(history.state, '', url.href);
        } catch (error) {
          console.warn('選択をURLに反映できませんでした。', error);
        }
      }
    }
    const litWorks = new Set(route.workIds);
    const litEdges = new Set(route.edgeIds);
    setChanged(board, 'data-has-selection', Boolean(id || guided));
    for (const [key, node] of buttons) {
      setChanged(node, 'aria-pressed', key === id);
      setChanged(node, 'data-lit', litWorks.has(key));
      if (guided && litWorks.has(key)) {
        const number = key === starter.goal ? 'G' : String(starter.ids.indexOf(key) + 1);
        node.setAttribute('data-starter-step', number);
        node.style.setProperty('--starter-step', '"' + number + '"');
      } else node.removeAttribute('data-starter-step');
      const emphasis = litWorks.has(key) ? 'route' : id === null && junctions.has(key) ? 'junction' : 'none';
      setChanged(node, 'data-emphasis', emphasis);
    }
    const dim = [], lit = [], moved = new Set();
    for (const [key, path] of paths) {
      const active = litEdges.has(key);
      if (active !== previousLit.has(key)) moved.add(path);
      setChanged(path, 'data-lit', active);
      (active ? lit : dim).push(path);
    }
    // Unchanged paths are already in paint order. Insert only paths switching
    // groups, from back to front so the next sibling is always in place.
    let next = null;
    for (const path of dim.concat(lit).reverse()) {
      if (moved.has(path)) lines.insertBefore(path, next);
      next = path;
    }
    previousLit = litEdges;
    locator?.select(id, litWorks, fitted || guided);
    if (id === null) {
      status.textContent = guided ? starter.title + '。番号は見る順番、線は作品のつながりです。'
        : graph.stages ? '全系列を表示' : '系列地図を表示';
      if (guided) {
        draw();
        frameStarter(guideIds);
      }
      panel.replaceChildren();
      panel.setAttribute('hidden', '');
    } else {
      status.textContent = `${works.get(id).title_ja}を選択。たどれる線は${route.edgeIds.length}本です。`;
      panel.removeAttribute('hidden');
      appendReasons(doc, panel, id, route, graph, works, lanes, relations);
      doc.defaultView.requestAnimationFrame?.(() => {
        if (selected !== id) return;
        resizeFrame();
        const card = buttons.get(id).getBoundingClientRect();
        const bounds = frame.getBoundingClientRect();
        if (card.bottom > bounds.bottom - 20 || card.top < bounds.top + 20) {
          frame.scrollTop += card.top + card.height / 2 - bounds.top - frame.clientHeight * .62;
        }
      });
    }
  }

  select(works.has(initialWork) ? initialWork : null);
  draw();
  if (selected) buttons.get(selected).scrollIntoView?.({ block: 'nearest', inline: 'center' });
  else if (mainLane && vertical && frame.scrollWidth > frame.clientWidth) {
    const entry = buttons.get(lanes.get(mainLane).entry_work_id).getBoundingClientRect();
    const viewport = frame.getBoundingClientRect();
    frame.scrollLeft += entry.left + entry.width / 2 - viewport.left - frame.clientWidth / 2;
  }
  const observer = new doc.defaultView.ResizeObserver(entries => {
    if (!entries || entries.some(({target}) => target === board ||
        target.getAttribute('data-work-id') !== null)) draw();
    else resizeFrame();
  });
  observer.observe(board);
  observer.observe(frame);
  for (const node of [...search, ...notes, milestones, controls, steps, dock, header]) {
    if (node) observer.observe(node);
  }
  doc.defaultView.addEventListener?.('resize', draw);
  for (const button of buttons.values()) observer.observe(button);
  return { select, welcome: watch?.welcome };
}

async function start(root) {
  try {
    const url = new URL(root.getAttribute('data-graph'), import.meta.url);
    url.search = new URL(import.meta.url).search;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const graph = await response.json();
    const params = new URL(location.href).searchParams;
    const work = params.get('work');
    const map = mountMap(root, graph, work);
    if (!location.hash) map.welcome?.(params);
    if (graph.stages && ['start', 'purpose'].includes(params.get('guide'))) {
      root.querySelector('.starter-open')?.click();
      if (params.get('guide') === 'purpose') root.querySelector('.purpose-tab')?.click();
    }
    if (params.get('focus') === '1' && graph.stages && graph.works.some(w => w.work_id === work)) {
      root.querySelector('.map-reset').click();
    }
  } catch (error) {
    console.error(error);
    const notice = element(root.ownerDocument, 'p', '', '相関図を読み込めませんでした。開発用サーバーから開いてください。');
    notice.setAttribute('role', 'alert');
    root.replaceChildren(notice);
  }
}

if (typeof document !== 'undefined') {
  const root = document.getElementById('pilot-map');
  if (root) void start(root);
}
