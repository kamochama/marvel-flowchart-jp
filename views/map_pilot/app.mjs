import { createRouteResolver } from './route.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const kinds = { sequel: '同じ系列の続編', crossover: '別の世界からの合流', character_context: '人物の共有' };

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function edgePath(source, target, board, vertical) {
  const gap = 5;
  if (vertical) {
    const x1 = source.left + source.width / 2 - board.left;
    const y1 = source.bottom - board.top + gap;
    const x2 = target.left + target.width / 2 - board.left;
    const y2 = target.top - board.top - gap;
    const mid = (y1 + y2) / 2;
    return `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`;
  }
  const x1 = source.right - board.left + gap;
  const y1 = source.top + source.height / 2 - board.top;
  const x2 = target.left - board.left - gap;
  const y2 = target.top + target.height / 2 - board.top;
  const mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
}

function appendReasons(doc, panel, selected, route, graph, works, lanes, relations) {
  const target = works.get(selected);
  const heading = element(doc, 'h2', '', target.title_ja);
  const guides = graph.watch_guidance.filter(guide => guide.target_work_id === selected);
  const contents = [heading];
  if (guides.length) {
    const list = element(doc, 'ul', 'watch-guidance');
    for (const guide of guides) {
      const label = lanes.get(guide.lane_id).label_ja;
      list.append(element(doc, 'li', '', `${label} · ${guide.note_ja}`));
    }
    contents.push(list);
  } else if (!route.edgeIds.length) {
    contents.push(element(doc, 'p', '', 'この地図では、この作品から系列をたどれます。'));
  }
  const active = new Set(route.edgeIds);
  for (const edge of graph.edges.filter(edge => active.has(edge.edge_id))) {
    const from = works.get(edge.source_work_id).title_ja;
    const to = works.get(edge.target_work_id).title_ja;
    const item = element(doc, 'details', 'edge-reason');
    item.append(element(doc, 'summary', '', `${from} → ${to}`));
    item.append(element(doc, 'p', '', `${kinds[edge.kind]} · ${edge.explanation_ja}`));
    if (edge.anchor_note_ja) item.append(element(doc, 'p', 'anchor-note', edge.anchor_note_ja));
    const links = new Map();
    for (const fact of relations.get(edge.relation_id).fact_refs) {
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

export function mountMap(root, graph) {
  if (graph.schema_version !== 1) throw new Error('unsupported pilot graph schema');
  const doc = root.ownerDocument;
  const resolve = createRouteResolver(graph);
  const works = new Map(graph.works.map(work => [work.work_id, work]));
  const lanes = new Map(graph.lanes.map(lane => [lane.lane_id, lane]));
  const relations = new Map(graph.relations.map(relation => [relation.relation_id, relation]));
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
  const junctions = new Set(graph.edges.filter(edge => edge.kind === 'crossover').map(edge => edge.target_work_id));
  const maxLength = Math.max(...graph.lanes.map(lane => lane.work_ids.length));
  const slots = [];
  const phoneWidth = doc.defaultView.matchMedia('(max-width: 680px)');
  let vertical;
  let selected = null;

  graph.lanes.forEach((lane, laneIndex) => {
    const number = laneIndex + 1;
    const label = element(doc, 'h2', 'lane-label', lane.label_ja);
    label.setAttribute('data-lane', lane.lane_id);
    slots.push({ node: label, desktop: ['1 / span 2', 2 * number - 1], phone: [number, 1] });
    board.append(label);
    lane.work_ids.forEach((id, workIndex) => {
      const work = works.get(id);
      const button = element(doc, 'button', 'work-node');
      button.setAttribute('type', 'button');
      button.setAttribute('data-work-id', id);
      button.setAttribute('data-lane', lane.lane_id);
      const entry = lane.entry_work_id === id;
      const junction = junctions.has(id);
      if (junction) button.setAttribute('data-junction', 'true');
      const meta = [work.year, entry ? '入口' : null, junction ? '合流点' : null].filter(Boolean).join(' · ');
      button.append(element(doc, 'span', 'work-title', work.title_ja), element(doc, 'span', 'work-meta', meta));
      slots.push({
        node: button,
        desktop: [junction ? maxLength + 1 : workIndex + 1, 2 * number],
        phone: junction ? ['1 / -1', maxLength + 2] : [number, workIndex + 2],
      });
      button.addEventListener('click', () => select(selected === id ? null : id));
      buttons.set(id, button);
      laneByWork.set(id, lane.lane_id);
      board.append(button);
    });
  });

  for (const edge of graph.edges) {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('data-edge-id', edge.edge_id);
    path.setAttribute('data-kind', edge.kind);
    path.setAttribute('data-lane', laneByWork.get(edge.source_work_id));
    path.setAttribute('marker-end', 'url(#pilot-map-arrow)');
    paths.set(edge.edge_id, path);
    lines.append(path);
  }

  const legend = element(doc, 'div', 'map-legend');
  const direction = element(doc, 'span', 'map-direction');
  legend.append(element(doc, 'span', 'legend-sequel', '同じ系列の続編'),
    element(doc, 'span', 'legend-crossover', '別の世界からの合流'), direction);
  root.replaceChildren(board, legend, status, panel);

  function draw() {
    if (vertical !== phoneWidth.matches) {
      vertical = phoneWidth.matches;
      board.style.setProperty('grid-template-columns',
        `repeat(${vertical ? graph.lanes.length : maxLength + 1}, minmax(0, 1fr))`);
      for (const { node, desktop, phone } of slots) {
        const [column, row] = vertical ? phone : desktop;
        node.style.setProperty('grid-column', String(column));
        node.style.setProperty('grid-row', String(row));
      }
      direction.textContent = vertical ? '下へたどる ↓' : '右へたどる →';
    }
    const outer = board.getBoundingClientRect();
    if (!outer.width || !outer.height) return;
    lines.setAttribute('viewBox', `0 0 ${outer.width} ${outer.height}`);
    const boxes = new Map([...buttons].map(([id, button]) => [id, button.getBoundingClientRect()]));
    for (const edge of graph.edges) {
      paths.get(edge.edge_id).setAttribute('d', edgePath(boxes.get(edge.source_work_id), boxes.get(edge.target_work_id), outer, vertical));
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
      status.textContent = `${works.get(id).title_ja}を選択。前史の線は${route.edgeIds.length}本です。`;
      panel.removeAttribute('hidden');
      appendReasons(doc, panel, id, route, graph, works, lanes, relations);
    }
  }

  select(null);
  draw();
  const observer = new doc.defaultView.ResizeObserver(draw);
  observer.observe(board);
  for (const button of buttons.values()) observer.observe(button);
  return { select };
}

async function start(root) {
  try {
    const response = await fetch(new URL('./graph.json', import.meta.url));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    mountMap(root, await response.json());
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
