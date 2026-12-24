import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mountMap } from '../../views/map_pilot/app.mjs';
import { fixture, descendants } from './dom-fixture.mjs';

const graph = JSON.parse(readFileSync(process.env.MARVEL_MAP_PILOT_GRAPH, 'utf8'));
const cases = JSON.parse(readFileSync(new URL('./selection-cases.json', import.meta.url), 'utf8'));

function assertSelection(root, expectation) {
  const elements = descendants(root);
  const buttons = elements.filter(node => node.getAttribute('data-work-id'));
  const edges = elements.filter(node => node.getAttribute('data-edge-id'));
  assert.equal(buttons.length, 8);
  assert.equal(edges.length, 7);
  const highlighted = nodes => nodes.filter(node => node.getAttribute('data-lit') === 'true');
  assert.deepEqual(highlighted(buttons).map(node => node.getAttribute('data-work-id')).sort(), [...expectation.workIds].sort());
  assert.deepEqual(highlighted(edges).map(node => node.getAttribute('data-edge-id')).sort(), [...expectation.edgeIds].sort());
  assert.deepEqual(buttons.filter(node => node.getAttribute('aria-pressed') === 'true')
    .map(node => node.getAttribute('data-work-id')), expectation.selected ? [expectation.selected] : []);
  assert.ok(edges.every(node => node.getAttribute('d')?.startsWith('M')));
}

test('same selection persists across layouts; clicking again clears it', () => {
  const { root, setWidth } = fixture(940);
  mountMap(root, graph);
  const target = cases.find(({ selected }) => selected === 'spider-man-no-way-home-2021');
  const cleared = cases.find(({ selected }) => selected === null);
  const button = descendants(root).find(node => node.getAttribute('data-work-id') === target.selected);
  assertSelection(root, cleared);
  const edge = descendants(root).find(node => node.getAttribute('data-edge-id') === target.edgeIds[0]);
  const before = edge.getAttribute('d');
  assert.equal(button.style.get('grid-column'), '4');
  assert.equal(button.style.get('grid-row'), '4');
  button.dispatchEvent(new Event('click'));
  assertSelection(root, target);
  setWidth(390);
  assertSelection(root, target);
  assert.equal(button.style.get('grid-column'), '1 / -1');
  assert.equal(button.style.get('grid-row'), '5');
  assert.notEqual(edge.getAttribute('d'), before);
  button.dispatchEvent(new Event('click'));
  assertSelection(root, cleared);
});

test('phone shows only the selected sequel chain', () => {
  const { root } = fixture(390);
  const map = mountMap(root, graph);
  map.select('spider-man-3-2007');
  assertSelection(root, cases.find(({ selected }) => selected === 'spider-man-3-2007'));
});

test('lit paths paint over dimmed crossings and clearing restores the initial order', () => {
  const { root } = fixture(1080);
  const map = mountMap(root, graph);
  const paths = () => descendants(root).filter(node => node.getAttribute('data-edge-id'));
  const original = paths();
  for (const work of ['spider-man-3-2007', 'the-amazing-spider-man-2-2014']) {
    map.select(work);
    const lit = node => node.getAttribute('data-lit') === 'true';
    assert.deepEqual(paths(), [...original.filter(n => !lit(n)), ...original.filter(lit)]);
  }
  map.select(null);
  assert.deepEqual(paths(), original);
});

test('overview highlights the junction; selecting a different lane entry clears that emphasis', () => {
  const { root } = fixture(390);
  const map = mountMap(root, graph);
  const junction = descendants(root).find(node => node.getAttribute('data-work-id') === 'spider-man-no-way-home-2021');
  assert.equal(junction.getAttribute('data-emphasis'), 'junction');
  map.select('spider-man-2002');
  assert.equal(junction.getAttribute('data-emphasis'), 'none');
});

test('focus header toggles search, preserves the map and keeps the selected work above the dock', () => {
  const {root, setWidth} = fixture(390);
  const doc = root.ownerDocument;
  doc.defaultView.innerHeight = 800;
  const header = doc.createElement('header');
  header.prepend = node => header.children.unshift(node);
  doc.querySelector = key => key === '.page-heading' ? header : null;
  const catalogue = graph.works.map(work => ({id:work.work_id, title:work.title_ja, before:[], aliases:'', english:''}));
  const {select} = mountMap(root, {...graph, search:catalogue});
  const find = cls => descendants(header).concat(descendants(root)).find(n => n.className === cls);
  const toggle = find('search-toggle');
  assert.ok(toggle);
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  find('work-search').children[0].dispatchEvent(Object.assign(new Event('keydown'), {key:'Escape'}));
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  const frame = find('map-frame');
  frame.getBoundingClientRect = () => ({top:90, width:390});
  find('map-zoom').offsetHeight = 44;
  find('step-bar').offsetHeight = 140;
  select(graph.works[0].work_id);
  setWidth(390);
  assert.ok(parseFloat(frame.style.get('height')) <= 570);
  select(null);
  setWidth(390);
  assert.ok(parseFloat(frame.style.get('height')) > 600);
});

test('dense junctions reserve extra room on the incoming side only', () => {
  const {root, setWidth} = fixture(1280);
  mountMap(root, graph);
  const card = id => descendants(root).find(n => n.getAttribute('data-work-id') === id);
  const nwh = card('spider-man-no-way-home-2021');
  assert.ok(parseFloat(nwh.style.get('--approach')) >= 24);
  assert.ok(!card('spider-man-2002').style.get('--approach'));
  setWidth(390);
  assert.ok(parseFloat(nwh.style.get('--approach')) >= 24);
});
