import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture, descendants } from './dom-fixture.mjs';
import { mountMap } from '../../views/map_pilot/app.mjs';
import { createRouteResolver } from '../../views/map_pilot/route.mjs';

const load = slug => JSON.parse(readFileSync(join(process.env.ATLAS_DIR, slug + '.json'), 'utf8'));
test('phone drawer opens from the header, hands off to plans and closes on desktop', () => {
  const {root, setWidth} = fixture(390);
  const doc = root.ownerDocument;
  const header = doc.createElement('header');
  header.prepend = node => header.children.unshift(node);
  doc.querySelector = selector => selector === '.page-heading' ? header : null;
  const find = cls => [...descendants(header), ...descendants(root)].find(n => n.className === cls);
  const click = node => node.dispatchEvent(new Event('click'));
  mountMap(root, load('atlas'), 'thor-2011');
  const trigger = find('phone-menu-button'), drawer = find('phone-drawer');
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  click(trigger);
  assert.ok(drawer.open);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  click(find('drawer-close'));
  assert.equal(drawer.open, false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  click(trigger);
  click(find('drawer-plans'));
  assert.ok(!drawer.open && find('watch-dialog').open);
  click(find('watch-close'));
  assert.equal(descendants(root).find(n => n.getAttribute('aria-pressed') === 'true').getAttribute('data-work-id'), 'thor-2011');
  click(trigger);
  click(find('drawer-jump'));
  assert.equal(descendants(root).find(n => n.getAttribute('aria-pressed') === 'true').getAttribute('data-work-id'), 'the-avengers-2012');
  assert.ok(!drawer.open);
  click(trigger);
  setWidth(1080);
  assert.ok(!drawer.open);
});

test('a tap exposes direct neighbours and a complete plan without a context menu', () => {
  const {root} = fixture(390);
  const graph = load('spider_man');
  const find = cls => descendants(root).find(n => n.className === cls);
  const click = node => node.dispatchEvent(new Event('click'));
  const card = id => descendants(root).find(n => n.getAttribute('data-work-id') === id);
  const {select} = mountMap(root, graph);
  click(card('spider-man-2-2004'));
  assert.equal(find('step-title').textContent, 'スパイダーマン2');
  click(find('step-before'));
  assert.equal(find('step-link').getAttribute('data-step-id'), 'spider-man-2002');
  click(find('step-link'));
  assert.equal(card('spider-man-2002').getAttribute('aria-pressed'), 'true');
  click(find('step-after'));
  assert.equal(find('step-link').getAttribute('data-step-id'), 'spider-man-2-2004');
  click(find('step-link'));
  click(find('step-plan'));
  assert.match(find('watch-next').textContent, /スパイダーマン$/);
  const first = find('watch-check');
  let focused = false;
  const firstRow = find('watch-row');
  firstRow.querySelector = () => ({focus: () => {focused = true;}});
  click(find('watch-next'));
  assert.ok(focused);
  first.checked = true;
  first.dispatchEvent(new Event('change'));
  assert.match(find('watch-next').textContent, /予習完了/);
  assert.equal(find('watch-meter').value, 1);
  first.checked = false;
  first.dispatchEvent(new Event('change'));
  assert.equal(find('watch-meter').value, 0);
  click(find('watch-close'));
  select('spider-man-far-from-home-2019');
  click(find('step-before'));
  assert.ok(descendants(root).some(n => n.getAttribute('href') === 'atlas.html?work=avengers-endgame-2019'));
  click(find('watch-close'));
  select(null);
  assert.equal(find('step-bar').hidden, true);
});

test('watch plans cover all ancestors once across categories, including direct-only bridges', () => {
  const atlas = load('atlas');
  const {root} = fixture(1080);
  mountMap(root, atlas);
  const find = cls => descendants(root).find(n => n.className === cls);
  for (const {work_id: id} of atlas.works) {
    const card = descendants(root).find(n => n.getAttribute('data-work-id') === id);
    const menu = new Event('contextmenu', {cancelable:true});
    card.dispatchEvent(menu);
    assert.ok(menu.defaultPrevented);
    find('watch-plan').dispatchEvent(new Event('click'));
    const rows = descendants(root).map(n => n.getAttribute('data-plan-id')).filter(Boolean);
    const expected = new Set([id]);
    for (const work of expected) for (const edge of [...atlas.edges, ...atlas.previews]) {
      if (edge.target_work_id === work) expected.add(edge.source_work_id);
    }
    assert.deepEqual(new Set(rows), expected);
    assert.equal(rows.length, expected.size);
    assert.equal(rows.at(-1), id);
    for (const edge of [...atlas.edges, ...atlas.previews]) if (expected.has(edge.target_work_id)) {
      assert.ok(rows.indexOf(edge.source_work_id) < rows.indexOf(edge.target_work_id));
    }
    find('watch-close').dispatchEvent(new Event('click'));
  }
});

test('long press cancels on motion or pinch, saves goals and shares watched checks', () => {
  const saved = new Map([['marvelJapanWatchedIds.v1', '["spider-man-2002"]']]);
  const open = slug => {
    const {root} = fixture(390);
    const view = root.ownerDocument.defaultView;
    view.localStorage = {getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)};
    let timer;
    view.setTimeout = fn => { timer = fn; return 1; };
    view.clearTimeout = () => { timer = null; };
    mountMap(root, load(slug));
    return {root, tick:()=>timer?.(), find:cls=>descendants(root).find(n=>n.className===cls)};
  };
  const {root, tick, find} = open('spider_man');
  const id = 'spider-man-no-way-home-2021';
  const card = descendants(root).find(n=>n.getAttribute('data-work-id')===id);
  const touch = (name,...xs) => card.dispatchEvent(Object.assign(new Event(name),{touches:xs.map(clientX=>({clientX,clientY:5}))}));
  touch('touchstart',10); touch('touchmove',50); tick();
  assert.ok(!find('watch-plan'));
  touch('touchstart',10); touch('touchstart',10,20); tick();
  assert.ok(!find('watch-plan'));
  touch('touchstart',10); touch('touchcancel'); tick();
  assert.ok(!find('watch-plan'));
  touch('touchstart',10); touch('touchend'); tick();
  assert.ok(!find('watch-plan'));
  touch('touchstart',10); tick(); touch('touchend');
  find('watch-save').dispatchEvent(new Event('click'));
  assert.equal(card.getAttribute('data-wanted'),'true');
  find('watch-plan').dispatchEvent(new Event('click'));
  const rows = descendants(root).filter(n=>n.getAttribute('data-plan-id'));
  assert.ok(rows.some(n=>n.getAttribute('data-plan-id')==='avengers-endgame-2019'));
  assert.equal(rows.find(n=>n.getAttribute('data-plan-id')==='spider-man-2002').getAttribute('data-watched'),'true');
  const checkbox = descendants(rows.at(-1)).find(n=>n.tagName==='input');
  checkbox.checked = true;
  checkbox.dispatchEvent(new Event('change'));
  assert.equal(card.getAttribute('data-watched'),'true');
  const next = open('mcu');
  const restored = descendants(next.root).find(n=>n.getAttribute('data-work-id')===id);
  assert.equal(restored.getAttribute('data-watched'),'true');
  assert.equal(restored.getAttribute('data-wanted'),'true');
  next.find('watch-list').dispatchEvent(new Event('click'));
  assert.equal(next.find('watch-goal').textContent, 'スパイダーマン：ノー・ウェイ・ホーム');
  assert.match(next.find('goal-progress').textContent, /1 \/ 32/);
  next.find('watch-remove').dispatchEvent(new Event('click'));
  assert.ok(!next.find('watch-goal'));
  assert.ok(JSON.parse(saved.get('marvelJapanWatchedIds.v1')).includes(id));
  next.find('watch-close').dispatchEvent(new Event('click'));
  restored.dispatchEvent(new Event('contextmenu', {cancelable:true}));
  const toggle = next.find('watch-check');
  toggle.checked = false;
  toggle.dispatchEvent(new Event('change'));
  assert.equal(restored.getAttribute('data-watched'),'false');
  assert.deepEqual(JSON.parse(saved.get('marvelJapanWatchedIds.v1')), ['spider-man-2002']);
});

test('step quick actions sync storage and dialog controls, while the mobile handle opens or clears the selection', () => {
  const saved = new Map();
  const {root} = fixture(390);
  const view = root.ownerDocument.defaultView;
  view.localStorage = {getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)};
  const map = mountMap(root, load('spider_man'), 'spider-man-no-way-home-2021');
  const find = cls => descendants(root).find(n => n.className === cls);
  const card = descendants(root).find(n => n.getAttribute('data-work-id') === 'spider-man-no-way-home-2021');
  const event = (type, values = {}) => Object.assign(new Event(type, {cancelable:true}), values);
  const want = find('step-want');
  const watched = find('step-watched');
  assert.equal(want.textContent, '☆');
  assert.equal(watched.textContent, '○');
  assert.match(want.getAttribute('aria-label'), /見たい/);
  assert.match(watched.getAttribute('aria-label'), /視聴済み/);
  assert.equal(want.getAttribute('aria-pressed'), 'false');
  assert.equal(watched.getAttribute('aria-pressed'), 'false');
  want.dispatchEvent(new Event('click'));
  watched.dispatchEvent(new Event('click'));
  assert.equal(want.getAttribute('aria-pressed'), 'true');
  assert.equal(watched.getAttribute('aria-pressed'), 'true');
  assert.equal(card.getAttribute('data-wanted'), 'true');
  assert.equal(card.getAttribute('data-watched'), 'true');
  assert.deepEqual(JSON.parse(saved.get('marvelJapanMapGoals.v1')), ['spider-man-no-way-home-2021']);
  assert.deepEqual(JSON.parse(saved.get('marvelJapanWatchedIds.v1')), ['spider-man-no-way-home-2021']);

  card.dispatchEvent(new Event('contextmenu', {cancelable:true}));
  assert.equal(find('watch-save').textContent, '★ 「見たい」から外す');
  assert.equal(find('watch-check').checked, true);
  want.dispatchEvent(new Event('click'));
  watched.dispatchEvent(new Event('click'));
  assert.equal(find('watch-save').textContent, '☆ 「見たい」に追加');
  assert.equal(find('watch-check').checked, false);
  find('watch-close').dispatchEvent(new Event('click'));

  const handle = find('step-handle');
  handle.dispatchEvent(new Event('click'));
  assert.ok(find('watch-dialog').open);
  find('watch-close').dispatchEvent(new Event('click'));
  handle.dispatchEvent(event('pointerdown', {pointerId:1, clientY:200}));
  handle.dispatchEvent(event('pointermove', {pointerId:1, clientY:245}));
  handle.dispatchEvent(event('pointerup', {pointerId:1, clientY:245}));
  assert.equal(find('step-bar').hidden, true);
  assert.equal(find('watch-dialog').open, false);

  map.select('spider-man-no-way-home-2021');
  handle.dispatchEvent(event('pointerdown', {pointerId:2, clientY:240}));
  handle.dispatchEvent(event('pointermove', {pointerId:2, clientY:180}));
  handle.dispatchEvent(event('pointercancel', {pointerId:2, clientY:180}));
  assert.equal(find('step-bar').hidden, false);
  assert.equal(find('watch-dialog').open, false);
  handle.dispatchEvent(event('pointerdown', {pointerId:3, clientY:240}));
  handle.dispatchEvent(event('pointermove', {pointerId:3, clientY:180}));
  handle.dispatchEvent(event('pointerup', {pointerId:3, clientY:180}));
  assert.ok(find('watch-dialog').open);
});
test('search opens the work on every applicable map and clears with Escape', () => {
  const { root } = fixture(390);
  mountMap(root, load('space'));
  const field = descendants(root).find(node => node.tagName === 'input');
  assert.ok(field, 'missing search field');
  const results = () => descendants(root).filter(node => node.className === 'search-hit')
    .map(node => node.getAttribute('href')).sort();
  const search = query => {
    field.value = query;
    field.dispatchEvent(new Event('input'));
    return results();
  };
  assert.deepEqual(search('のーうぇい ほーむ'), [
    'atlas.html?work=spider-man-no-way-home-2021',
    'magic.html?work=spider-man-no-way-home-2021', 'mcu.html?work=spider-man-no-way-home-2021',
    'sony.html?work=spider-man-no-way-home-2021', 'spider_man.html?work=spider-man-no-way-home-2021']);
  assert.deepEqual(search('ＧＵＡＲＤＩＡＮＳ of the Galaxy Vol 2'), [
    'atlas.html?work=guardians-of-the-galaxy-vol-2-2017',
    'space.html?work=guardians-of-the-galaxy-vol-2-2017']);
  assert.deepEqual(search('???'), []);
  assert.deepEqual(search('マダム ウェブ'), ['atlas.html?work=madame-web-2024', 'sony.html?work=madame-web-2024']);
  assert.deepEqual(search('該当なし'), []);
  assert.equal(search('エンドゲーム').length, 11);
  field.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.deepEqual(results(), []);
  assert.equal(field.value, '');
});
test('the phone MCU rail spans all implicit rows after rotation', () => {
  const {root, setWidth} = fixture(1080);
  mountMap(root, load('atlas'));
  setWidth(390);
  const nodes = descendants(root);
  const last = Math.max(...nodes.filter(n => n.getAttribute('data-work-id')).map(n => Number(n.style.get('grid-row'))));
  assert.equal(nodes.find(n => n.className === 'main-rail').style.get('grid-row'), '1 / span ' + last);
});
test('category tabs keep the selection only on maps containing that work', () => {
  const {root} = fixture(390);
  const doc = root.ownerDocument;
  const home = doc.createElement('a');
  home.setAttribute('href', 'atlas.html');
  const mcu = doc.createElement('a');
  mcu.setAttribute('href', 'mcu.html');
  doc.querySelectorAll = () => [home, mcu];
  const view = doc.defaultView;
  view.location = new URL('https://example.org/map/index.html?ref=test#map');
  view.history = {state: {test: true}, replaceState(state, _, url) {
    assert.equal(state, this.state);
    view.location = new URL(url);
  }};
  const id = 'spider-man-no-way-home-2021';
  const {select} = mountMap(root, load('spider_man'));
  select(id);
  assert.equal(home.getAttribute('href'), 'atlas.html?work=' + id);
  assert.ok(descendants(root).some(n => n.className === 'map-transfer' && n.getAttribute('href') === 'atlas.html?work=' + id));
  assert.equal(view.location.searchParams.get('work'), id);
  select('spider-man-3-2007');
  assert.equal(home.getAttribute('href'), 'atlas.html?work=spider-man-3-2007');
  assert.equal(mcu.getAttribute('href'), 'mcu.html');
  select(null);
  assert.equal(home.getAttribute('href'), 'atlas.html');
  assert.equal(view.location.href, 'https://example.org/map/index.html?ref=test#map');
});
test('story links from the team are identified before opening details', () => {
  for (const [slug, target] of [['mcu', 'spider-man-homecoming-2017'], ['mcu', 'spider-man-far-from-home-2019'],
    ['founders', 'captain-america-civil-war-2016']]) {
    const { root } = fixture(390);
    mountMap(root, load(slug));
    const card = descendants(root).find(n => n.getAttribute('data-work-id') === target);
    assert.ok(card.children.some(n => n.textContent.includes('アベンジャーズとの接点')), target);
  }
});
test('overview shows the routes into Deadpool & Wolverine and links to their detail maps', () => {
  const { root } = fixture(390);
  mountMap(root, load('atlas'), 'deadpool-wolverine-2024');
  const nodes = descendants(root);
  const lit = nodes.filter(n => n.getAttribute('data-lit') === 'true').map(n => n.getAttribute('data-edge-id'));
  assert.ok(lit.includes('bridge:loki-s2-2023:deadpool-wolverine-2024'));
  assert.ok(!lit.includes('sequel:loki-s1-2021:loki-s2-2023'));
  assert.ok(lit.includes('story:logan-2017:deadpool-wolverine-2024'));
  assert.ok(lit.includes('series:the-wolverine-2013:logan-2017'));
  const logan = nodes.find(n => n.getAttribute('data-work-id') === 'logan-2017');
  assert.ok(logan.children.some(n => n.textContent === '時間軸未確定'));
  assert.ok(nodes.some(n => n.getAttribute('href') === 'tva.html?work=deadpool-wolverine-2024'));
});
test('every work opens on the atlas with an uninterrupted path to the selection', () => {
  const graph = load('atlas');
  const {root} = fixture(390);
  const {select} = mountMap(root, graph);
  const nodes = descendants(root);
  const cards = nodes.filter(n => n.getAttribute('data-work-id'));
  const lines = nodes.filter(n => n.getAttribute('data-edge-id'));
  assert.equal(cards.length, 131);
  const displayed = [...graph.edges, ...graph.previews];
  assert.equal(lines.length, displayed.length);
  for (const {id} of graph.search) {
    select(id);
    assert.equal(cards.find(n => n.getAttribute('aria-pressed') === 'true').getAttribute('data-work-id'), id);
    const lit = new Set(lines.filter(n => n.getAttribute('data-lit') === 'true').map(n => n.getAttribute('data-edge-id')));
    const reachable = new Set([id]);
    for (const edge of [...displayed].sort((a,b) => graph.stages[b.target_work_id] - graph.stages[a.target_work_id])) {
      if (!lit.has(edge.edge_id)) continue;
      assert.ok(reachable.has(edge.target_work_id), edge.edge_id);
      reachable.add(edge.source_work_id);
    }
    assert.deepEqual(new Set(cards.filter(n => n.getAttribute('data-lit') === 'true').map(n => n.getAttribute('data-work-id'))), reachable);
    if (id === 'spider-man-3-2007') assert.ok(reachable.has('spider-man-2-2004'));
    if (id === 'the-amazing-spider-man-2-2014') assert.ok(reachable.has('the-amazing-spider-man-2012'));
    if (id === 'madame-web-2024') assert.equal(reachable.size, 1);
  }
});

test('overview converges on MCU milestones from distinct branches', () => {
  const resolve = createRouteResolver(load('atlas'));
  const initial = resolve('the-avengers-2012').edgeIds;
  assert.ok(initial.includes('sequel:iron-man-2008:iron-man-2-2010'));
  assert.ok(initial.includes('assembly:thor-2011:the-avengers-2012'));
  const middle = resolve('avengers-infinity-war-2018').edgeIds;
  for (const id of [
    'assembly:thor-ragnarok-2017:avengers-infinity-war-2018',
    'assembly:guardians-of-the-galaxy-vol-2-2017:avengers-infinity-war-2018',
    'assembly:black-panther-2018:avengers-infinity-war-2018',
    'assembly:spider-man-homecoming-2017:avengers-infinity-war-2018',
  ]) assert.ok(middle.includes(id), id);
  const late = resolve('avengers-endgame-2019').edgeIds;
  assert.ok(late.includes('story:ant-man-and-the-wasp-2018:avengers-endgame-2019'));
  assert.ok(late.includes('assembly:captain-marvel-2019:avengers-endgame-2019'));
  const future = resolve('avengers-doomsday-2026-12-18').edgeIds;
  assert.ok(future.includes('bridge:the-fantastic-four-first-steps-2025:avengers-doomsday-2026-12-18'));
  assert.ok(!future.some(id => id.includes('deadpool-wolverine-2024')));
});
test('a milestone selects the central work and reveals its incoming branches', () => {
  const {root} = fixture(390);
  mountMap(root, load('atlas'));
  const id = 'avengers-infinity-war-2018';
  const all = descendants(root);
  const jump = all.find(n => n.getAttribute('data-jump-work') === id);
  assert.ok(jump);
  jump.dispatchEvent(new Event('click'));
  const selected = all.find(n => n.getAttribute('aria-pressed') === 'true');
  assert.equal(selected.getAttribute('data-work-id'), id);
  assert.equal(selected.getAttribute('data-main-route'), 'true');
  assert.ok(all.some(n => n.getAttribute('data-edge-id') ===
    'assembly:black-panther-2018:avengers-infinity-war-2018' && n.getAttribute('data-lit') === 'true'));
});

test('arrowheads extend beyond the stroke and stop short of the card on both axes', () => {
  const {root, setWidth} = fixture(1080);
  const graph = load('atlas');
  mountMap(root, graph, 'spider-man-no-way-home-2021');
  const nodes = descendants(root);
  const marker = nodes.find(n => n.tagName === 'marker');
  const head = marker.children[0];
  const base = Number(marker.getAttribute('refX'));
  assert.equal(marker.getAttribute('markerUnits'), 'userSpaceOnUse');
  assert.equal(marker.getAttribute('viewBox'), '0 0 11 10');
  assert.equal(head.getAttribute('d'), 'M0,3.5 H4 V0 L11,5 L4,10 V6.5 H0 Z');
  assert.ok(base + 2 < 4, 'even a round 4px line cap ends before the triangle');
  const extent = 11 - base;
  for (const width of [1080, 390, 1080]) {
    setWidth(width);
    const vertical = width === 390;
    assert.equal(marker.getAttribute('orient'), vertical ? '90' : '0');
    for (const edge of graph.edges) {
      const path = nodes.find(n => n.getAttribute('data-edge-id') === edge.edge_id);
      const card = nodes.find(n => n.getAttribute('data-work-id') === edge.target_work_id).getBoundingClientRect();
      const [x, y] = path.getAttribute('d').split(' ').at(-1).split(',').map(Number);
      assert.equal((vertical ? card.top - y : card.left - x) - extent, 5, edge.edge_id);
    }
  }
});

test('curves clear unrelated cards in tall and short simulated grid rows', () => {
  for (const slug of ['founders', 'mcu', 'spider_man', 'avengers', 'xmen', 'daredevil', 'space', 'marvels',
    'magic', 'witches', 'tva', 'what_if', 'quantum', 'atlas', 'animated_spider', 'animated_xmen', 'wakanda', 'shield',
    'defenders', 'street', 'frank', 'sony', 'legacy_films', 'shorts', 'legacy_tv', 'mutants', 'future', 'other_mcu']) {
    for (const width of [390, 1080]) {
      const { root, setWidth } = fixture(width);
      mountMap(root, load(slug));
      const all = descendants(root);
      const cards = all.filter(n => n.getAttribute('data-work-id'));
      assert.equal(new Set(cards.map(n => [n.style.get('grid-column'), n.style.get('grid-row')].join('/'))).size,
        cards.length, slug);
      const columns = load(slug).lanes.length;
      for (const card of cards) {
        const col = parseInt(card.style.get('grid-column'), 10);
        const row = Number(card.style.get('grid-row'));
        const wide = card.style.get('grid-column') === '1 / -1';
        const w = width === 390 ? 84 : 120;
        const gap = width === 390 ? 8 : 28;
        const x = wide ? (columns - 1) * (w + gap) / 2 - 60 : (col - 1) * (w + gap);
        const y = (row - 1) * 118 + Math.floor((row - 1) / 2) * 64;
        const h = row % 2 ? 84 : 148;
        const boxWidth = wide ? w + 120 : w;
        card.getBoundingClientRect = () => ({ left: x, top: y, width: boxWidth, height: h, right: x + boxWidth, bottom: y + h });
      }
      setWidth(width);
      for (const path of all.filter(n => n.getAttribute('data-edge-id'))) {
        const id = path.getAttribute('data-edge-id');
        const points = path.getAttribute('d').slice(1).split(/[ ,C]+/).map(Number);
        assert.equal((points.length - 2) % 6, 0);
        for (let start = 0; start + 7 < points.length; start += 6) {
          for (let k = 0; k <= 100; k++) {
            const t = k / 100, s = 1 - t;
            const at = i => s**3 * points[start+i] + 3*s*s*t * points[start+i+2]
              + 3*s*t*t * points[start+i+4] + t**3 * points[start+i+6];
            const x = at(0), y = at(1);
            for (const card of cards) {
              const box = card.getBoundingClientRect();
              assert.ok(x < box.left || x > box.right || y < box.top || y > box.bottom,
                [width, id, card.getAttribute('data-work-id')].join(' '));
            }
          }
        }
      }
    }
  }
});
test('two fingers fit the entire phone map then zoom in without changing the route', () => {
  const {root, setWidth} = fixture(390);
  root.ownerDocument.defaultView.innerHeight = 800;
  mountMap(root, load('atlas'), 'avengers-endgame-2019');
  const find = cls => descendants(root).find(n => n.className === cls);
  const board = find('map-board'), frame = find('map-frame');
  const active = () => descendants(root).filter(n => n.getAttribute('data-lit') === 'true');
  const before = active();
  board.getBoundingClientRect = () => ({left:0, top:0, width:720, height:2400});
  Object.assign(frame, {clientWidth:360, scrollLeft:0, scrollTop:0});
  setWidth(390);
  const touch = (name, ...xs) => {
    const event = Object.assign(new Event(name, {cancelable:true}), {
      touches: xs.map(clientX => ({clientX, clientY:150})),
    });
    frame.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(touch('touchstart', 80), false);
  assert.equal(touch('touchmove', 100), false);
  assert.equal(touch('touchstart', 50, 350), true);
  assert.equal(touch('touchmove', 190, 210), true);
  const stage = find('map-stage');
  assert.ok(parseFloat(stage.style.get('height')) <= 600);
  assert.ok(parseFloat(stage.style.get('width')) <= 360);
  touch('touchend');
  const click = detail => {
    const event = Object.assign(new Event('click', {cancelable:true}), {detail});
    frame.dispatchEvent(event);
    return event.defaultPrevented;
  };
  assert.equal(click(1), true);
  assert.equal(click(0), false);
  touch('touchstart', 80);
  assert.equal(click(1), false);
  touch('touchend');
  root.ownerDocument.defaultView.innerHeight = 600;
  setWidth(360);
  assert.ok(parseFloat(stage.style.get('height')) <= 450);
  root.ownerDocument.defaultView.innerHeight = 800;
  setWidth(390);
  touch('touchstart', 190, 210);
  touch('touchmove', 50, 350);
  assert.equal(board.style.get('transform'), 'scale(3)');
  touch('touchcancel');
  assert.equal(touch('touchmove', 80), false);
  find('map-fit').dispatchEvent(new Event('click'));
  assert.ok(parseFloat(stage.style.get('height')) <= 600);
  find('map-reset').dispatchEvent(new Event('click'));
  assert.equal(board.style.get('transform'), 'scale(1)');
  assert.deepEqual(active(), before);
  setWidth(1080);
  assert.equal(touch('touchstart', 60, 120), false);
  assert.ok(parseFloat(stage.style.get('height')) <= 800);
});

test('desktop fits visible space, refits on resize and supports full screen and zoom', () => {
  const {root, setWidth} = fixture(1366);
  const doc = root.ownerDocument;
  doc.defaultView.innerHeight = 768;
  const events = new EventTarget();
  doc.addEventListener = events.addEventListener.bind(events);
  doc.fullscreenEnabled = true;
  const make = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const node = make(tag);
    node.requestFullscreen = () => {
      doc.fullscreenElement = node;
      events.dispatchEvent(new Event('fullscreenchange'));
    };
    const rect = node.getBoundingClientRect.bind(node);
    node.getBoundingClientRect = () => {
      if (node.className === 'map-board') return {left:0,top:0,width:1800,height:1200};
      if (node.className === 'map-frame') return {...rect(),top:doc.fullscreenElement ? 50 : 180};
      return rect();
    };
    return node;
  };
  doc.exitFullscreen = () => {
    doc.fullscreenElement = null;
    events.dispatchEvent(new Event('fullscreenchange'));
  };
  mountMap(root, load('atlas'), 'thor-2011');
  const find = cls => descendants(root).find(n => n.className === cls);
  const height = () => parseFloat(find('map-stage').style.get('height'));
  const click = cls => find(cls).dispatchEvent(new Event('click'));
  assert.equal(find('map-fit').getAttribute('aria-current'), 'true');
  assert.ok(height() > 500 && height() <= 588);
  click('map-fullscreen');
  assert.ok(height() > 650 && height() <= 718);
  click('map-zoom-in');
  assert.equal(find('map-fit').getAttribute('aria-current'), 'false');
  assert.ok(height() > 718);
  click('map-zoom-out');
  assert.ok(height() <= 718);
  click('map-fullscreen');
  assert.ok(height() <= 588);
  doc.defaultView.innerHeight = 1080;
  setWidth(1920);
  assert.ok(height() > 800 && height() <= 900);
  click('map-reset');
  assert.equal(find('map-reset').getAttribute('aria-current'), 'true');
  assert.equal(height(), 1200);
  click('map-fit');
  assert.ok(height() <= 900);
  assert.equal(descendants(root).find(n => n.getAttribute('aria-pressed') === 'true').getAttribute('data-work-id'), 'thor-2011');
});

test('wheel zoom anchors the pointer, preserves selection and leaves browser shortcuts alone', () => {
  const {root} = fixture(1200);
  root.ownerDocument.defaultView.innerHeight = 900;
  mountMap(root, load('atlas'), 'thor-2011');
  const find = cls => descendants(root).find(n => n.className === cls);
  const board = find('map-board'), frame = find('map-frame');
  Object.assign(frame, {scrollLeft: 120, scrollTop: 70, clientWidth: 900, clientHeight: 400});
  board.getBoundingClientRect = () => ({left: 35 - frame.scrollLeft, top: 100 - frame.scrollTop});
  const scale = () => Number(board.style.get('transform').slice(6, -1));
  const point = () => [(400 - board.getBoundingClientRect().left) / scale(),
    (280 - board.getBoundingClientRect().top) / scale()];
  const wheel = (deltaY, options = {}) => {
    const event = Object.assign(new Event('wheel', {cancelable: true}),
      {clientX:400, clientY:280, deltaX:0, deltaY, deltaMode:0, ...options});
    frame.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const anchor = point();
  assert.equal(wheel(100), false);
  assert.equal(wheel(-100), true);
  assert.ok(scale() > 1);
  point().forEach((v,i) => assert.ok(Math.abs(v - anchor[i]) < 0.01));
  const enlarged = scale();
  for (const opts of [{ctrlKey:true}, {metaKey:true}, {shiftKey:true}, {deltaX:250}]) {
    assert.equal(wheel(-100, opts), false);
  }
  assert.equal(scale(), enlarged);
  assert.equal(wheel(3, {deltaMode:1}), true);
  assert.ok(scale() < enlarged);
  for (let i=0; i<15; i++) wheel(-1, {deltaMode:2});
  assert.equal(scale(), 3);
  assert.equal(wheel(-100), false);
  for (let i=0; i<15; i++) wheel(100);
  assert.equal(scale(), 1);
  assert.equal(descendants(root).find(n => n.getAttribute('aria-pressed') === 'true').getAttribute('data-work-id'), 'thor-2011');
});

test('mouse drag pans the wide MCU board without clearing the selection', () => {
  const { root } = fixture(900);
  mountMap(root, load('mcu'), 'thor-2011');
  const board = descendants(root).find(n => n.className === 'map-board');
  const frame = descendants(root).find(n => n.className === 'map-frame');
  frame.scrollLeft = 0;
  frame.scrollWidth = 1400;
  frame.clientWidth = 900;
  frame.scrollTop = 0;
  frame.scrollHeight = 1300;
  frame.clientHeight = 650;
  const send = (type, x, y = 0) => board.dispatchEvent(Object.assign(new Event(type),
    { pointerType: 'mouse', clientX: x, clientY: y, pointerId: 11, button: 0 }));
  send('pointerdown', 300, 200);
  send('pointermove', 180, 125);
  send('pointerup', 180);
  send('click', 180);
  assert.equal(frame.scrollLeft, 120);
  assert.equal(frame.scrollTop, 75);
  const selected = () => descendants(root).filter(n => n.getAttribute('aria-pressed') === 'true');
  assert.equal(selected().length, 1);
  send('pointerdown', 180);
  send('pointerup', 180);
  send('click', 180);
  assert.equal(selected().length, 0);
});
const avengers = 'the-avengers-2012';
const team = ['sequel:iron-man-2008:iron-man-2-2010',
  'assembly:iron-man-2-2010:the-avengers-2012', 'assembly:thor-2011:the-avengers-2012',
  'assembly:the-incredible-hulk-2008:the-avengers-2012',
  'assembly:captain-america-the-first-avenger-2011:the-avengers-2012'];
const old = ['series:x-men-2000:x2-x-men-united-2003', 'series:x2-x-men-united-2003:x-men-the-last-stand-2006',
  'story:x-men-the-last-stand-2006:the-wolverine-2013'];
const convergence = [...old, 'story:the-wolverine-2013:x-men-days-of-future-past-2014',
  'assembly:x-men-first-class-2011:x-men-days-of-future-past-2014'];
const born = 'daredevil-born-again-s1-2025';
const peter = [
  'assembly:thor-2011:the-avengers-2012', 'sequel:thor-2011:thor-the-dark-world-2013',
  'assembly:thor-the-dark-world-2013:avengers-age-of-ultron-2015',
  'sequel:the-avengers-2012:avengers-age-of-ultron-2015',
  'story:avengers-age-of-ultron-2015:captain-america-civil-war-2016',
  'story:captain-america-civil-war-2016:spider-man-homecoming-2017',
];
const finale = [...peter, 'sequel:thor-the-dark-world-2013:thor-ragnarok-2017',
  'assembly:thor-ragnarok-2017:avengers-infinity-war-2018',
  'assembly:captain-america-civil-war-2016:avengers-infinity-war-2018',
  'assembly:spider-man-homecoming-2017:avengers-infinity-war-2018',
  'sequel:avengers-infinity-war-2018:avengers-endgame-2019'];
const iron = [
  'sequel:iron-man-2008:iron-man-2-2010',
  'sequel:iron-man-2-2010:iron-man-3-2013',
  'assembly:iron-man-2-2010:the-avengers-2012',
  'assembly:captain-america-the-first-avenger-2011:the-avengers-2012',
  'story:the-avengers-2012:iron-man-3-2013',
];
const steve = 'sequel:captain-america-the-first-avenger-2011:captain-america-the-winter-soldier-2014';
const reunion = [...iron, steve,
  'sequel:the-avengers-2012:avengers-age-of-ultron-2015',
  'story:iron-man-3-2013:avengers-age-of-ultron-2015',
  'assembly:captain-america-the-winter-soldier-2014:avengers-age-of-ultron-2015'];
const guardians = 'sequel:guardians-of-the-galaxy-2014:guardians-of-the-galaxy-vol-2-2017';
const battle = 'sequel:avengers-infinity-war-2018:avengers-endgame-2019';
const loki = ['story:avengers-endgame-2019:loki-s1-2021', 'sequel:loki-s1-2021:loki-s2-2023'];
const wasp = ['assembly:ant-man-2015:captain-america-civil-war-2016',
  'story:captain-america-civil-war-2016:ant-man-and-the-wasp-2018',
  'sequel:ant-man-2015:ant-man-and-the-wasp-2018'];
for (const [slug, target, expected] of [
  ['sony', 'morbius-2022', ['bridge:spider-man-no-way-home-2021:morbius-2022',
    'bridge:spider-man-homecoming-2017:morbius-2022']],
  ['sony', 'spider-man-no-way-home-2021', ['bridge:venom-let-there-be-carnage-2021:spider-man-no-way-home-2021']],
  ['street', 'hawkeye-2021', ['story:avengers-endgame-2019:hawkeye-2021',
    'character_link:black-widow-2021:hawkeye-2021', 'character_link:daredevil-s3-2018:hawkeye-2021']],
  ['street', 'thunderbolts-new-avengers-2025', ['character_link:hawkeye-2021:thunderbolts-new-avengers-2025',
    'character_link:black-widow-2021:hawkeye-2021']],
  ['frank', 'the-punisher-s2-2019', ['sequel:daredevil-s1-2015:daredevil-s2-2016',
    'spinoff:daredevil-s2-2016:the-punisher-s1-2017', 'sequel:the-punisher-s1-2017:the-punisher-s2-2019']],
  ['legacy_films', 'blade-mcu-tba-tba', []],
  ['other_mcu', 'she-hulk-attorney-at-law-2022', [
    'character_link:the-incredible-hulk-2008:shang-chi-and-the-legend-of-the-ten-rings-2021',
    'character_link:shang-chi-and-the-legend-of-the-ten-rings-2021:she-hulk-attorney-at-law-2022']],
  ['legacy_tv', 'runaways-20172019', ['assembly:cloak-dagger-20182019:runaways-20172019']],
  ['future', 'spider-man-brand-new-day-2026-07-31', [
    'character_link:the-punisher-one-last-kill-2026-05-12:spider-man-brand-new-day-2026-07-31']],
  ['future', 'avengers-doomsday-2026-12-18', [
    'character_link:thor-love-and-thunder-2022:avengers-doomsday-2026-12-18',
    'story:thunderbolts-new-avengers-2025:avengers-doomsday-2026-12-18',
    'bridge:the-fantastic-four-first-steps-2025:avengers-doomsday-2026-12-18']],
  ['wakanda', 'ironheart-2025', ['story:avengers-age-of-ultron-2015:captain-america-civil-war-2016',
    'story:captain-america-civil-war-2016:black-panther-2018',
    'sequel:black-panther-2018:black-panther-wakanda-forever-2022',
    'spinoff:black-panther-wakanda-forever-2022:ironheart-2025']],
  ['wakanda', 'eyes-of-wakanda-2025', ['lore:black-panther-2018:eyes-of-wakanda-2025']],
  ['shield', 'captain-america-brave-new-world-2025', [
    'story:avengers-endgame-2019:the-falcon-and-the-winter-soldier-2021',
    'story:the-falcon-and-the-winter-soldier-2021:captain-america-brave-new-world-2025',
    'story:the-incredible-hulk-2008:captain-america-brave-new-world-2025']],
  ['shield', 'thunderbolts-new-avengers-2025', [
    'story:avengers-endgame-2019:the-falcon-and-the-winter-soldier-2021',
    'story:the-falcon-and-the-winter-soldier-2021:thunderbolts-new-avengers-2025',
    'story:ant-man-and-the-wasp-2018:thunderbolts-new-avengers-2025']],
  ['animated_spider', 'spider-man-beyond-the-spider-verse-tba', [
    'sequel:spider-man-into-the-spider-verse-2018:spider-man-across-the-spider-verse-2023',
    'series:spider-man-across-the-spider-verse-2023:spider-man-beyond-the-spider-verse-tba']],
  ['animated_spider', 'your-friendly-neighborhood-spider-man-s2-2026', [
    'sequel:your-friendly-neighborhood-spider-man-s1-2025:your-friendly-neighborhood-spider-man-s2-2026']],
  ['animated_xmen', 'x-men-97-s2-2026-07-01', [
    'sequel:x-men-the-animated-series-19921997:x-men-97-s1-2024',
    'sequel:x-men-97-s1-2024:x-men-97-s2-2026-07-01']],
  ['magic', 'doctor-strange-in-the-multiverse-of-madness-2022', [
    'sequel:doctor-strange-2016:doctor-strange-in-the-multiverse-of-madness-2022',
    'bridge:spider-man-no-way-home-2021:doctor-strange-in-the-multiverse-of-madness-2022',
    'callback:inhumans-2017:doctor-strange-in-the-multiverse-of-madness-2022',
    'story:wandavision-2021:doctor-strange-in-the-multiverse-of-madness-2022']],
  ['witches', 'visionquest-2026-10-14', ['spinoff:wandavision-2021:agatha-all-along-2024',
    'story:avengers-age-of-ultron-2015:visionquest-2026-10-14',
    'story:avengers-age-of-ultron-2015:wandavision-2021',
    'story:avengers-infinity-war-2018:wandavision-2021',
    'story:avengers-endgame-2019:wandavision-2021',
    'series:agatha-all-along-2024:visionquest-2026-10-14']],
  ['tva', 'loki-s2-2023', loki],
  ['tva', 'deadpool-wolverine-2024', [
    'series:blade-1998-1998:blade-ii-2002', 'series:blade-ii-2002:blade-trinity-2004',
    'callback:blade-trinity-2004:deadpool-wolverine-2024',
    'bridge:loki-s2-2023:deadpool-wolverine-2024',
    'sequel:deadpool-2016:deadpool-2-2018', 'story:deadpool-2-2018:deadpool-wolverine-2024',
    'story:logan-2017:deadpool-wolverine-2024']],
  ['what_if', 'marvel-zombies-s1-2025', ['spinoff:what-if-s1-2021:marvel-zombies-s1-2025']],
  ['what_if', 'what-if-s3-2024', ['series:what-if-s1-2021:what-if-s2-2023','series:what-if-s2-2023:what-if-s3-2024']],
  ['quantum', 'avengers-endgame-2019', [...wasp, 'story:ant-man-and-the-wasp-2018:avengers-endgame-2019']],
  ['quantum', 'ant-man-and-the-wasp-quantumania-2023', [...wasp,
    'sequel:ant-man-and-the-wasp-2018:ant-man-and-the-wasp-quantumania-2023',
    'lore:avengers-endgame-2019:ant-man-and-the-wasp-quantumania-2023']],
  ['space', 'avengers-endgame-2019', ['story:thor-the-dark-world-2013:guardians-of-the-galaxy-2014', guardians, battle,
    'assembly:guardians-of-the-galaxy-vol-2-2017:avengers-infinity-war-2018']],
  ['space', 'the-guardians-of-the-galaxy-holiday-special-2022', [
    'story:thor-the-dark-world-2013:guardians-of-the-galaxy-2014', guardians,
    'story:guardians-of-the-galaxy-vol-2-2017:the-guardians-of-the-galaxy-holiday-special-2022',
    'character_link:avengers-endgame-2019:thor-love-and-thunder-2022',
    'character_link:thor-love-and-thunder-2022:the-guardians-of-the-galaxy-holiday-special-2022']],
  ['space', 'guardians-of-the-galaxy-vol-3-2023', ['story:thor-the-dark-world-2013:guardians-of-the-galaxy-2014', guardians,
    'story:guardians-of-the-galaxy-vol-2-2017:the-guardians-of-the-galaxy-holiday-special-2022',
    'story:the-guardians-of-the-galaxy-holiday-special-2022:guardians-of-the-galaxy-vol-3-2023']],
  ['space', 'i-am-groot-s1-2022', ['side_story:guardians-of-the-galaxy-vol-2-2017:i-am-groot-s1-2022']],
  ['space', 'i-am-groot-s2-2023', ['series:i-am-groot-s1-2022:i-am-groot-s2-2023']],
  ['marvels', 'avengers-endgame-2019', [battle, 'assembly:captain-marvel-2019:avengers-endgame-2019']],
  ['marvels', 'the-marvels-2023', ['character_link:wandavision-2021:the-marvels-2023',
    'sequel:captain-marvel-2019:the-marvels-2023',
    'story:ms-marvel-2022:the-marvels-2023']],
  ['marvels', 'secret-invasion-2023', ['lore:captain-marvel-2019:secret-invasion-2023',
    'lore:spider-man-far-from-home-2019:secret-invasion-2023']],
  ['mcu', 'thor-love-and-thunder-2022', ['character_link:avengers-endgame-2019:thor-love-and-thunder-2022',
    'sequel:thor-2011:thor-the-dark-world-2013',
    'sequel:thor-the-dark-world-2013:thor-ragnarok-2017', 'sequel:thor-ragnarok-2017:thor-love-and-thunder-2022']],
  ['founders', 'iron-man-3-2013', iron],
  ['founders', 'captain-america-the-winter-soldier-2014', [steve,
    'character_link:the-avengers-2012:captain-america-the-winter-soldier-2014']],
  ['founders', 'avengers-age-of-ultron-2015', reunion],
  ['founders', 'captain-america-civil-war-2016', [...reunion,
    'sequel:captain-america-the-winter-soldier-2014:captain-america-civil-war-2016',
    'story:avengers-age-of-ultron-2015:captain-america-civil-war-2016']],
  ['mcu', 'spider-man-homecoming-2017', peter],
  ['mcu', 'avengers-endgame-2019', finale],
  ['mcu', 'spider-man-far-from-home-2019', [...finale,
    'story:avengers-endgame-2019:spider-man-far-from-home-2019',
    'sequel:spider-man-homecoming-2017:spider-man-far-from-home-2019']],
  ['avengers', avengers, team],
  ['avengers', 'iron-man-2-2010', [team[0]]],
  ['xmen', 'logan-2017', [...old, 'series:the-wolverine-2013:logan-2017']],
  ['xmen', 'x-men-days-of-future-past-2014', convergence],
  ['xmen', 'dark-phoenix-2019', [...convergence,
    'series:x-men-days-of-future-past-2014:x-men-apocalypse-2016', 'series:x-men-apocalypse-2016:dark-phoenix-2019']],
  ['daredevil', 'daredevil-s3-2018', ['sequel:daredevil-s1-2015:daredevil-s2-2016',
    'assembly:daredevil-s2-2016:the-defenders-2017', 'story:the-defenders-2017:daredevil-s3-2018']],
  ['daredevil', born, []],
  ['daredevil', 'daredevil-born-again-s2-2026', ['sequel:daredevil-born-again-s1-2025:daredevil-born-again-s2-2026']],
]) {
  test('independent route and lit map for ' + slug + '/' + target, () => {
    const graph = load(slug);
    const expectedWorks = [...new Set([target, ...expected.flatMap(id => id.split(':').slice(1))])].sort();
    assert.deepEqual(createRouteResolver(graph)(target), { workIds: expectedWorks, edgeIds: [...expected].sort() });
    const { root, setWidth } = fixture(1080);
    const map = mountMap(root, graph);
    map.select(target);
    for (const width of [1080, 390, 760]) {
      setWidth(width);
      const all = descendants(root);
      const lit = attr => all.filter(n => n.getAttribute('data-lit') === 'true' && n.getAttribute(attr))
        .map(n => n.getAttribute(attr)).sort();
      assert.deepEqual(lit('data-work-id'), expectedWorks);
      assert.deepEqual(lit('data-edge-id'), [...expected].sort());
      const nodes = all.filter(n => n.getAttribute('data-work-id'));
      if (slug === 'quantum') {
        const card = nodes.find(n => n.getAttribute('data-work-id') === 'ant-man-and-the-wasp-quantumania-2023');
        assert.ok(card.children.some(n => n.textContent.includes('背景は出典確認中')));
      }
      if (slug === 'mcu') {
        const iw = nodes.find(n => n.getAttribute('data-work-id') === 'avengers-infinity-war-2018');
        assert.notEqual(iw.style.get('grid-column'), '1 / -1', 'Peter’s ongoing line needs its own column');
      }
      const slot = (n, axis) => parseInt(n.style.get('grid-' + axis), 10);
      const axis = width <= 680 ? 'row' : 'column';
      const ranks = new Map(nodes.map(n => [n.getAttribute('data-work-id'), slot(n, axis)]));
      if (slug === 'founders') {
        assert.equal(ranks.get('iron-man-3-2013'), ranks.get('captain-america-the-winter-soldier-2014'));
        assert.equal(ranks.get('iron-man-2-2010'), ranks.get('captain-america-the-first-avenger-2011'));
      }
      for (const edge of graph.edges) assert.ok(ranks.get(edge.source_work_id) < ranks.get(edge.target_work_id), edge.edge_id);
      for (const n of nodes) {
        if (n.style.get('grid-column') === '1 / -1') {
          assert.equal(nodes.filter(m => slot(n, 'row') === slot(m, 'row')).length, 1);
        }
      }
      const text = all.map(n => n.textContent).join(' ');
      const status = all.find(n => n.getAttribute('role') === 'status');
      assert.doesNotMatch(status.textContent, /前史/);
      if (slug === 'daredevil') {
        const note = all.find(n => n.className === 'map-caution');
        assert.match(note?.textContent ?? '', /旧S3.*ボーン・アゲイン.*確認中/);
        assert.equal(note.getAttribute('data-fact-id'), 'work-relation-daredevil-s3-2018-daredevil-born-again-s1-2025-sequel');
      }
      if (target === avengers) {
        assert.equal(all.filter(n => n.getAttribute('data-review') === 'legacy_seed').length, 4);
        const arrivals = all.filter(n => n.getAttribute('data-kind') === 'assembly');
        const tips = arrivals.map(path => path.getAttribute('d').split(' ').at(-1));
        assert.equal(new Set(tips).size, 4, 'each hero should have a separate arrowhead');
        assert.match(text, /出典確認中/);
        assert.doesNotMatch(text, /別の世界/);
      }
      if (target === 'logan-2017') {
        assert.match(text, /時間軸.*断定/);
        const logan = nodes.find(n => n.getAttribute('data-work-id') === target);
        assert.ok(logan.children.some(n => n.textContent.includes('時間軸未確定')));
        const other = nodes.find(n => n.getAttribute('data-work-id') === 'x-men-first-class-2011');
        const label = all.find(n => n.className === 'lane-label' && n.getAttribute('data-lane') === 'younger');
        if (width <= 680) assert.equal(slot(label, 'row'), slot(other, 'row') - 1);
        else assert.equal(slot(label, 'column'), slot(other, 'column'));
      }
    }
    const board = descendants(root).find(n => n.className === 'map-board');
    board.dispatchEvent(new Event('click'));
    assert.equal(descendants(root).filter(n => n.getAttribute('data-lit') === 'true').length, 0);
  });
}

test('switching maps carries the selected work but recomputes the route', () => {
  const { root } = fixture(390);
  const id = 'spider-man-no-way-home-2021';
  mountMap(root, load('mcu'), id);
  const link = descendants(root).find(n => n.getAttribute('href') === 'spider_man.html?work=' + id);
  assert.ok(link);
  const next = fixture(390).root;
  mountMap(next, load('spider_man'), new URL(link.getAttribute('href'), 'https://example.org/').searchParams.get('work'));
  assert.equal(descendants(next).filter(n => n.getAttribute('data-edge-id') && n.getAttribute('data-lit') === 'true').length, 7);
});

test('preview links are visible and labeled without claiming a release or a confirmed story', () => {
  const id = 'avengers-secret-wars-2027-12-17';
  for (const slug of ['atlas','future']) {
    const {root} = fixture(390);
    const graph = load(slug);
    mountMap(root, graph, id);
    const all = descendants(root);
    const inbound = all.filter(n => n.getAttribute('data-edge-id')?.endsWith(':' + id));
    assert.equal(inbound.length, 2);
    assert.ok(inbound.every(n => n.getAttribute('data-lit') === 'true'));
    assert.equal(inbound.filter(n => n.getAttribute('data-kind') === 'preview').length, 1);
    assert.equal(all.find(n => n.getAttribute('data-work-id') === id).getAttribute('data-upcoming'), 'true');
    assert.match(all.find(n => n.className === 'step-title').textContent, /公開予定/);
    all.find(n => n.className === 'step-plan').click();
    const row = descendants(root).find(n => n.getAttribute('data-plan-id') === 'spider-man-brand-new-day-2026-07-31');
    assert.match(row.children[1].textContent, /仮接続/);
    const label = id => descendants(root).find(n => n.getAttribute('data-plan-id') === id).children[1].textContent;
    assert.match(label('spider-man-no-way-home-2021'), /仮接続/);
    assert.match(label('the-punisher-one-last-kill-2026-05-12'), /仮接続/);
    assert.doesNotMatch(label('avengers-endgame-2019'), /仮接続/);
  }
});
