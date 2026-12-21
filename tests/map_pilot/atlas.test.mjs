import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture, descendants } from './dom-fixture.mjs';
import { mountMap } from '../../views/map_pilot/app.mjs';
import { createRouteResolver } from '../../views/map_pilot/route.mjs';

const load = slug => JSON.parse(readFileSync(join(process.env.ATLAS_DIR, slug + '.json'), 'utf8'));
test('mouse drag pans the wide MCU board without clearing the selection', () => {
  const { root } = fixture(900);
  mountMap(root, load('mcu'), 'thor-2011');
  const board = descendants(root).find(n => n.className === 'map-board');
  const frame = descendants(root).find(n => n.className === 'map-frame');
  frame.scrollLeft = 0;
  frame.scrollWidth = 1400;
  frame.clientWidth = 900;
  const send = (type, x) => board.dispatchEvent(Object.assign(new Event(type),
    { pointerType: 'mouse', clientX: x, pointerId: 11, button: 0 }));
  send('pointerdown', 300);
  send('pointermove', 180);
  send('pointerup', 180);
  send('click', 180);
  assert.equal(frame.scrollLeft, 120);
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
for (const [slug, target, expected] of [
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
  test('independent route and lit map for ' + target, () => {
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
      if (slug === 'mcu') {
        const iw = nodes.find(n => n.getAttribute('data-work-id') === 'avengers-infinity-war-2018');
        assert.notEqual(iw.style.get('grid-column'), '1 / -1', 'Peter’s ongoing line needs its own column');
      }
      const slot = (n, axis) => parseInt(n.style.get('grid-' + axis), 10);
      const axis = width <= 680 ? 'row' : 'column';
      const ranks = new Map(nodes.map(n => [n.getAttribute('data-work-id'), slot(n, axis)]));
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
  const link = descendants(root).find(n => n.getAttribute('href') === 'index.html?work=' + id);
  assert.ok(link);
  const next = fixture(390).root;
  mountMap(next, load('spider_man'), new URL(link.getAttribute('href'), 'https://example.org/').searchParams.get('work'));
  assert.equal(descendants(next).filter(n => n.getAttribute('data-edge-id') && n.getAttribute('data-lit') === 'true').length, 7);
});
