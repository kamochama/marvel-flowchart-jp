const directOnly = new Set(['crossover', 'lore', 'side_story', 'bridge']);
const kinds = new Set(['sequel', 'character_context', 'assembly', 'series', 'story', 'spinoff', 'callback', 'preview', ...directOnly]);

export function createRouteResolver(graph) {
  const known = new Set(graph.works.map(work => work.work_id));
  if (known.size !== graph.works.length) throw new Error('duplicate work ID');
  const paths = new Map();
  const crossing = new Map();
  const seenEdges = new Set();
  for (const edge of graph.edges) {
    const { edge_id, source_work_id, target_work_id, kind } = edge;
    if (!edge_id || seenEdges.has(edge_id)) throw new Error(`missing or duplicate edge ID: ${edge_id}`);
    if (!known.has(source_work_id) || !known.has(target_work_id)) throw new Error(`unknown work on edge: ${edge_id}`);
    if (!kinds.has(kind)) throw new Error(`unknown edge kind: ${kind}`);
    seenEdges.add(edge_id);
    if (kind === 'character_context') continue;
    const index = directOnly.has(kind) ? crossing : paths;
    if (!index.has(target_work_id)) index.set(target_work_id, []);
    index.get(target_work_id).push(edge);
  }

  const checked = new Set();
  const visiting = new Set();
  function checkPath(workId) {
    if (visiting.has(workId)) throw new Error(`route cycle: ${workId}`);
    if (checked.has(workId)) return;
    visiting.add(workId);
    for (const edge of paths.get(workId) ?? []) checkPath(edge.source_work_id);
    visiting.delete(workId);
    checked.add(workId);
  }
  for (const workId of known) checkPath(workId);

  function collectPaths(pending) {
    const workIds = new Set();
    const edgeIds = new Set();
    while (pending.length) {
      const workId = pending.pop();
      if (workIds.has(workId)) continue;
      workIds.add(workId);
      for (const edge of paths.get(workId) ?? []) {
        edgeIds.add(edge.edge_id);
        pending.push(edge.source_work_id);
      }
    }
    return { workIds, edgeIds };
  }

  // Only the selected work may open an inter-world crossing or a background link.
  for (const [target, incoming] of crossing) {
    for (const edge of incoming) {
      if (collectPaths([edge.source_work_id]).workIds.has(target)) {
        throw new Error(`crossover cycle: ${edge.edge_id}`);
      }
    }
  }

  return function resolve(selected) {
    if (selected === null) return { workIds: [], edgeIds: [] };
    if (!known.has(selected)) throw new Error(`unknown work: ${selected}`);
    const arrivals = crossing.get(selected) ?? [];
    const origins = arrivals.filter(edge => edge.kind === 'crossover').map(edge => edge.source_work_id);
    const { workIds, edgeIds } = collectPaths([selected, ...origins]);
    for (const edge of arrivals) {
      workIds.add(edge.source_work_id);
      edgeIds.add(edge.edge_id);
    }
    return { workIds: [...workIds].sort(), edgeIds: [...edgeIds].sort() };
  };
}
