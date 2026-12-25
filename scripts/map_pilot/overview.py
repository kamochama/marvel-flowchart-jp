"""Assemble an overview from explicitly selected, already checked regional edges."""

import json
from pathlib import Path


def project_overview(config_path: Path, maps: dict) -> dict:
    config = json.loads(config_path.read_text(encoding="utf-8"))
    catalogue = {work["work_id"]: work for graph in maps.values() for work in graph["works"]}
    lanes, works, edges, relations = [], {}, {}, {}
    stages = {}
    for lane in config["lanes"]:
        ids = lane["work_ids"]
        if not ids:
            raise ValueError(f"empty overview lane: {lane['lane_id']}")
        positions = lane["positions"]
        if len(positions) != len(ids) or positions != sorted(set(positions)) or positions[0] < 1:
            raise ValueError(f"invalid overview positions: {lane['lane_id']}")
        for work_id, position in zip(ids, positions):
            if work_id not in catalogue or work_id in works:
                raise ValueError(f"invalid overview work: {work_id}")
            works[work_id] = catalogue[work_id]
            stages[work_id] = position
        lanes.append(dict(lane, entry_work_id=ids[0]))
    if works.keys() != catalogue.keys():
        raise ValueError(f"missing overview works: {sorted(catalogue.keys() - works.keys())}")

    for slug, edge_ids in config["map_edges"].items():
        region = maps[slug]
        region_edges = {edge["edge_id"]: edge for edge in region["edges"]}
        region_relations = {relation["relation_id"]: relation for relation in region["relations"]}
        for edge_id in edge_ids:
            edge = region_edges.get(edge_id)
            if (edge is None or edge_id in edges
                    or edge["source_work_id"] not in works or edge["target_work_id"] not in works):
                raise ValueError(f"invalid overview edge: {slug}/{edge_id}")
            edges[edge_id] = edge
            relation_id = edge["relation_id"]
            relations[relation_id] = region_relations[relation_id]

    # Keep the preferred wording for shared edges, then include every other
    # regional connection once. Placement never creates a relationship.
    for region in maps.values():
        refs = {r["relation_id"]: r for r in region["relations"]}
        for edge in region["edges"]:
            prior = edges.setdefault(edge["edge_id"], edge)
            if any(prior[k] != v for k, v in edge.items() if k != "explanation_ja"):
                raise ValueError(f"conflicting edge: {edge['edge_id']}")
            rid = edge["relation_id"]
            if relations.setdefault(rid, refs[rid]) != refs[rid]:
                raise ValueError(f"conflicting relation: {rid}")
            if stages[edge["source_work_id"]] >= stages[edge["target_work_id"]]:
                raise ValueError(f"backwards overview edge: {edge['edge_id']}")
    pairs = {(e["source_work_id"], e["target_work_id"]) for e in edges.values()}
    previews = [e for region in maps.values() for e in region.get("previews", [])]
    for edge in previews:
        pair = edge["source_work_id"], edge["target_work_id"]
        if pair in pairs or stages[pair[0]] >= stages[pair[1]]:
            raise ValueError(f"invalid preview pair: {pair}")
        pairs.add(pair)
    main = config["main_lane_id"]
    trunk = next((lane for lane in lanes if lane["lane_id"] == main), None)
    if trunk is None:
        raise ValueError(f"invalid overview main lane: {main}")
    milestones = config["milestones"]
    if not set(milestones) <= set(trunk["work_ids"]) or len(set(milestones)) != len(milestones):
        raise ValueError("overview milestones must be distinct works on the main lane")
    cautions = {}
    for graph in maps.values():
        for row in graph["inventory"]:
            if row["kind"] == "work_caution" and row["id"] in works:
                cautions[row["id"]] = row
    return {"schema_version": 1, "main_lane_id": main, "milestones": milestones,
            "works": list(works.values()), "lanes": lanes, "stages": stages, "previews": previews,
            "relations": list(relations.values()), "edges": list(edges.values()), "watch_guidance": [],
            "inventory": list(cautions.values())}
