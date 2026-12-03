const kinds = new Set(['sequel', 'crossover', 'character_context']);

export function createRouteResolver(graph) {
  const known = new Set(graph.works.map(work => work.work_id));
  if (known.size !== graph.works.length) throw new Error('duplicate work ID');
  const sequel = new Map();
  const crossing = new Map();
  const seenEdges = new Set();
  for (const edge of graph.edges) {
    const { edge_id, source_work_id, target_work_id, kind } = edge;
    if (!edge_id || seenEdges.has(edge_id)) throw new Error(`missing or duplicate edge ID: ${edge_id}`);
    if (!known.has(source_work_id) || !known.has(target_work_id)) throw new Error(`unknown work on edge: ${edge_id}`);
    if (!kinds.has(kind)) throw new Error(`unknown edge kind: ${kind}`);
    seenEdges.add(edge_id);
    if (kind === 'character_context') continue;
    const index = kind === 'sequel' ? sequel : crossing;
    if (!index.has(target_work_id)) index.set(target_work_id, []);
    index.get(target_work_id).push(edge);
  }

  const checked = new Set();
  const visiting = new Set();
  function checkSequel(workId) {
    if (visiting.has(workId)) throw new Error(`sequel cycle: ${workId}`);
    if (checked.has(workId)) return;
    visiting.add(workId);
    for (const edge of sequel.get(workId) ?? []) checkSequel(edge.source_work_id);
    visiting.delete(workId);
    checked.add(workId);
  }
  for (const workId of known) checkSequel(workId);

  return function resolve(selected) {
    if (selected === null) return { workIds: [], edgeIds: [] };
    if (!known.has(selected)) throw new Error(`unknown work: ${selected}`);
    const workIds = new Set();
    const edgeIds = new Set();
    const pending = [selected];
    for (const edge of crossing.get(selected) ?? []) {
      edgeIds.add(edge.edge_id);
      pending.push(edge.source_work_id);
    }
    while (pending.length) {
      const workId = pending.pop();
      if (workIds.has(workId)) continue;
      workIds.add(workId);
      for (const edge of sequel.get(workId) ?? []) {
        edgeIds.add(edge.edge_id);
        pending.push(edge.source_work_id);
      }
    }
    return { workIds: [...workIds].sort(), edgeIds: [...edgeIds].sort() };
  };
}
