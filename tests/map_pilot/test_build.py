import csv
import hashlib
import json
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from scripts.map_pilot.build import build_pilot
from scripts.map_pilot.model import load_pilot

ROOT = Path(__file__).resolve().parents[2]
CONFIG = Path("data/map_pilot/spider_man.json")
LANES = {
    "raimi": ["spider-man-2002", "spider-man-2-2004", "spider-man-3-2007"],
    "mcu": ["spider-man-homecoming-2017", "spider-man-far-from-home-2019", "spider-man-no-way-home-2021"],
    "webb": ["the-amazing-spider-man-2012", "the-amazing-spider-man-2-2014"],
}
EDGES = {
    ("spider-man-2002", "spider-man-2-2004", "sequel"),
    ("spider-man-2-2004", "spider-man-3-2007", "sequel"),
    ("spider-man-homecoming-2017", "spider-man-far-from-home-2019", "sequel"),
    ("spider-man-far-from-home-2019", "spider-man-no-way-home-2021", "sequel"),
    ("the-amazing-spider-man-2012", "the-amazing-spider-man-2-2014", "sequel"),
    ("spider-man-3-2007", "spider-man-no-way-home-2021", "crossover"),
    ("the-amazing-spider-man-2-2014", "spider-man-no-way-home-2021", "crossover"),
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def edit_csv(path, change):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        fields, rows = reader.fieldnames, list(reader)
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(change(rows))


class PilotBuildTests(unittest.TestCase):
    def test_build_has_exact_works_and_seven_grounded_edges(self):
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "pilot"
            build_pilot(ROOT, destination)
            graph = read_json(destination / "graph.json")
        self.assertEqual(len(graph["works"]), 8)
        self.assertEqual({item["work_id"] for item in graph["works"]}, {work for lane in LANES.values() for work in lane})
        self.assertEqual({item["lane_id"]: item["work_ids"] for item in graph["lanes"]}, LANES)
        for lane in graph["lanes"]:
            self.assertEqual(lane["entry_work_id"], LANES[lane["lane_id"]][0])
        self.assertEqual(len(graph["edges"]), 7)
        self.assertEqual({(edge["source_work_id"], edge["target_work_id"], edge["kind"])
                          for edge in graph["edges"]}, EDGES)
        self.assertTrue(all(edge["explanation_ja"].strip() for edge in graph["edges"]))
        self.assertEqual({(guide["lane_id"], guide["role"]) for guide in graph["watch_guidance"]},
                         {("mcu", "continue_series"), ("raimi", "optional_context"), ("webb", "optional_context")})
        relations = {item["relation_id"]: item for item in graph["relations"]}
        for edge in graph["edges"]:
            facts = {fact["fact_table"]: fact for fact in relations[edge["relation_id"]]["fact_refs"]}
            if edge["kind"] == "sequel":
                self.assertEqual(set(facts), {"work_relations.csv"})
                self.assertEqual(facts["work_relations.csv"]["verification_status"], "source_verified")
                continue
            self.assertEqual(set(facts), {"events.csv", "event_occurrences.csv", "multiverse_transitions.csv",
                                          "transition_participants.csv", "work_continuities.csv"})
            self.assertEqual(facts["events.csv"]["fact_id"], facts["multiverse_transitions.csv"]["fact_id"])
            self.assertEqual(facts["events.csv"]["verification_status"], "source_verified")
            self.assertEqual(facts["work_continuities.csv"]["verification_status"], "legacy_seed")
            self.assertTrue(facts["events.csv"]["sources"])
            self.assertTrue(facts["events.csv"]["reviews"])
            self.assertTrue(edge["anchor_note_ja"].strip())
        statuses = {row["id"]: row.get("status") for row in graph["inventory"]}
        for old_id in (
            "work-relation-spider-man-3-2007-spider-man-no-way-home-2021-crossover",
            "work-relation-the-amazing-spider-man-2-2014-spider-man-no-way-home-2021-crossover",
        ):
            self.assertEqual(statuses[old_id], "superseded")
            self.assertNotIn(old_id, relations)
        for work in ("spider-man-2002", "spider-man-3-2007"):
            self.assertEqual(statuses[f"appearance-{work}-entity-x-f162d4b4b2"], "legacy_seed")

    def test_rejects_missing_source_or_wrong_fact_review(self):
        fact_id = "work-relation-spider-man-2-2004-spider-man-3-2007-sequel"
        other_fact_id = "work-relation-spider-man-2002-spider-man-2-2004-sequel"
        for problem in ("source", "review"):
            with self.subTest(problem=problem), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                shutil.copytree(ROOT / "data/library", root / "data/library")
                shutil.copytree(ROOT / "data/map_pilot", root / "data/map_pilot")
                reviews = root / "data/content_audit/reviews.csv"
                reviews.parent.mkdir()
                shutil.copyfile(ROOT / "data/content_audit/reviews.csv", reviews)
                if problem == "source":
                    edit_csv(root / "data/library/sources.csv", lambda rows: [
                        row for row in rows if row["source_id"] != "sony-spider-man-3-raimi-continuation-current"
                    ])
                else:
                    edit_csv(reviews, lambda rows: [
                        dict(row, fact_id=other_fact_id) if row["fact_id"] == fact_id else row for row in rows
                    ])
                destination = root / "pilot"
                with self.assertRaisesRegex(ValueError, problem):
                    build_pilot(root, destination)
                self.assertFalse(destination.exists())

    def test_crossing_rejects_wrong_occurrence_traveler_and_anchor(self):
        wrong_refs = {
            "occurrence_id": "event-occurrence-nwh-webb-peter-arrival",
            "participant_id": "transition-participant-nwh-webb-peter",
            "anchor_membership_id": "work-continuity-the-amazing-spider-man-2-2014-continuity-spider-man-amazing",
        }
        for key, wrong_id in wrong_refs.items():
            with self.subTest(key=key), tempfile.TemporaryDirectory() as temporary:
                config = read_json(ROOT / CONFIG)
                crossing = next(row for row in config["crossovers"] if row["relation_id"] == "arrival-raimi-peter")
                crossing[key] = wrong_id
                path = Path(temporary) / "invalid.json"
                path.write_text(json.dumps(config), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, key):
                    load_pilot(ROOT, path)

    def test_crossing_rejects_wrong_entity_in_matching_participant_row(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            shutil.copytree(ROOT / "data/library", root / "data/library")
            shutil.copytree(ROOT / "data/content_audit", root / "data/content_audit")
            path = root / "data/library/transition_participants.csv"
            edit_csv(path, lambda rows: [
                dict(row, entity_id="entity-x-f8b1d323de")
                if row["transition_participant_id"] == "transition-participant-nwh-raimi-peter" else row
                for row in rows
            ])
            with self.assertRaisesRegex(ValueError, "traveler_entity_id"):
                load_pilot(root, ROOT / CONFIG)

    def test_crossing_rejects_superseded_support(self):
        supports = (
            ("events.csv", "event_id", "event-nwh-raimi-peter-arrival"),
            ("event_occurrences.csv", "event_occurrence_id", "event-occurrence-nwh-raimi-peter-arrival"),
            ("multiverse_transitions.csv", "transition_id", "event-nwh-raimi-peter-arrival"),
            ("transition_participants.csv", "transition_participant_id", "transition-participant-nwh-raimi-peter"),
            ("work_continuities.csv", "work_continuity_id",
             "work-continuity-spider-man-3-2007-continuity-spider-man-raimi"),
        )
        for table, key, fact in supports:
            with self.subTest(table=table), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                shutil.copytree(ROOT / "data/library", root / "data/library")
                shutil.copytree(ROOT / "data/content_audit", root / "data/content_audit")
                edit_csv(root / "data/library" / table, lambda rows: [
                    dict(row, verification_status="superseded") if row[key] == fact else row for row in rows
                ])
                with self.assertRaisesRegex(ValueError, "inactive crossing support"):
                    load_pilot(root, ROOT / CONFIG)

    def test_build_is_deterministic_and_read_only(self):
        paths = sorted((ROOT / "data/library").glob("*.csv"))
        paths += [ROOT / "data/content_audit/reviews.csv", ROOT / "data/derived/flowchart.json", ROOT / "index.html"]

        def hashes():
            return {path: hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}

        initial = hashes()
        with tempfile.TemporaryDirectory() as temporary:
            first, second = (Path(temporary) / name for name in ("first", "second"))
            for destination in (first, second):
                build_pilot(ROOT, destination)
            self.assertEqual((first / "graph.json").read_bytes(), (second / "graph.json").read_bytes())
            dumps = []
            for destination in (first, second):
                with closing(sqlite3.connect(destination / "map.sqlite")) as db:
                    self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
                    self.assertEqual(db.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
                    self.assertEqual(db.execute("SELECT count(*) FROM edges").fetchone(), (7,))
                    self.assertEqual(db.execute("SELECT count(*) FROM works").fetchone(), (8,))
                    dumps.append(list(db.iterdump()))
            self.assertEqual(*dumps)
            with self.assertRaisesRegex(ValueError, "output"):
                build_pilot(ROOT, first)
            self.assertEqual((first / "graph.json").read_bytes(), (second / "graph.json").read_bytes())
        self.assertEqual(hashes(), initial)

    def test_cli_builds_to_explicit_output(self):
        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "pilot"
            result = subprocess.run(
                [sys.executable, "-B", "-m", "scripts.map_pilot.build", "--repo-root", str(ROOT),
                 "--out", str(destination)], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=30,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(read_json(destination / "graph.json")["schema_version"], 1)

    def test_preview_has_all_relative_assets(self):
        with tempfile.TemporaryDirectory() as temporary:
            out = Path(temporary) / "preview"
            build_pilot(ROOT, out)
            self.assertEqual({file.name for file in out.iterdir()},
                             {"index.html", "style.css", "route.mjs", "watch.mjs", "app.mjs", "graph.json", "map.sqlite"})
            html = (out / "index.html").read_text(encoding="utf-8")
            self.assertIn('href="style.css"', html)
            self.assertIn('src="app.mjs"', html)

    def test_inventory_covers_typed_facts_and_editorial_guides(self):
        graph = load_pilot(ROOT, ROOT / CONFIG)
        inventory = {(row["kind"], row["id"]): row["disposition"] for row in graph["inventory"]}
        refs = {(item["fact_table"], item["fact_id"])
                for relation in graph["relations"] for item in relation["fact_refs"]}
        self.assertEqual(len(refs), 15)
        self.assertTrue(all(inventory.get(ref) == "from_existing_fact" for ref in refs))
        for lane in ("mcu", "raimi", "webb"):
            self.assertEqual(inventory.get(("watch_guidance", f"spider-man-no-way-home-2021:{lane}")), "editorial")
