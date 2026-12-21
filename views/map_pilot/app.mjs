import { createRouteResolver } from './route.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const kinds = {
  sequel: '同じ系列の続編', crossover: '別の世界からの合流', character_context: '人物の共有',
  assembly: '登場人物の合流', story: '物語のつながり', series: 'シリーズをたどる',
  lore: '世界設定の背景',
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
  const last = Math.max(...graph.works.map(work => rank(work.work_id)));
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
  return { ranks, incoming, outgoing, last };
}

function isProvisional(relation) {
  return relation.fact_refs.some(fact => fact.fact_table === 'work_relations.csv'
    && fact.verification_status === 'legacy_seed');
}

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function edgePath(source, target, board, vertical, fraction) {
  const gap = 5;
  if (vertical) {
    const x1 = source.left + source.width / 2 - board.left;
    const y1 = source.bottom - board.top + gap;
    const x2 = target.left + target.width * fraction - board.left;
    const y2 = target.top - board.top - gap;
    const mid = (y1 + y2) / 2;
    return `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`;
  }
  const x1 = source.right - board.left + gap;
  const y1 = source.top + source.height / 2 - board.top;
  const x2 = target.left - board.left - gap;
  const y2 = target.top + target.height * fraction - board.top;
  const mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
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
    const review = isProvisional(relation) ? '（視聴の参考・出典確認中）' : '';
    item.append(element(doc, 'p', '', `${kinds[edge.kind]}${review} · ${edge.explanation_ja}`));
    if (edge.anchor_note_ja) item.append(element(doc, 'p', 'anchor-note', edge.anchor_note_ja));
    const links = new Map();
    for (const fact of relation.fact_refs) {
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

function searchPanel(doc, works) {
  const panel = element(doc, 'section', 'work-search');
  panel.setAttribute('role', 'search');
  const input = element(doc, 'input');
  input.setAttribute('type', 'search');
  input.setAttribute('aria-label', 'すべての地図から作品を検索');
  input.setAttribute('placeholder', '作品名を検索（日本語・英語）');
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
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing) {
      input.value = '';
      update();
    }
  });
  panel.append(input, status, results);
  return panel;
}

export function mountMap(root, graph, initialWork = null) {
  if (graph.schema_version !== 1) throw new Error('unsupported pilot graph schema');
  const doc = root.ownerDocument;
  const resolve = createRouteResolver(graph);
  const works = new Map(graph.works.map(work => [work.work_id, work]));
  const lanes = new Map(graph.lanes.map(lane => [lane.lane_id, lane]));
  const relations = new Map(graph.relations.map(relation => [relation.relation_id, relation]));
  const cautions = new Map(graph.inventory.filter(row => row.kind === 'work_caution').map(row => [row.id, row.note_ja]));
  const board = element(doc, 'div', 'map-board');
  board.setAttribute('role', 'group');
  board.setAttribute('aria-label', '系列ごとの作品と合流点');
  const lines = doc.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'map-lines');
  lines.setAttribute('aria-hidden', 'true');
  const defs = doc.createElementNS(SVG, 'defs');
  const arrow = doc.createElementNS(SVG, 'marker');
  arrow.setAttribute('id', 'pilot-map-arrow');
  arrow.setAttribute('viewBox', '0 0 8 8');
  arrow.setAttribute('refX', '8');
  arrow.setAttribute('refY', '4');
  arrow.setAttribute('markerWidth', '7');
  arrow.setAttribute('markerHeight', '7');
  arrow.setAttribute('markerUnits', 'userSpaceOnUse');
  arrow.setAttribute('orient', 'auto');
  const tip = doc.createElementNS(SVG, 'path');
  tip.setAttribute('d', 'M0,0 L8,4 L0,8 Z');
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
  const colors = ['var(--raimi)', 'var(--mcu)', 'var(--webb)', '#e6c67a'];
  const laneColors = new Map(graph.lanes.map((lane, i) => [lane.lane_id, colors[i % colors.length]]));
  const slots = [];
  const phoneWidth = doc.defaultView.matchMedia('(max-width: 680px)');
  let vertical;
  let selected = null;

  graph.lanes.forEach((lane, laneIndex) => {
    const number = laneIndex + 1;
    const label = element(doc, 'h2', 'lane-label', lane.label_ja);
    label.setAttribute('data-lane', lane.lane_id);
    label.style.setProperty('--route', laneColors.get(lane.lane_id));
    const start = ranks.get(lane.entry_work_id);
    slots.push({ node: label, desktop: [start, 2 * number - 1], phone: [number, start] });
    board.append(label);
    lane.work_ids.forEach(id => {
      const work = works.get(id);
      const button = element(doc, 'button', 'work-node');
      button.setAttribute('type', 'button');
      button.setAttribute('data-work-id', id);
      button.setAttribute('data-lane', lane.lane_id);
      button.style.setProperty('--route', laneColors.get(lane.lane_id));
      const entry = lane.entry_work_id === id;
      const junction = junctions.has(id);
      const split = outgoing.get(id).length > 1;
      const level = ranks.get(id);
      const wide = junction && level === last && incoming.get(id).every(source => ranks.get(source) === level - 1)
        && [...ranks.values()].filter(rank => rank === level).length === 1;
      if (junction) button.setAttribute('data-junction', 'true');
      if (wide) button.setAttribute('data-wide', 'true');
      const meta = [work.year, work.release_label, entry ? '入口' : null, junction ? '合流点' : null, split ? '分岐' : null].filter(Boolean).join(' · ');
      button.append(element(doc, 'span', 'work-title', work.title_ja), element(doc, 'span', 'work-meta', meta));
      if (cautions.has(id)) button.append(element(doc, 'span', 'work-caution', cautions.get(id)));
      slots.push({
        node: button,
        desktop: [level, 2 * number],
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
    } else if (edge.kind === 'story' && source !== laneByWork.get(edge.target_work_id)) {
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
    path.style.setProperty('--route', laneColors.get(laneByWork.get(edge.source_work_id)));
    if (isProvisional(relations.get(edge.relation_id))) path.setAttribute('data-review', 'legacy_seed');
    path.setAttribute('marker-end', 'url(#pilot-map-arrow)');
    paths.set(edge.edge_id, path);
    lines.append(path);
  }

  const legend = element(doc, 'div', 'map-legend');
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
  frame.append(board);
  const notes = graph.inventory.filter(row => row.kind === 'map_caution').map(row => {
    const note = element(doc, 'p', 'map-caution', row.note_ja);
    note.setAttribute('data-fact-id', row.id);
    return note;
  });
  const search = graph.search ? [searchPanel(doc, graph.search)] : [];
  root.replaceChildren(...search, ...notes, frame, legend, status, panel);
  let drag = null;
  let dragged = false;
  board.addEventListener('pointerdown', event => {
    dragged = false;
    if (event.target !== board || event.pointerType !== 'mouse' || event.button !== 0
        || frame.scrollWidth <= frame.clientWidth) return;
    drag = { id: event.pointerId, x: event.clientX, left: frame.scrollLeft };
    board.setPointerCapture?.(event.pointerId);
  });
  board.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const delta = drag.x - event.clientX;
    if (!dragged && Math.abs(delta) < 5) return;
    dragged = true;
    frame.scrollLeft = drag.left + delta;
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
      const tracks = vertical ? graph.lanes.length : last;
      const minimum = !vertical ? '7.5rem' : graph.lanes.length > 4 ? '4.25rem' : '0';
      board.style.setProperty('grid-template-columns',
        `repeat(${tracks}, minmax(${minimum}, 1fr))`);
      board.style.setProperty('--lanes', String(graph.lanes.length));
      board.setAttribute('data-many-lanes', String(graph.lanes.length > 4));
      board.style.setProperty('--stages', String(last));
      for (const { node, desktop, phone } of slots) {
        const [column, row] = vertical ? phone : desktop;
        node.style.setProperty('grid-column', String(column));
        node.style.setProperty('grid-row', String(row));
      }
    }
    const outer = board.getBoundingClientRect();
    const overflow = frame.scrollWidth > frame.clientWidth;
    frame.setAttribute('tabindex', overflow ? '0' : '-1');
    board.setAttribute('data-pannable', String(overflow));
    direction.textContent = vertical
      ? (overflow ? '下へたどる ↓　左右に動かして系列を見る ↔' : '下へたどる ↓')
      : '右へたどる →';
    if (!outer.width || !outer.height) return;
    lines.setAttribute('viewBox', `0 0 ${outer.width} ${outer.height}`);
    const boxes = new Map([...buttons].map(([id, button]) => [id, button.getBoundingClientRect()]));
    for (const edge of graph.edges) {
      const sources = incoming.get(edge.target_work_id);
      const fraction = (sources.indexOf(edge.source_work_id) + 1) / (sources.length + 1);
      const d = edgePath(boxes.get(edge.source_work_id), boxes.get(edge.target_work_id), outer, vertical, fraction);
      paths.get(edge.edge_id).setAttribute('d', d);
    }
  }

  function select(id) {
    const route = resolve(id);
    selected = id;
    const litWorks = new Set(route.workIds);
    const litEdges = new Set(route.edgeIds);
    board.setAttribute('data-has-selection', String(id !== null));
    for (const [key, node] of buttons) {
      node.setAttribute('aria-pressed', String(key === id));
      node.setAttribute('data-lit', String(litWorks.has(key)));
      const emphasis = litWorks.has(key) ? 'route' : id === null && junctions.has(key) ? 'junction' : 'none';
      node.setAttribute('data-emphasis', emphasis);
    }
    for (const [key, path] of paths) path.setAttribute('data-lit', String(litEdges.has(key)));
    if (id === null) {
      status.textContent = '全系列を表示';
      panel.replaceChildren();
      panel.setAttribute('hidden', '');
    } else {
      status.textContent = `${works.get(id).title_ja}を選択。たどれる線は${route.edgeIds.length}本です。`;
      panel.removeAttribute('hidden');
      appendReasons(doc, panel, id, route, graph, works, lanes, relations);
    }
  }

  select(works.has(initialWork) ? initialWork : null);
  draw();
  if (selected) buttons.get(selected).scrollIntoView?.({ block: 'nearest', inline: 'center' });
  const observer = new doc.defaultView.ResizeObserver(draw);
  observer.observe(board);
  observer.observe(frame);
  for (const button of buttons.values()) observer.observe(button);
  return { select };
}

async function start(root) {
  try {
    const response = await fetch(new URL(root.getAttribute('data-graph'), import.meta.url));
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
