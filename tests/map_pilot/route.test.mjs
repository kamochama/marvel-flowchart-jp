import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRouteResolver } from '../../views/map_pilot/route.mjs';

const graph = JSON.parse(readFileSync(process.env.MARVEL_MAP_PILOT_GRAPH, 'utf8'));
const cases = JSON.parse(readFileSync(new URL('./selection-cases.json', import.meta.url), 'utf8'));
const raimi = cases.find(({ selected }) => selected === 'spider-man-3-2007');

function assertCase(resolve, { selected, workIds, edgeIds }) {
  assert.deepEqual(resolve(selected), { workIds: [...workIds].sort(), edgeIds: [...edgeIds].sort() });
}

function withEdge(kind, source, target) {
  const edge = {
    edge_id: `${kind}:${source}:${target}`,
    source_work_id: source,
    target_work_id: target,
    kind,
  };
  return { ...graph, edges: [...graph.edges, edge] };
}

for (const expectation of cases) {
  test(`exact route for ${expectation.selected ?? 'cleared selection'}`, () => {
    assertCase(createRouteResolver(graph), expectation);
  });
}

test('missing_sequel_fails_independent_expectation', () => {
  const edges = graph.edges.filter(({ edge_id }) => edge_id !== 'sequel:spider-man-2-2004:spider-man-3-2007');
  assert.equal(edges.length, 6);
  const resolve = createRouteResolver({ ...graph, edges });
  assert.throws(() => assertCase(resolve, raimi), { code: 'ERR_ASSERTION' });
});

test('promoted_shortcut_fails_independent_expectation', () => {
  const resolve = createRouteResolver(withEdge('sequel', 'spider-man-2002', 'spider-man-3-2007'));
  assert.throws(() => assertCase(resolve, raimi), { code: 'ERR_ASSERTION' });
});

test('character_context_does_not_propagate', () => {
  const resolve = createRouteResolver(withEdge('character_context', 'spider-man-2002', 'spider-man-3-2007'));
  assertCase(resolve, raimi);
});

test('a background link stops at its source and does not become a prerequisite', () => {
  const key = 'the-amazing-spider-man-2-2014';
  const resolve = createRouteResolver(withEdge('lore', key, 'spider-man-2-2004'));
  assertCase(resolve, raimi);
  assert.deepEqual(resolve('spider-man-2-2004').workIds, ['spider-man-2-2004', 'spider-man-2002', key]);
});

test('crossovers_encountered_in_predecessors_do_not_propagate', () => {
  const resolve = createRouteResolver(withEdge('crossover', 'the-amazing-spider-man-2-2014', 'spider-man-2-2004'));
  assertCase(resolve, raimi);
});

test('cycle_and_unknown_work_are_rejected', () => {
  assert.throws(() => createRouteResolver(withEdge('sequel', 'spider-man-3-2007', 'spider-man-2-2004')), /cycle/);
  assert.throws(() => createRouteResolver(graph)('broken-id'), /unknown work/);
});

test('a direct crossover and a sequel path back to its source are rejected as a cycle', () => {
  const loop = withEdge('crossover', 'spider-man-3-2007', 'spider-man-2002');
  assert.throws(() => createRouteResolver(loop), /cycle/);
});
