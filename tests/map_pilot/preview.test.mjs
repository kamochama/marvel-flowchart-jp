import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mountMap } from '../../views/map_pilot/app.mjs';

const graph = JSON.parse(readFileSync(process.env.MARVEL_MAP_PILOT_GRAPH, 'utf8'));
const cases = JSON.parse(readFileSync(new URL('./selection-cases.json', import.meta.url), 'utf8'));

class Element extends EventTarget {
  constructor(document, tagName) {
    super();
    this.ownerDocument = document;
    this.tagName = tagName;
    this.children = [];
    this.attributes = new Map();
    this.style = new Map();
    this.style.setProperty = this.style.set.bind(this.style);
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attributes.set(key, String(value)); }
  getAttribute(key) { return this.attributes.get(key) ?? null; }
  removeAttribute(key) { this.attributes.delete(key); }
  getBoundingClientRect() {
    const width = this.ownerDocument.width;
    const column = Number.parseInt(this.style.get('grid-column') ?? '1', 10);
    const row = Number(this.style.get('grid-row') ?? 1);
    if (this.tagName === 'button') {
      const x = (column - 1) * 110;
      const y = (row - 1) * 75;
      return { left: x, top: y, right: x + 90, bottom: y + 42, width: 90, height: 42 };
    }
    return { left: 0, top: 0, right: width, bottom: 410, width, height: 410 };
  }
}

function fixture(width) {
  const document = {
    width,
    createElement(tag) { return new Element(this, tag); },
    createElementNS(_namespace, tag) { return this.createElement(tag); },
  };
  let resize;
  document.defaultView = {
    matchMedia: () => ({ get matches() { return document.width <= 680; } }),
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe() {}
      disconnect() {}
    },
  };
  const root = document.createElement('main');
  return { root, setWidth(next) { document.width = next; resize(); } };
}

function descendants(root) { return [root, ...root.children.flatMap(descendants)]; }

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

test('overview highlights the junction; selecting a different lane entry clears that emphasis', () => {
  const { root } = fixture(390);
  const map = mountMap(root, graph);
  const junction = descendants(root).find(node => node.getAttribute('data-work-id') === 'spider-man-no-way-home-2021');
  assert.equal(junction.getAttribute('data-emphasis'), 'junction');
  map.select('spider-man-2002');
  assert.equal(junction.getAttribute('data-emphasis'), 'none');
});
