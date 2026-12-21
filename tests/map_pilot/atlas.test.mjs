import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture, descendants } from './dom-fixture.mjs';
import { mountMap } from '../../views/map_pilot/app.mjs';
import { createRouteResolver } from '../../views/map_pilot/route.mjs';

const load = slug => JSON.parse(readFileSync(join(process.env.ATLAS_DIR, slug + '.json'), 'utf8'));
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
for (const [slug, target, expected] of [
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
