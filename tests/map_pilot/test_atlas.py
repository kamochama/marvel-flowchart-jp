import csv
import os
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from scripts.map_pilot import build
from scripts.map_pilot.model import CanonicalFacts, guide_link
from tests.map_pilot.test_build import ROOT, edit_csv, read_json


class AtlasTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.out = self.root / "atlas"

    def test_linked_maps_preserve_review_state_and_deterministic_databases(self):
        build.build_atlas(ROOT, self.out)
        second = self.root / "second"
        build.build_atlas(ROOT, second)
        self.assertEqual((self.out / "coverage.json").read_bytes(), (second / "coverage.json").read_bytes())
        slugs = ("spider_man", "avengers", "xmen", "daredevil", "mcu", "founders", "space", "marvels",
                 "magic", "witches", "tva", "what_if", "quantum")
        for slug in slugs:
            html = (self.out / ("index.html" if slug == "spider_man" else slug + ".html")).read_text("utf-8")
            for page in ("index", *slugs[1:]):
                self.assertIn(f'href="{page}.html"', html)
            self.assertIn(f'data-graph="{slug}.json"', html)
            self.assertEqual((self.out / f"{slug}.json").read_bytes(), (second / f"{slug}.json").read_bytes())
            with closing(sqlite3.connect(self.out / f"{slug}.sqlite")) as db:
                with closing(sqlite3.connect(second / f"{slug}.sqlite")) as rebuilt:
                    self.assertEqual(list(db.iterdump()), list(rebuilt.iterdump()))
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
                self.assertEqual(db.execute("PRAGMA integrity_check").fetchone(), ("ok",))
                if slug == "avengers":
                    self.assertEqual(db.execute(
                        "SELECT kind, verification_status, count(*) FROM edges JOIN relation_facts USING(relation_id) "
                        "GROUP BY 1,2 ORDER BY 1").fetchall(),
                        [("assembly", "legacy_seed", 4), ("sequel", "source_verified", 1)])
                if slug == "daredevil":
                    row = db.execute("SELECT disposition,status FROM inventory WHERE id=?",
                        ("work-relation-daredevil-s3-2018-daredevil-born-again-s1-2025-sequel",)).fetchone()
                    self.assertEqual(row, ("unmapped", "legacy_seed"))
        with self.assertRaisesRegex(ValueError, "output"):
            build.build_atlas(ROOT, self.out)

    def test_multiverse_connections_have_reviewed_support_without_asserting_travel(self):
        build.build_atlas(ROOT, self.out)
        for slug, first, second in (
            ("magic", "spider-man-no-way-home-2021", "doctor-strange-in-the-multiverse-of-madness-2022"),
            ("tva", "loki-s2-2023", "deadpool-wolverine-2024"),
        ):
            self.assertTrue((self.out / f"{slug}.json").exists(), slug)
            graph = read_json(self.out / f"{slug}.json")
            bridges = [r for r in graph["relations"] if r["kind"] == "bridge"]
            self.assertEqual([(r["source_work_id"], r["target_work_id"]) for r in bridges], [(first, second)])
            self.assertEqual([ref["fact_table"] for ref in bridges[0]["fact_refs"]], ["work_relations.csv"])
            ref = bridges[0]["fact_refs"][0]
            self.assertEqual(ref["verification_status"], "source_verified")
            self.assertTrue(ref["sources"] and ref["reviews"])
            self.assertNotIn("entity_id", bridges[0])
            self.assertNotIn("source_continuity_id", bridges[0])
        vision = next(work for work in read_json(self.out / "witches.json")["works"]
                      if work["work_id"] == "visionquest-2026-10-14")
        self.assertEqual(vision["release_label"], "発表時の予定")

    def test_bridge_cannot_masquerade_as_a_character_crossing_or_reuse_an_unreviewed_claim(self):
        facts = CanonicalFacts(ROOT)
        config = read_json(ROOT / "data/map_pilot/tva.json")
        item = next(link for link in config["links"] if link.get("bridge"))
        members = {work: lane["lane_id"] for lane in config["lanes"] for work in lane["work_ids"]}
        fact = facts.row("work_relations.csv", "work-relation-loki-s2-2023-deadpool-wolverine-2024-crossover")
        with self.assertRaisesRegex(ValueError, "invalid story reference"):
            guide_link(facts, dict(item, bridge=False), members)
        for key, value in (("verification_status", "legacy_seed"), ("verification_status", "superseded"),
                           ("directness", "indirect"), ("continuity_scope", "uncertain_return_continuity")):
            original = fact[key]
            fact[key] = value
            with self.subTest(key=key, value=value), self.assertRaisesRegex(ValueError, "invalid multiverse"):
                guide_link(facts, item, members)
            fact[key] = original

    def test_seed_link_with_different_endpoint_or_inactive_support_stops_entire_build(self):
        for folder in ("data/library", "data/map_pilot", "views/map_pilot"):
            shutil.copytree(ROOT / folder, self.root / folder)
        reviews = Path("data/content_audit/reviews.csv")
        (self.root / reviews).parent.mkdir()
        shutil.copyfile(ROOT / reviews, self.root / reviews)
        path = self.root / "data/library/work_relations.csv"
        for fields in (dict(verification_status="superseded"), dict(verification_status="conflict"),
                       dict(source_work_id="iron-man-2008"), dict(relation_kind="sequel")):
            with self.subTest(fields=fields):
                shutil.copyfile(ROOT / "data/library/work_relations.csv", path)
                edit_csv(path, lambda rows: [
                    dict(row, **fields) if row["work_relation_id"] == "work-relation-thor-2011-the-avengers-2012-crossover"
                    else row for row in rows])
                with self.assertRaisesRegex(ValueError, "thor-2011"):
                    build.build_atlas(self.root, self.out)
                self.assertFalse(self.out.exists())

    def test_independent_routes_and_layout(self):
        build.build_atlas(ROOT, self.out)
        node = os.environ.get("MARVEL_MAP_PILOT_NODE") or shutil.which("node")
        result = subprocess.run([node, "--test", "tests/map_pilot/atlas.test.mjs"],
            cwd=ROOT, env=dict(os.environ, ATLAS_DIR=str(self.out)), capture_output=True,
            text=True, encoding="utf-8", timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_coverage_distinguishes_the_reason_for_each_mapped_pair(self):
        build.build_atlas(ROOT, self.out)
        self.assertTrue((self.out / "coverage.json").exists(), "missing comparison with the whole library")
        report = read_json(self.out / "coverage.json")
        for section, filename, key in (("works", "library/works.csv", "work_id"),
                                       ("pairs", "derived/work_edges_all.csv", "edge_id"),
                                       ("reasons", "derived/work_pair_reasons.csv", "reason_id")):
            with (ROOT / "data" / filename).open(encoding="utf-8-sig", newline="") as stream:
                self.assertEqual(set(report[section]), {row[key] for row in csv.DictReader(stream)})
        self.assertEqual(report["works"]["iron-man-2008"], ["avengers", "founders"])
        self.assertEqual(report["works"]["spider-man-homecoming-2017"], ["spider_man", "mcu"])
        self.assertEqual(report["pairs"]["edge-thor-2011-the-avengers-2012"]["maps"], ["avengers", "mcu"])
        self.assertEqual(report["works"]["iron-man-3-2013"], ["founders"])
        self.assertEqual(report["works"]["guardians-of-the-galaxy-2014"], ["space"])
        self.assertEqual(report["works"]["blade-1998-1998"], [])
        pair = report["pairs"]["edge-spider-man-3-2007-spider-man-no-way-home-2021"]
        self.assertEqual(pair["maps"], ["spider_man"])
        self.assertEqual({report["reasons"][key]["kind"]: report["reasons"][key]["state"]
                          for key in pair["reasons"]}, {"multiverse_transition": "mapped", "shared_entity": "pending"})
        held = report["pairs"]["edge-daredevil-s3-2018-daredevil-born-again-s1-2025"]
        self.assertEqual(held["maps"], [])
        self.assertIn("comparison", [report["reasons"][key]["state"] for key in held["reasons"]])
        # Every explicit pair inside one of these regions needs a conscious decision,
        # including world lore that does not belong on the path to a team-up.
        for pair in report["pairs"].values():
            if set(report["works"][pair["source"]]) & set(report["works"][pair["target"]]):
                for key in pair["reasons"]:
                    if report["reasons"][key]["kind"] == "explicit_relation":
                        self.assertNotEqual(report["reasons"][key]["state"], "pending", key)

    def test_projection_must_match_the_actual_map_reference_not_just_the_pair(self):
        for folder in ("data/library", "data/map_pilot", "views/map_pilot"):
            shutil.copytree(ROOT / folder, self.root / folder)
        for filename in ("content_audit/reviews.csv", "derived/work_edges_all.csv", "derived/work_pair_reasons.csv"):
            dest = self.root / "data" / filename
            dest.parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / "data" / filename, dest)
        edit_csv(self.root / "data/derived/work_pair_reasons.csv", lambda rows: [
            dict(row, transition_id="event-nwh-webb-peter-arrival")
            if row["transition_id"] == "event-nwh-raimi-peter-arrival" else row for row in rows])
        with self.assertRaisesRegex(ValueError, "event-nwh-raimi-peter-arrival"):
            build.build_atlas(self.root, self.out)
        self.assertFalse(self.out.exists())
