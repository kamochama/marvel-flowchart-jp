"""Read the pilot's explicitly selected facts and validate their provenance."""

import csv
import json
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit

TABLE_KEYS = {
    "works.csv": "work_id",
    "work_relations.csv": "work_relation_id",
    "events.csv": "event_id",
    "event_occurrences.csv": "event_occurrence_id",
    "multiverse_transitions.csv": "transition_id",
    "transition_participants.csv": "transition_participant_id",
    "work_continuities.csv": "work_continuity_id",
    "appearances.csv": "appearance_id",
    "entities.csv": "entity_id",
    "entity_relations.csv": "entity_relation_id",
    "continuities.csv": "continuity_id",
    "evidence.csv": "evidence_id",
    "sources.csv": "source_id",
    "reviews.csv": "review_id",
}


def read_table(path: Path, key: str) -> dict:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if key not in (reader.fieldnames or ()):
            raise ValueError(f"missing key column {key}: {path.name}")
        result = {}
        for row in reader:
            row_id = row[key]
            if not row_id or row_id in result or None in row or None in row.values():
                raise ValueError(f"invalid CSV row: {path.name}:{reader.line_num}")
            result[row_id] = row
    return result


class CanonicalFacts:
    def __init__(self, repo_root: Path):
        self.tables = {}
        for name, key in TABLE_KEYS.items():
            directory = "content_audit" if name == "reviews.csv" else "library"
            self.tables[name] = read_table(repo_root / "data" / directory / name, key)
        self.evidence_by_fact = defaultdict(list)
        self.reviews_by_fact = defaultdict(list)
        for row in self.tables["evidence.csv"].values():
            self.evidence_by_fact[row["fact_table"], row["fact_id"]].append(row)
        for row in self.tables["reviews.csv"].values():
            self.reviews_by_fact[row["fact_table"], row["fact_id"]].append(row)

    def row(self, table: str, fact_id: str) -> dict:
        try:
            return self.tables[table][fact_id]
        except KeyError as exc:
            raise ValueError(f"missing reference {table}:{fact_id}") from exc

    def reference(self, table: str, fact_id: str, role: str) -> dict:
        fact = self.row(table, fact_id)
        sources = []
        for evidence in sorted(self.evidence_by_fact[table, fact_id], key=lambda row: row["evidence_id"]):
            source = self.row("sources.csv", evidence["source_id"])
            url = urlsplit(source["url"])
            if url.scheme not in {"http", "https"} or not url.hostname:
                raise ValueError(f"invalid source URL: {source['source_id']}")
            sources.append({
                "evidence_id": evidence["evidence_id"], "source_id": source["source_id"],
                "url": source["url"], "evidence_role": evidence["evidence_role"],
            })
        evidence_roles = {item["evidence_id"]: item["evidence_role"] for item in sources}
        reviews = []
        for review in sorted(self.reviews_by_fact[table, fact_id], key=lambda row: row["review_id"]):
            ids = sorted(filter(None, review["evidence_ids"].split("|")))
            if not set(ids) <= self.tables["evidence.csv"].keys():
                raise ValueError(f"review references missing evidence: {review['review_id']}")
            reviews.append({
                "review_id": review["review_id"], "new_verification_status": review["new_verification_status"],
                "evidence_ids": ids,
            })
        status = fact["verification_status"]
        if status == "source_verified" and not any(
            review["new_verification_status"] == "source_verified"
            and any(evidence_roles.get(item) in {"primary", "supporting"} for item in review["evidence_ids"])
            for review in reviews
        ):
            raise ValueError(f"missing qualifying source and review for {table}:{fact_id}")
        return {
            "fact_table": table, "fact_id": fact_id, "role": role, "verification_status": status,
            "sources": sources, "reviews": reviews,
        }


def required_text(row: dict, field: str) -> str:
    value = row.get(field)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"missing text: {field}")
    return value


def edge_row(source: str, target: str, relation: dict, config: dict) -> dict:
    kind = relation["kind"]
    return {
        "edge_id": f"{kind}:{source}:{target}", "source_work_id": source, "target_work_id": target,
        "kind": kind, "relation_id": relation["relation_id"], "explanation_ja": required_text(config, "explanation_ja"),
        "anchor_note_ja": required_text(config, "anchor_note_ja") if kind == "crossover" else "",
    }


def crossing_rows(facts: CanonicalFacts, item: dict) -> tuple[dict, dict]:
    event = facts.row("events.csv", item["event_id"])
    occurrence = facts.row("event_occurrences.csv", item["occurrence_id"])
    transition = facts.row("multiverse_transitions.csv", item["transition_id"])
    participant = facts.row("transition_participants.csv", item["participant_id"])
    anchor = facts.row("work_continuities.csv", item["anchor_membership_id"])
    source, target = item["source_work_id"], item["target_work_id"]
    origin = transition["source_continuity_id"]
    destination = transition["destination_continuity_id"]
    if (occurrence["event_id"], occurrence["work_id"], occurrence["occurrence_kind"]) != (event["event_id"], target, "depicted"):
        raise ValueError(f"occurrence_id disagrees with event or target: {item['occurrence_id']}")
    # These historical arrival transition IDs intentionally match the event IDs.
    if transition["transition_id"] != event["event_id"] or event["primary_continuity_id"] != destination:
        raise ValueError(f"transition_id disagrees with event: {item['transition_id']}")
    if (participant["transition_id"], participant["participant_role"]) != (transition["transition_id"], "traveler"):
        raise ValueError(f"participant_id disagrees with transition: {item['participant_id']}")
    if participant["entity_id"] != item["traveler_entity_id"]:
        raise ValueError(f"traveler_entity_id disagrees with participant: {item['participant_id']}")
    if (anchor["work_id"], anchor["continuity_id"]) != (source, origin):
        raise ValueError(f"anchor_membership_id disagrees with source or origin: {item['anchor_membership_id']}")
    for key, row in (("event_id", event), ("occurrence_id", occurrence),
                     ("transition_id", transition), ("participant_id", participant)):
        if row["verification_status"] != "source_verified":
            raise ValueError(f"inactive crossing support: {key} {item[key]}")
    if anchor["verification_status"] not in {"source_verified", "legacy_seed"}:
        raise ValueError(f"inactive crossing support: anchor_membership_id {item['anchor_membership_id']}")
    facts.row("entities.csv", participant["entity_id"])
    facts.row("continuities.csv", origin)
    facts.row("continuities.csv", destination)
    relation = {
        "relation_id": item["relation_id"], "kind": "crossover", "source_continuity_id": origin,
        "destination_continuity_id": destination, "entity_id": participant["entity_id"], "target_work_id": target,
        "fact_refs": [
            facts.reference("events.csv", item["event_id"], "event"),
            facts.reference("event_occurrences.csv", item["occurrence_id"], "depiction"),
            facts.reference("multiverse_transitions.csv", item["transition_id"], "transition"),
            facts.reference("transition_participants.csv", item["participant_id"], "traveler"),
            facts.reference("work_continuities.csv", item["anchor_membership_id"], "map_anchor"),
        ],
    }
    return relation, edge_row(source, target, relation, item)


def attach_credit(facts, relation, scene):
    """Keep each crossing's support separate even when the viewer draws one arrow."""
    event_id = scene["event"]
    event = facts.row("events.csv", event_id)
    transition = facts.row("multiverse_transitions.csv", event_id)
    occurrence = facts.row("event_occurrences.csv", scene["occurrence"])
    participant = facts.row("transition_participants.csv", scene["participant"])
    origin, destination = transition["source_continuity_id"], transition["destination_continuity_id"]
    pair = {relation["source_work_id"], relation["target_work_id"]}
    if (relation["kind"] != "bridge" or occurrence["work_id"] not in pair
            or occurrence["occurrence_kind"] != "post_credit" or occurrence["event_id"] != event_id
            or participant["transition_id"] != event_id or event["primary_continuity_id"] != destination
            or event_id in relation.get("credit_events", {})):
        raise ValueError(f"invalid credit scene: {event_id}")
    anchor, = pair - {occurrence["work_id"]}
    refs = [("events.csv", event_id), ("multiverse_transitions.csv", event_id),
            ("event_occurrences.csv", scene["occurrence"]), ("transition_participants.csv", scene["participant"])]
    if participant["participant_role"] == "traveler":
        appearance = facts.row("appearances.csv", scene["appearance"])
        if (appearance["work_id"], appearance["entity_id"]) != (anchor, participant["entity_id"]):
            raise ValueError(f"wrong traveler anchor: {event_id}")
        refs.append(("appearances.csv", scene["appearance"]))
    elif participant["participant_role"] != "vehicle" or not scene.get("membership") or "appearance" in scene:
        raise ValueError(f"invalid credit participant: {event_id}")
    if scene.get("membership"):
        membership = facts.row("work_continuities.csv", scene["membership"])
        # The ship's anchor is its origin. Eddie's home film anchors his return destination.
        continuity = origin if participant["participant_role"] == "vehicle" else destination
        if (membership["work_id"], membership["continuity_id"]) != (anchor, continuity):
            raise ValueError(f"wrong credit continuity: {event_id}")
        refs.append(("work_continuities.csv", scene["membership"]))
    for table, key in refs:
        ref = facts.reference(table, key, event_id)
        if ref["verification_status"] != "source_verified" and not (
                table == "work_continuities.csv" and "appearance" in scene and ref["verification_status"] == "legacy_seed"):
            raise ValueError(f"inactive credit support: {key}")
        relation["fact_refs"].append(ref)
    relation.setdefault("credit_events", {})[event_id] = {
        "source_continuity_id": origin, "destination_continuity_id": destination,
    }


def guide_link(facts: CanonicalFacts, item: dict, membership: dict) -> tuple[dict, dict]:
    """Follow only an explicitly selected existing pair, without certifying a sequel or world crossing."""
    source, target, kind = item["source"], item["target"], item["fact_kind"]
    fact_id = f"work-relation-{source}-{target}-{kind.replace('_', '-')}"
    fact = facts.row("work_relations.csv", fact_id)
    map_kind = {"crossover": "assembly", "sequel": "series", "lead_in": "story",
                "story_link": "story", "aftermath": "story", "world_lore": "lore"}.get(kind)
    if kind == "spinoff":
        map_kind = "spinoff"
    if item.get("bridge"):
        permitted = {("crossover", "multiverse"): "bridge", ("lead_in", "multiverse"): "bridge",
                     ("crossover", "uncertain_legacy_tv"): "assembly"}
        map_kind = permitted.get((kind, fact["continuity_scope"]))
        if (map_kind is None
                or fact["directness"] != "direct" or fact["verification_status"] != "source_verified"):
            raise ValueError(f"invalid multiverse reference: {fact_id}")
    if item.get("side_story"):
        if kind != "story_link" or fact["directness"] != "indirect":
            raise ValueError(f"invalid side story: {fact_id}")
        map_kind = "side_story"
    if item.get("callback"):
        if (item.get("bridge") or kind != "crossover" or fact["directness"] != "indirect"
                or fact["continuity_scope"] != "uncertain_return_continuity"
                or not any(e["evidence_role"] in {"primary", "supporting"}
                           for e in facts.evidence_by_fact["work_relations.csv", fact_id])):
            raise ValueError(f"invalid role callback: {fact_id}")
        map_kind = "callback"
    if kind == "variant_callback" and not item.get("bridge"):
        if (fact["relation_scope"], fact["directness"], fact["continuity_scope"],
                fact["verification_status"]) != ("variant_meta", "proxy", "variant", "source_verified"):
            raise ValueError(f"invalid variant callback: {fact_id}")
        map_kind = "callback"
    scope = "same_or_intended"
    if item.get("tv_background"):
        if target != "agents-of-s-h-i-e-l-d-20132020" or map_kind not in {"story", "lore"} or item.get("bridge"):
            raise ValueError(f"invalid TV background: {fact_id}")
        scope, map_kind = "uncertain_legacy_tv", "lore"
    if (not map_kind or source not in membership or target not in membership or source == target
            or (fact["source_work_id"], fact["target_work_id"], fact["relation_kind"]) != (source, target, kind)
            or (not item.get("bridge") and map_kind != "callback" and fact["continuity_scope"] != scope)
            or fact["verification_status"] not in {"legacy_seed", "source_verified"}):
        raise ValueError(f"invalid story reference: {fact_id}")
    relation = {"relation_id": fact_id, "kind": map_kind, "source_work_id": source, "target_work_id": target,
                "fact_refs": [facts.reference("work_relations.csv", fact_id, kind)]}
    return relation, edge_row(source, target, relation, item)


def load_pilot(repo_root: Path, config_path: Path) -> dict:
    config = json.loads(config_path.read_text(encoding="utf-8"))
    facts = CanonicalFacts(repo_root)
    lanes, works, relations, edges, inventory = [], [], [], [], []
    membership = {}
    lane_ids = set()
    for lane in config["lanes"]:
        lane_id = required_text(lane, "lane_id")
        members = lane["work_ids"]
        if lane_id in lane_ids or not members:
            raise ValueError(f"duplicate or empty lane: {lane_id}")
        lane_ids.add(lane_id)
        lanes.append({
            "lane_id": lane_id, "label_ja": required_text(lane, "label_ja"),
            "entry_work_id": members[0], "work_ids": members,
        })
        inventory.append({"kind": "lane", "id": lane_id, "disposition": "editorial",
                          "note_ja": "地図でたどる視聴入口と系列内の配置。"})
        for work_id in members:
            if work_id in membership:
                raise ValueError(f"duplicate pilot work: {work_id}")
            membership[work_id] = lane_id
            work = facts.row("works.csv", work_id)
            date = work["release_sort_date"]
            works.append({"work_id": work_id, "title_ja": work["title_ja"], "year": int(date[:4]) if date else None})
            if work["status"] == "announced/upcoming":
                works[-1]["release_label"] = "発表時の予定"
            # Presentation of announced films as reviewed in December 2026.
            if work_id == "avengers-doomsday-2026-12-18":
                works[-1].pop("release_label", None)
            if work_id == "avengers-secret-wars-2027-12-17":
                works[-1]["title_ja"] = "アベンジャーズ／シークレット・ウォーズ（原題）"
            if work["status"] == "announced/upcoming" and date.startswith("2027-") and work["format"] in {"film", "animated film"}:
                works[-1]["release_label"] = "公開予定"
            inventory.append({"kind": "work", "id": work_id, "disposition": "from_existing_fact",
                              "note_ja": "works.csv の作品IDに対応する。"})

    by_id = {work["work_id"]: work for work in works}
    for work_id, note in config.get("release_date_holds", {}).items():
        if work_id not in by_id or not isinstance(note, str) or not note.strip():
            raise ValueError(f"invalid release date hold: {work_id}")
        by_id[work_id].update(year=None, release_label="日程確認中")
        inventory.append({"kind": "release_date_hold", "id": work_id, "disposition": "editorial",
                          "note_ja": note})

    for item in config["sequels"]:
        fact_id = item["fact_id"]
        fact = facts.row("work_relations.csv", fact_id)
        if (fact["relation_kind"], fact["directness"], fact["verification_status"]) != ("sequel", "direct", "source_verified"):
            raise ValueError(f"not an active verified direct sequel: {fact_id}")
        source, target = fact["source_work_id"], fact["target_work_id"]
        if source not in membership or target not in membership or membership[source] != membership[target]:
            raise ValueError(f"sequel endpoints must share a pilot lane: {fact_id}")
        relation = {"relation_id": fact_id, "kind": "sequel", "source_work_id": source, "target_work_id": target,
                    "fact_refs": [facts.reference("work_relations.csv", fact_id, "direct_sequel")]}
        relations.append(relation)
        edges.append(edge_row(source, target, relation, item))

    for item in config.get("links", []):
        relation, edge = guide_link(facts, item, membership)
        for scene in item.get("credit_scenes", []):
            attach_credit(facts, relation, scene)
        relations.append(relation)
        edges.append(edge)
        if "target_caution_ja" in item:
            inventory.append({"kind": "work_caution", "id": item["target"], "disposition": "editorial",
                              "note_ja": required_text(item, "target_caution_ja")})

    for item in config.get("character_links", []):
        source, target = item["source"], item["target"]
        entities = item["entities"]
        if (source not in membership or target not in membership or source == target
                or not entities or len(set(entities)) != len(entities)):
            raise ValueError(f"invalid character link: {source} to {target}")
        identities = item.get("identities", {})
        if identities and (len(entities) != 1 or not identities.keys() <= {source, target}):
            raise ValueError(f"invalid identity endpoints: {source} to {target}")
        refs = []
        for entity in entities:
            facts.row("entities.csv", entity)
            for work in (source, target):
                appearance_entity = entity
                if work in identities:
                    identity = identities[work]
                    alias = facts.row("entity_relations.csv", identity)
                    if (alias["relation_kind"], alias["target_entity_id"], alias["certainty"],
                            alias["verification_status"]) != ("identity_of", entity, "confirmed", "source_verified"):
                        raise ValueError(f"invalid character identity: {identity}")
                    appearance_entity = alias["source_entity_id"]
                    facts.row("entities.csv", appearance_entity)
                    refs.append(facts.reference("entity_relations.csv", identity, entity))
                key = f"appearance-{work}-{appearance_entity}"
                row = facts.row("appearances.csv", key)
                if ((row["work_id"], row["entity_id"]) != (work, appearance_entity)
                        or row["verification_status"] not in {"legacy_seed", "source_verified"}):
                    raise ValueError(f"invalid character appearance: {key}")
                refs.append(facts.reference("appearances.csv", key, entity))
        relation = {"relation_id": f"characters:{source}:{target}", "kind": "character_link",
                    "source_work_id": source, "target_work_id": target, "fact_refs": refs}
        relations.append(relation)
        edges.append(edge_row(source, target, relation, item))

    for item in config.get("credit_links", []):
        source, target = item["source"], item["target"]
        if source == target or source not in membership or target not in membership or not item["credit_scenes"]:
            raise ValueError(f"invalid credit link: {source} to {target}")
        relation = {"relation_id": f"credits:{source}:{target}", "kind": "bridge",
                    "source_work_id": source, "target_work_id": target, "fact_refs": []}
        for scene in item["credit_scenes"]:
            attach_credit(facts, relation, scene)
        relations.append(relation)
        edges.append(edge_row(source, target, relation, item))

    for item in config["crossovers"]:
        source, target = item["source_work_id"], item["target_work_id"]
        if source not in membership or target not in membership or membership[source] == membership[target]:
            raise ValueError(f"crossover endpoints must be in separate pilot lanes: {item['relation_id']}")
        relation, edge = crossing_rows(facts, item)
        relations.append(relation)
        edges.append(edge)
    for rows, identifier in ((edges, "edge_id"), (relations, "relation_id")):
        if len({row[identifier] for row in rows}) != len(rows):
            raise ValueError(f"duplicate {identifier}")

    for edge in edges:
        kind = edge["kind"]
        inventory.append({"kind": "edge", "id": edge["edge_id"],
                          "disposition": "from_existing_fact" if kind == "sequel" else "editorial",
                          "note_ja": edge["anchor_note_ja"] or edge["explanation_ja"]})
    active_refs = {(ref["fact_table"], ref["fact_id"]): ref
                   for relation in relations for ref in relation["fact_refs"]}
    for (table, fact_id), ref in active_refs.items():
        inventory.append({"kind": table, "id": fact_id, "disposition": "from_existing_fact",
                          "status": ref["verification_status"], "note_ja": "地図の関係を支える既存の事実。"})
    for item in config["comparisons"]:
        table, fact_id = item["fact_table"], item["fact_id"]
        fact = facts.row(table, fact_id)
        inventory.append({"kind": table, "id": fact_id, "disposition": "unmapped",
                          "status": fact["verification_status"], "note_ja": required_text(item, "note_ja")})
        if item.get("show_caution"):
            if (table != "work_relations.csv" or fact["verification_status"] != "legacy_seed"
                    or not {fact["source_work_id"], fact["target_work_id"]} <= membership.keys()):
                raise ValueError(f"review map caution: {fact_id}")
            inventory.append({"kind": "map_caution", "id": fact_id, "disposition": "editorial",
                              "note_ja": item["note_ja"]})
    guides = config["watch_guidance"]
    for guide in guides:
        if (guide["target_work_id"] not in membership or guide["lane_id"] not in lane_ids
                or guide["role"] not in {"continue_series", "optional_context"}):
            raise ValueError("invalid watch guidance reference or role")
        required_text(guide, "note_ja")
        inventory.append({"kind": "watch_guidance", "id": f"{guide['target_work_id']}:{guide['lane_id']}",
                          "disposition": "editorial", "note_ja": guide["note_ja"]})
    # Editorial suggestions are separate from the supported graph and SQLite facts.
    previews = []
    for item in config.get("previews", []):
        source, target = item["source"], item["target"]
        if (source not in membership or target not in membership or source == target
                or by_id[target].get("release_label") != "公開予定"):
            raise ValueError(f"invalid preview: {source} -> {target}")
        previews.append({"edge_id": f"preview:{source}:{target}", "kind": "preview",
                         "source_work_id": source, "target_work_id": target,
                         "explanation_ja": required_text(item, "explanation_ja")})
    return {"schema_version": 1, "works": works, "lanes": lanes, "relations": relations,
            **({"previews": previews} if previews else {}),
            "edges": edges, "watch_guidance": guides, "inventory": inventory}
