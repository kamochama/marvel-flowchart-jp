import { createRouteResolver } from './route.mjs?v=c87cf0740e5b';
import { mountWatch } from './watch.mjs?v=c87cf0740e5b';

const SVG = 'http://www.w3.org/2000/svg';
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
  for (let i = 1; i < 100; i++) {
    const t = i / 100;
    const u = 1 - t;
    const at = axis => u ** 3 * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t ** 3 * d[axis];
    const x = at(0), y = at(1);
    if (cards.some(box => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)) return false;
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
  for (const edge of graph.edges.filter(edge => active.has(edge.edge_id))) {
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
    contents.push(item);
  }
  panel.replaceChildren(...contents);
}

function searchPanel(doc, works, header) {
  const panel = element(doc, 'section', 'work-search');
  panel.setAttribute('role', 'search');
  const input = element(doc, 'input');
  input.setAttribute('type', 'search');
  input.setAttribute('aria-label', 'すべての地図から作品を検索');
  input.setAttribute('placeholder', '作品を検索');
  const toggle = element(doc, 'button', 'search-toggle');
  toggle.setAttribute('type', 'button');
  toggle.setAttribute('aria-label', '作品検索');
  toggle.setAttribute('aria-controls', 'work-search');
  panel.setAttribute('id', 'work-search');
  function expand(open) {
    toggle.setAttribute('aria-expanded', String(open));
    panel.setAttribute('data-open', String(open));
  }
  expand(false);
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
  const results = element(doc, 'div', 'search-results');
  const status = element(doc, 'p', 'search-status');
  status.setAttribute('aria-live', 'polite');
  function normalize(value) {
    return value.normalize('NFKC').toLowerCase().replace(/[ぁ-ゖ]/gu,
      ch => String.fromCodePoint(ch.codePointAt(0) + 96)).replace(/[^\p{L}\p{N}]/gu, '');
  }
  const index = works.map(work => ({
    work, keys: [work.title, work.english, ...work.aliases.split('|')].map(normalize),
  }));
  function update() {
    const query = normalize(input.value);
    const matches = query ? index.filter(item => item.keys.some(key => key.includes(query))) : [];
    status.textContent = !query ? '' : matches.length ? matches.length + '作品' : 'この地図集には見つかりませんでした。';
    results.replaceChildren(...matches.flatMap(({ work }) => work.maps.map(map => {
      const hit = element(doc, 'a', 'search-hit', work.title);
      hit.setAttribute('href', map.page + '?work=' + encodeURIComponent(work.id));
      hit.append(element(doc, 'span', '', map.label + ' →'));
      return hit;
    })));
  }
  input.addEventListener('input', update);
  input.addEventListener('keydown', closeSearch);
  results.addEventListener('keydown', closeSearch);
  function closeSearch(event) {
    if (event.key === 'Escape' && !event.isComposing) {
      input.value = '';
      update();
      expand(false);
      if (toggle.offsetWidth) toggle.focus();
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
  drawer.append(head, action('drawer-plans', '★  見たい・予習リスト', watch.showList),
    element(doc, 'h3', '', '地図の表示'), tools);
  if (milestones) {
    drawer.append(element(doc, 'h3', '', 'MCUの合流点へ移動'));
    for (const jump of milestones.children) {
      drawer.append(action('drawer-jump', jump.textContent, () => jump.click()));
    }
  }
  drawer.append(element(doc, 'h3', '', '使い方'),
    element(doc, 'p', '', 'PCではホイールで拡大・縮小、ドラッグで移動。右クリックで作品メニューを開けます。'),
    element(doc, 'p', '', '作品をタップすると、そこまでの道が光ります。もう一度タップすると選択を解除できます。'),
    element(doc, 'p', '', '長押しで「見たい」に追加したり、視聴済みにチェックを付けたりできます。2本指で地図を拡大・縮小できます。'));
  const legacy = doc.querySelector('.page-heading > .overview-link');
  if (legacy) drawer.append(legacy.cloneNode(true));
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

export function mountMap(root, graph, initialWork = null) {
  if (graph.schema_version !== 1) throw new Error('unsupported pilot graph schema');
  if (graph.previews?.length) graph = {...graph, edges: [...graph.edges, ...graph.previews]};
  const doc = root.ownerDocument;
  const tabs = [...(doc.querySelectorAll?.('.map-tabs a') ?? [])].map(link => [link, link.getAttribute('href')]);
  const current = doc.querySelector?.('.map-tabs [aria-current="page"]');
  const strip = doc.querySelector?.('.map-tabs');
  if (strip) {
    const arrows = strip.parentElement.querySelectorAll('button');
    arrows.forEach((button, i) => button.addEventListener('click', () => {
      strip.scrollBy({ left: (i ? 1 : -1) * strip.clientWidth * .7 });
    }));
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
  const laneColors = new Map(graph.lanes.map((lane, i) =>
    [lane.lane_id, lane.lane_id === mainLane ? 'var(--mcu)' : colors[i % colors.length]]));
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

  for (const edge of graph.edges) {
    const source = laneByWork.get(edge.source_work_id);
    if (edge.kind === 'lore' && isProvisional(relations.get(edge.relation_id))) {
      buttons.get(edge.target_work_id).append(element(doc, 'span', 'work-caution', '世界設定の背景は出典確認中'));
    } else if (['side_story', 'spinoff', 'bridge'].includes(edge.kind)) {
      buttons.get(edge.target_work_id).append(element(doc, 'span', 'work-context', kinds[edge.kind]));
    } else if (!graph.stages && edge.kind === 'story' && source !== laneByWork.get(edge.target_work_id)) {
      buttons.get(edge.target_work_id).append(element(doc, 'span', 'work-context', lanes.get(source).label_ja + 'との接点'));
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
  dock.append(steps, controls);
  shell.append(frame, dock);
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

  function zoom(value) {
    scale = Math.max(minimum, Math.min(3, value));
    fitted = scale === minimum;
    fit.setAttribute('aria-current', String(fitted));
    reset.setAttribute('aria-current', String(!fitted && scale === 1));
    smaller.disabled = fitted;
    larger.disabled = scale === 3;
    board.style.setProperty('transform', 'scale(' + scale + ')');
    stage.style.setProperty('width', Math.ceil(width * scale) + 'px');
    stage.style.setProperty('height', Math.ceil(height * scale) + 'px');
    percent.textContent = Math.round(scale * 100) + '%';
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
    buttons.get(target).scrollIntoView?.({ block: 'nearest', inline: 'center' });
  });

  function boardPoint(x, y) {
    const rect = board.getBoundingClientRect();
    return { x: (x - rect.left) / scale, y: (y - rect.top) / scale };
  }
  function zoomAt(value, anchor, x, y) {
    zoom(value);
    const rect = board.getBoundingClientRect();
    frame.scrollLeft += rect.left + anchor.x * scale - x;
    frame.scrollTop += rect.top + anchor.y * scale - y;
  }
  frame.addEventListener('wheel', event => {
    if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey
        || event.shiftKey || event.altKey || pinch) return;
    const { deltaMode, deltaY, deltaX, clientX, clientY } = event;
    if (!deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return;
    if (deltaY > 0 ? fitted : scale === 3) return;
    event.preventDefault();
    // One typical wheel tick is three lines or about 100 CSS pixels.
    const unit = deltaMode === 1 ? 1 / 3 : deltaMode === 2 ? 1 : 1 / 100;
    const ticks = Math.max(-1, Math.min(1, deltaY * unit));
    zoomAt(scale * 1.2 ** -ticks, boardPoint(clientX, clientY), clientX, clientY);
  }, { passive: false });

  function gesture(event) {
    if (event.touches.length === 1 && event.type === 'touchstart') ignoreClickUntil = 0;
    if (!zoomable || event.touches.length !== 2 || event.type === 'touchcancel') {
      if (pinch && event.type === 'touchend') {
        ignoreClickUntil = Date.now() + 500;
        if (fitted) frame.scrollIntoView?.({ block: 'nearest' });
      }
      pinch = null;
      return;
    }
    if (event.cancelable) event.preventDefault();
    ignoreClickUntil = Date.now() + 500;
    const [a, b] = event.touches;
    const distance = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    const x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2;
    if (!pinch) {
      pinch = { distance, scale, ...boardPoint(x, y) };
      return;
    }
    zoomAt(pinch.scale * distance / pinch.distance, pinch, x, y);
  }
  for (const name of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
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
  const search = graph.search ? [searchPanel(doc, graph.search, header)] : [];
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
    doc, shell, controls: header || controls, frame, buttons, catalogue: graph.search, element, steps, select,
  });
  const closeMenu = phoneMenu(doc, shell, watch, fit, reset, milestones);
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
  current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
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

  function draw() {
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
      board.style.setProperty('--stages', String(last));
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
    board.style.setProperty('width', available ? available + 'px' : '');
    const outer = board.getBoundingClientRect();
    if (outer.width && outer.height) {
      if (width !== outer.width || height !== outer.height) pinch = null;
      width = outer.width;
      height = outer.height;
      const screen = doc.defaultView.innerHeight || height;
      const top = viewport.top + (doc.fullscreenElement === shell ? 0 : doc.defaultView.scrollY || 0);
      const footer = dock.offsetHeight || Math.max(controls.offsetHeight || 0, steps.hidden ? 0 : steps.offsetHeight || 0);
      const room = Math.floor(Math.max(120, screen - top - footer - 12));
      frame.style.setProperty('height', room + 'px');
      frame.style.setProperty('max-height', room + 'px');
      const fitHeight = vertical ? Math.min(room, screen * .75) : room;
      minimum = Math.min(1, (vertical ? frame.clientWidth || available : available) / width, fitHeight / height);
    }
    const overflow = frame.scrollWidth > frame.clientWidth;
    frame.setAttribute('tabindex', overflow ? '0' : '-1');
    board.setAttribute('data-pannable', String(overflow));
    direction.textContent = vertical
      ? (overflow ? '下へたどる ↓　左右に動かして系列を見る ↔' : '下へたどる ↓')
      : '右へたどる →';
    if (!outer.width || !outer.height) return;
    lines.setAttribute('viewBox', `0 0 ${outer.width} ${outer.height}`);
    const usedTracks = [];
    const boxes = new Map([...buttons].map(([id, button]) => [id, button.getBoundingClientRect()]));
    for (const edge of graph.edges) {
      const sources = incoming.get(edge.target_work_id);
      const fraction = (sources.indexOf(edge.source_work_id) + 1) / (sources.length + 1);
      const source = boxes.get(edge.source_work_id);
      const target = boxes.get(edge.target_work_id);
      const obstacles = [...boxes.values()].filter(box => box !== source && box !== target);
      const d = edgePath(source, target, outer, vertical, fraction, obstacles, usedTracks);
      paths.get(edge.edge_id).setAttribute('d', d);
    }
    zoom(fitted ? minimum : scale);
  }

  function select(id) {
    const route = resolve(id);
    selected = id;
    watch?.setWork(id);
    for (const [link, page] of tabs) {
      const carriesWork = id && (link === current || graph.related_maps?.[id]?.some(map => map.page === page));
      link.setAttribute('href', carriesWork ? page + '?work=' + encodeURIComponent(id) : page);
    }
    const { location, history } = doc.defaultView;
    if (location && history && /^https?:$/.test(location.protocol)) {
      const url = new URL(location.href);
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
    board.setAttribute('data-has-selection', String(id !== null));
    for (const [key, node] of buttons) {
      node.setAttribute('aria-pressed', String(key === id));
      node.setAttribute('data-lit', String(litWorks.has(key)));
      const emphasis = litWorks.has(key) ? 'route' : id === null && junctions.has(key) ? 'junction' : 'none';
      node.setAttribute('data-emphasis', emphasis);
    }
    const dim = [], lit = [];
    for (const [key, path] of paths) {
      const active = litEdges.has(key);
      path.setAttribute('data-lit', String(active));
      (active ? lit : dim).push(path);
    }
    // SVG paints later paths on top. Preserve the original order within each group.
    lines.replaceChildren(defs, ...dim, ...lit);
    if (id === null) {
      status.textContent = '全系列を表示';
      panel.replaceChildren();
      panel.setAttribute('hidden', '');
    } else {
      status.textContent = `${works.get(id).title_ja}を選択。たどれる線は${route.edgeIds.length}本です。`;
      panel.removeAttribute('hidden');
      appendReasons(doc, panel, id, route, graph, works, lanes, relations);
      doc.defaultView.requestAnimationFrame?.(() => {
        if (selected !== id) return;
        draw();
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
  const observer = new doc.defaultView.ResizeObserver(draw);
  observer.observe(board);
  observer.observe(frame);
  for (const node of [...search, ...notes, milestones, controls, steps, dock, header]) {
    if (node) observer.observe(node);
  }
  doc.defaultView.addEventListener?.('resize', draw);
  for (const button of buttons.values()) observer.observe(button);
  return { select };
}

async function start(root) {
  try {
    const url = new URL(root.getAttribute('data-graph'), import.meta.url);
    url.search = new URL(import.meta.url).search;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    mountMap(root, await response.json(), new URL(location.href).searchParams.get('work'));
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
