"""Regression tests spanning canonical facts, the graph projection and the map."""
import copy
import tempfile
import unittest
from pathlib import Path

from scripts.library_v5.db_compile import compile_database
from scripts.library_v5.db_export import export_work_graph
from scripts.map_pilot.build import MAPS
from scripts.map_pilot.coverage import check_pending, compare_maps
from scripts.map_pilot.model import load_pilot, read_table
from tests.map_pilot.test_build import ROOT


class ConnectionGuardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.maps = {slug: load_pilot(ROOT, ROOT / f"data/map_pilot/{slug}.json") for slug in MAPS}

    def test_checked_in_projection_matches_fresh_database(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            db = compile_database(ROOT, out / "fresh.sqlite")
            export_work_graph(db.db_path, out)
            for name, key in (("work_edges_all.csv", "edge_id"), ("work_pair_reasons.csv", "reason_id")):
                self.assertEqual(read_table(ROOT / "data/derived" / name, key), read_table(out / name, key), name)

    def test_backlog_cannot_hide_a_replacement_or_a_change_in_evidence(self):
        record = {"verification_statuses": "legacy_seed", "review_question_ja": "後続作品を確認"}
        reasons = {"new": {"reason_kind": "explicit_relation", "verification_statuses": "source_verified"}}
        details = {"new": {"state": "pending"}}
        with self.assertRaisesRegex(ValueError, "untracked connection: new"):
            check_pending(reasons, details, {"old": record})
        with self.assertRaisesRegex(ValueError, "review pending connection: new"):
            check_pending(reasons, details, {"new": record})
        with self.assertRaisesRegex(ValueError, "review pending connection: new"):
            check_pending(reasons, details, {"new": {"verification_statuses": "source_verified",
                                                     "review_question_ja": " "}})
        with self.assertRaisesRegex(ValueError, "stale pending connection: new"):
            check_pending(reasons, {"new": {"state": "mapped"}}, {"new": record})

    def test_blade_cannot_disappear_even_if_no_category_contains_both_works(self):
        maps = {slug: model for slug, model in self.maps.items() if slug not in {"legacy_films", "tva"}}
        # Reproduce the old separation without losing any works or other edges.
        for slug in ("legacy_films", "tva"):
            model = self.maps[slug]
            blade_ids = {w["work_id"] for w in model["works"] if w["work_id"].startswith("blade-")}
            for side in (True, False):
                ids = {w["work_id"] for w in model["works"] if (w["work_id"] in blade_ids) == side}
                maps[f"{slug}-{side}"] = dict(model,
                    works=[w for w in model["works"] if w["work_id"] in ids],
                    edges=[e for e in model["edges"] if {e["source_work_id"], e["target_work_id"]} <= ids])
        with self.assertRaisesRegex(ValueError, "blade-trinity-2004.*deadpool-wolverine-2024"):
            compare_maps(ROOT, maps)

    def test_removing_a_transition_fails_even_when_another_reason_exists(self):
        spider = self.maps["spider_man"]
        kept = [edge for edge in spider["edges"] if not (
            edge["source_work_id"] == "spider-man-3-2007" and edge["target_work_id"] == "spider-man-no-way-home-2021")]
        with self.assertRaisesRegex(ValueError, "spider-man-3-2007.*spider-man-no-way-home"):
            compare_maps(ROOT, dict(self.maps, spider_man=dict(spider, edges=kept)))

    def test_all_active_relations_reach_the_projection(self):
        facts = read_table(ROOT / "data/library/work_relations.csv", "work_relation_id")
        rows = read_table(ROOT / "data/derived/work_pair_reasons.csv", "reason_id")
        active = {key: (r["source_work_id"], r["target_work_id"]) for key, r in facts.items()
                  if r["verification_status"] in {"legacy_seed", "source_verified"}}
        explicit = [r for r in rows.values() if r["reason_kind"] == "explicit_relation"]
        self.assertCountEqual([(r["relation_id"], (r["source_work_id"], r["target_work_id"])) for r in explicit],
                              list(active.items()))

    def test_blonsky_appearances_keep_the_middle_film_and_review_trail(self):
        first = "the-incredible-hulk-2008"
        middle = "shang-chi-and-the-legend-of-the-ten-rings-2021"
        last = "she-hulk-attorney-at-law-2022"
        report = compare_maps(ROOT, self.maps)
        for source, target, outcome in ((first, middle, "mapped"), (middle, last, "mapped"),
                                        (first, last, "indirect")):
            key = f"reason-{source}-{target}-shared-entity-entity-emil-blonsky"
            self.assertEqual(report["reasons"][key]["route_check"], outcome)
        refs = [ref for relation in self.maps["other_mcu"]["relations"] for ref in relation["fact_refs"]
                if ref["role"] == "entity-emil-blonsky"]
        self.assertEqual({r["fact_id"] for r in refs},
                         {f"appearance-{work}-entity-emil-blonsky" for work in (first, middle, last)})
        for ref in refs:
            self.assertEqual(ref["verification_status"], "source_verified")
            self.assertTrue(ref["sources"] and ref["reviews"])

    def test_appearance_coverage_counts_works_even_without_a_shared_pair(self):
        report = compare_maps(ROOT, self.maps)
        gaps = report["works_without_appearances"]
        self.assertIn("moon-knight-2022", gaps)
        self.assertNotIn("shang-chi-and-the-legend-of-the-ten-rings-2021", gaps)
        self.assertEqual(report["summary"]["works_with_appearances"] + len(gaps), len(report["works"]))

    def test_return_cannot_disappear_behind_arrival_on_the_same_arrow(self):
        sony = copy.deepcopy(self.maps["sony"])
        event = "event-nwh-eddie-brock-ssu-return"
        relation, = [r for r in sony["relations"] if event in r.get("credit_events", {})]
        del relation["credit_events"][event]
        relation["fact_refs"] = [ref for ref in relation["fact_refs"] if ref["role"] != event]
        with self.assertRaisesRegex(ValueError, "untracked connection: .*" + event):
            compare_maps(ROOT, dict(self.maps, sony=sony))

    def test_shared_characters_are_audited_without_turning_every_pair_into_a_line(self):
        report = compare_maps(ROOT, self.maps)
        for source, target in (("black-widow-2021", "hawkeye-2021"),
                               ("hawkeye-2021", "thunderbolts-new-avengers-2025"),
                               ("wandavision-2021", "the-marvels-2023")):
            pair = report["pairs"][f"edge-{source}-{target}"]
            self.assertTrue(pair["maps"])
            self.assertEqual([report["reasons"][rid]["state"] for rid in pair["reasons"]], ["mapped"])
        shared = [r for r in report["reasons"].values() if r["kind"] == "shared_entity"]
        self.assertTrue(all(r["state"] != "pending" or r.get("route_check") for r in shared))
        shortcut = report["pairs"]["edge-black-widow-2021-thunderbolts-new-avengers-2025"]
        self.assertFalse(shortcut["maps"])
        self.assertEqual(report["reasons"][shortcut["reasons"][0]]["route_check"], "indirect")

    def test_newly_disconnected_character_requires_review(self):
        marvels = copy.deepcopy(self.maps["marvels"])
        marvels["edges"] = [e for e in marvels["edges"] if e["source_work_id"] != "wandavision-2021"]
        with self.assertRaisesRegex(ValueError, "review disconnected character: .*wandavision-2021-the-marvels"):
            compare_maps(ROOT, dict(self.maps, marvels=marvels))

    def test_ensemble_cast_has_reviewed_appearances_and_no_endgame_shortcut(self):
        report = compare_maps(ROOT, self.maps)
        for film in ("ant-man-2015", "ant-man-and-the-wasp-2018", "ant-man-and-the-wasp-quantumania-2023",
                     "guardians-of-the-galaxy-2014", "guardians-of-the-galaxy-vol-2-2017",
                     "the-guardians-of-the-galaxy-holiday-special-2022", "guardians-of-the-galaxy-vol-3-2023"):
            self.assertGreaterEqual(report["appearance_coverage"][film]["source_verified"], 3, film)
        coverage = report["appearance_coverage"]
        self.assertEqual(set(coverage), set(report["works"]))
        self.assertEqual(sorted(k for k, v in coverage.items() if not v), report["works_without_appearances"])
        shortcut = report["pairs"]["edge-avengers-endgame-2019-guardians-of-the-galaxy-vol-3-2023"]
        self.assertFalse(shortcut["maps"])
        self.assertEqual(report["reasons"]["reason-avengers-endgame-2019-guardians-of-the-galaxy-vol-3-2023"
                                          "-shared-entity-entity-peter-quill"]["route_check"], "indirect")
