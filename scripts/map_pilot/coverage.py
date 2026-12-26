"""Compare regional routes with the legacy projection without deriving any routes from it."""

from collections import Counter, defaultdict
from pathlib import Path

from .model import read_table


def endpoints(row):
    return row["source_work_id"], row["target_work_id"]


def check_pending(reasons: dict, details: dict, backlog: dict) -> dict:
    """The endpoints need not share a regional map. Track each reason independently."""
    pending = set()
    issues = []
    for key, row in reasons.items():
        kind = row["reason_kind"]
        if kind not in {"explicit_relation", "multiverse_transition", "shared_entity"}:
            raise ValueError(f"unknown reason kind: {kind} ({key})")
        if kind == "shared_entity" or details[key]["state"] != "pending":
            continue
        pending.add(key)
        record = backlog.get(key)
        if not record:
            issues.append(f"untracked connection: {key}")
        elif record["verification_statuses"] != row["verification_statuses"] or not record["review_question_ja"].strip():
            issues.append(f"review pending connection: {key}")
        else:
            details[key]["review_question_ja"] = record["review_question_ja"]
    for key in sorted(backlog.keys() - pending):
        issues.append(f"stale pending connection: {key}")
    if issues:
        raise ValueError("Check data/map_pilot/pending_connections.csv:\n" + "\n".join(issues))
    return dict(Counter(reasons[key]["reason_kind"] for key in sorted(pending)))


def matches(reason, relation):
    if relation["kind"] == "character_link":
        # The projection lists the two appearances. Identity evidence is checked separately by the model.
        refs = [ref for ref in relation["fact_refs"] if ref["fact_table"] != "entity_relations.csv"]
        return (reason["reason_kind"] == "shared_entity" and len(refs) == 2
                and all(ref["fact_table"] == "appearances.csv" and ref["role"] == reason["entity_id"] for ref in refs)
                and {ref["fact_id"] for ref in refs} == set(reason["support_fact_ids"].split("|")))
    refs = {ref["fact_table"]: ref["fact_id"] for ref in relation["fact_refs"]}
    if set(reason["support_fact_ids"].split("|")) != set(refs.values()):
        return False
    if relation["kind"] != "crossover":
        return (reason["reason_kind"] == "explicit_relation"
                and reason["relation_id"] == refs["work_relations.csv"])
    return (reason["reason_kind"] == "multiverse_transition"
            and reason["transition_id"] == refs["multiverse_transitions.csv"]
            and reason["event_id"] == refs["events.csv"]
            and reason["event_occurrence_id"] == refs["event_occurrences.csv"]
            and reason["participant_fact_ids"] == refs["transition_participants.csv"]
            and reason["source_continuity_id"] == relation["source_continuity_id"]
            and reason["destination_continuity_id"] == relation["destination_continuity_id"])


def supports(relation):
    events = relation.get("credit_events", {})
    refs = relation["fact_refs"]
    if relation["kind"] == "character_link":
        for entity in sorted({ref["role"] for ref in refs}):
            yield dict(relation, fact_refs=[ref for ref in refs if ref["role"] == entity])
        return
    base = [ref for ref in refs if ref["role"] not in events]
    if base or not events:
        yield dict(relation, fact_refs=base)
    for event, crossing in events.items():
        yield dict(crossing, kind="crossover", fact_refs=[ref for ref in refs if ref["role"] == event])


def check_character_routes(root, reasons, details, by_pair):
    """Check prewatch reachability without treating an existing path as identity evidence."""
    holds = read_table(root / "data/map_pilot/character_holds.csv", "reason_id")
    routes = defaultdict(set)
    for (source, target), pair in by_pair.items():
        if pair["maps"]:
            routes[source].add(target)
    reachable = {}
    counts = Counter()
    issues = []
    for key, reason in reasons.items():
        if reason["reason_kind"] != "shared_entity":
            continue
        source, target = endpoints(reason)
        if source not in reachable:
            seen, todo = set(), [source]
            while todo:
                work = todo.pop()
                if work not in seen:
                    seen.add(work)
                    todo.extend(routes[work] - seen)
            reachable[source] = seen
        detail = details[key]
        if detail["state"] != "pending":
            result = detail["state"]
        elif target in routes[source]:
            result = "other_reason"
        elif target in reachable[source]:
            result = "indirect"
        else:
            hold = holds.pop(key, None)
            if (not hold or not hold["note_ja"].strip()
                    or hold["verification_statuses"] != reason["verification_statuses"]):
                issues.append(f"review disconnected character: {key}")
                continue
            result = "held"
            detail["note_ja"] = hold["note_ja"]
        detail["route_check"] = result
        counts[result] += 1
    if holds:
        issues.append(f"stale character hold: {sorted(holds)}")
    if issues:
        raise ValueError("\n".join(issues))
    return dict(counts)


def compare_maps(root: Path, maps: dict) -> dict:
    derived = root / "data/derived"
    works = {key: [] for key in read_table(root / "data/library/works.csv", "work_id")}
    edges = read_table(derived / "work_edges_all.csv", "edge_id")
    reasons = read_table(derived / "work_pair_reasons.csv", "reason_id")
    pairs, by_pair, details = {}, {}, {}
    for key, row in edges.items():
        pair = endpoints(row)
        ids = row["reason_ids"].split("|")
        if (pair in by_pair or not set(pair) <= works.keys() or len(set(pair)) != 2
                or len(ids) != int(row["reason_count"])):
            raise ValueError(f"invalid projected pair: {key}")
        pairs[key] = {"source": pair[0], "target": pair[1], "maps": [], "reasons": ids}
        by_pair[pair] = pairs[key]
        for reason_id in ids:
            if reason_id in details or reason_id not in reasons or endpoints(reasons[reason_id]) != pair:
                raise ValueError(f"invalid projected reason: {reason_id}")
            details[reason_id] = {"kind": reasons[reason_id]["reason_kind"], "maps": [], "state": "pending"}
    if reasons.keys() != details.keys():
        raise ValueError("orphaned projected reason")

    comparisons = defaultdict(list)
    for slug, model in maps.items():
        for work in model["works"]:
            works[work["work_id"]].append(slug)
        for row in model["inventory"]:
            if row["disposition"] == "unmapped":
                comparisons[row["kind"], row["id"]].append(slug)
        relations = {row["relation_id"]: row for row in model["relations"]}
        for edge in model["edges"]:
            pair = by_pair.get(endpoints(edge))
            relation = relations[edge["relation_id"]]
            for support in supports(relation):
                matched = [rid for rid in pair["reasons"] if matches(reasons[rid], support)] if pair else []
                if len(matched) != 1:
                    raise ValueError(f"projection mismatch: {relation['fact_refs'][0]['fact_id']}")
                detail = details[matched[0]]
                detail["state"] = "mapped"
                detail["maps"].append(slug)
            if slug not in pair["maps"]:
                pair["maps"].append(slug)

    for key, row in reasons.items():
        if details[key]["state"] == "mapped":
            continue
        if row["reason_kind"] == "explicit_relation":
            refs = [("work_relations.csv", row["relation_id"])]
        elif row["reason_kind"] == "shared_entity":
            refs = [("appearances.csv", item) for item in row["support_fact_ids"].split("|")]
        else:
            continue
        common = set.intersection(*(set(comparisons.get(ref, ())) for ref in refs))
        if common:
            details[key].update(state="comparison", compared_in=sorted(common))
    backlog = read_table(root / "data/map_pilot/pending_connections.csv", "reason_id")
    tracked = check_pending(reasons, details, backlog)
    appearances = read_table(root / "data/library/appearances.csv", "appearance_id")
    coverage = {key: Counter() for key in works}
    for row in appearances.values():
        if row["verification_status"] != "superseded":
            coverage[row["work_id"]][row["verification_status"]] += 1
    gaps = sorted(key for key, counts in coverage.items() if not counts)
    summary = {
        "works_with_appearances": len(works) - len(gaps),
        "character_routes": check_character_routes(root, reasons, details, by_pair),
        "pending_connections": tracked,
        "works": len(works), "works_on_maps": sum(bool(value) for value in works.values()),
        "pairs": len(pairs), "pairs_on_maps": sum(bool(row["maps"]) for row in pairs.values()),
        "reasons": len(details), "reason_states": dict(Counter(row["state"] for row in details.values())),
    }
    return {"summary": summary, "works": works, "works_without_appearances": gaps,
            "appearance_coverage": coverage, "pairs": pairs, "reasons": details}
