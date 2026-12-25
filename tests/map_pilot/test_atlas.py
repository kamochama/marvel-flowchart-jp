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

    def test_cross_category_connections_keep_their_meaning(self):
        build.build_atlas(ROOT, self.out)
        edges = {edge["edge_id"]: edge for edge in read_json(self.out / "atlas.json")["edges"]}
        for edge_id in (
            "story:avengers-age-of-ultron-2015:wandavision-2021",
            "story:avengers-infinity-war-2018:wandavision-2021",
            "story:avengers-endgame-2019:wandavision-2021",
            "lore:captain-america-civil-war-2016:wandavision-2021",
            "assembly:doctor-strange-2016:avengers-infinity-war-2018",
            "story:doctor-strange-2016:thor-ragnarok-2017",
            "story:thor-the-dark-world-2013:guardians-of-the-galaxy-2014",
            "lore:spider-man-far-from-home-2019:secret-invasion-2023",
        ):
            self.assertIn(edge_id, edges)
        variant = edges["callback:inhumans-2017:doctor-strange-in-the-multiverse-of-madness-2022"]
        self.assertIn("別世界", variant["explanation_ja"])
        for film in ("the-avengers-2012", "thor-the-dark-world-2013", "captain-america-the-winter-soldier-2014",
                     "captain-america-civil-war-2016"):
            self.assertIn(f"lore:{film}:agents-of-s-h-i-e-l-d-20132020", edges)
        self.assertFalse(any(e["relation_id"].endswith("-promotion") for e in edges.values()))

    def test_credit_scenes_share_one_arrow_without_losing_the_return_trip(self):
        build.build_atlas(ROOT, self.out)
        atlas = read_json(self.out / "atlas.json")
        report = read_json(self.out / "coverage.json")
        for source, target, count in (
            ("venom-let-there-be-carnage-2021", "spider-man-no-way-home-2021", 2),
            ("spider-man-homecoming-2017", "morbius-2022", 1),
            ("thunderbolts-new-avengers-2025", "the-fantastic-four-first-steps-2025", 1),
        ):
            edge, = [e for e in atlas["edges"] if (e["source_work_id"], e["target_work_id"]) == (source, target)]
            self.assertEqual(edge["kind"], "bridge")
            ids = report["pairs"][f"edge-{source}-{target}"]["reasons"]
            transitions = [report["reasons"][i] for i in ids if report["reasons"][i]["kind"] == "multiverse_transition"]
            self.assertEqual([item["state"] for item in transitions], ["mapped"] * count)

    def test_linked_maps_preserve_review_state_and_deterministic_databases(self):
        build.build_atlas(ROOT, self.out)
        second = self.root / "second"
        build.build_atlas(ROOT, second)
        self.assertEqual((self.out / "coverage.json").read_bytes(), (second / "coverage.json").read_bytes())
        slugs = ("spider_man", "avengers", "xmen", "daredevil", "mcu", "founders", "space", "marvels",
                 "magic", "witches", "tva", "what_if", "quantum", "animated_spider", "animated_xmen", "wakanda", "shield",
                 "defenders", "street", "frank", "sony", "legacy_films", "shorts", "legacy_tv", "mutants", "future",
                 "other_mcu")
        for slug in slugs:
            html = (self.out / (slug + ".html")).read_text("utf-8")
            for page in slugs:
                self.assertIn(f'href="{page}.html"', html)
            self.assertIn('href="atlas.html"', html)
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

    def test_public_files_have_a_working_entry_and_exclude_internal_outputs(self):
        build.build_pilot(ROOT, self.out, atlas=True, public=True)
        self.assertEqual({f.suffix for f in self.out.iterdir()}, {".html", ".json", ".mjs", ".css"})
        self.assertFalse((self.out / "coverage.json").exists())
        html = (self.out / "atlas.html").read_text("utf-8")
        self.assertIn('src="app.mjs?v=', html)
        self.assertIn('href="style.css?v=', html)
        self.assertIn('route.mjs?v=', (self.out / "app.mjs").read_text("utf-8"))
        self.assertIn('href="../index.html"', html)
        self.assertIn('href="sony.html"', html)
        graph = read_json(self.out / "atlas.json")
        self.assertEqual((self.out / "index.html").read_bytes(), (self.out / "atlas.html").read_bytes())
        for page in self.out.glob("*.html"):
            markup = page.read_text("utf-8")
            self.assertIn('class="map-tabs"', markup)
            self.assertEqual(markup.count('aria-current="page"'), 1)
            self.assertNotIn('<details class="map-menu"', markup)
        self.assertIn('href="atlas.html" aria-current="page">全作品', html)
        self.assertEqual(len(graph["search"]), 131)
        self.assertTrue(all(row["kind"] in {"work_caution", "map_caution"} for row in graph["inventory"]))

    def test_atlas_projects_only_relations_already_available_in_detail_maps(self):
        build.build_atlas(ROOT, self.out)
        self.assertTrue((self.out / "atlas.html").exists())
        graph = read_json(self.out / "atlas.json")
        lanes = {lane["lane_id"]: lane["work_ids"] for lane in graph["lanes"]}
        self.assertEqual(list(lanes).index("team"), len(lanes) // 2)
        self.assertEqual(lanes["team"][0], "iron-man-2008")
        self.assertTrue({"the-avengers-2012", "avengers-endgame-2019", "avengers-doomsday-2026-12-18"} <= set(lanes["team"]))
        detail_graphs = [read_json(file) for file in self.out.glob("*.json")
                         if file.name not in {"atlas.json", "coverage.json"}]
        expected = {w["work_id"] for region in detail_graphs for w in region["works"]}
        self.assertEqual(len(expected), 131)
        self.assertCountEqual([w["work_id"] for w in graph["works"]], expected)
        self.assertCountEqual([w for ids in lanes.values() for w in ids], expected)
        self.assertCountEqual([e["edge_id"] for e in graph["edges"]],
                              {e["edge_id"] for region in detail_graphs for e in region["edges"]})
        for edge in graph["edges"]:
            self.assertLess(graph["stages"][edge["source_work_id"]], graph["stages"][edge["target_work_id"]])
        for edge in graph["edges"]:
            self.assertTrue(any(edge in region["edges"] for region in detail_graphs), edge)
            self.assertTrue(any(graph["related_maps"].get(edge["target_work_id"], [])))
        self.assertIn({"label": "MCUの中心線", "page": "mcu.html"},
                      graph["related_maps"]["avengers-endgame-2019"])
        self.assertIn({"label": "X-MEN", "page": "xmen.html"}, graph["related_maps"]["logan-2017"])
        self.assertIn("系列ごとの地図", (self.out / "atlas.html").read_text("utf-8"))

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

    def test_future_preview_is_not_a_fact_and_blade_is_a_role_callback(self):
        build.build_atlas(ROOT, self.out)
        source = "spider-man-brand-new-day-2026-07-31"
        target = "avengers-secret-wars-2027-12-17"
        for slug in ("atlas", "future"):
            graph = read_json(self.out / f"{slug}.json")
            self.assertEqual([(e["source_work_id"], e["target_work_id"]) for e in graph["previews"]],
                             [(source, target)])
            self.assertFalse(any(e["source_work_id"] == source and e["target_work_id"] == target
                                 for e in graph["edges"]))
            secret = next(w for w in graph["search"] if w["id"] == target)
            self.assertEqual(secret["preview_before"], [source])
            self.assertEqual(secret["before"], ["avengers-doomsday-2026-12-18"])
            self.assertIn("2027年公開予定", secret["title"])
        animated = read_json(self.out / "animated_spider.json")
        beyond = next(w for w in animated["works"] if w["work_id"] == "spider-man-beyond-the-spider-verse-tba")
        self.assertEqual(beyond["release_label"], "公開予定")
        for slug in ("atlas", "legacy_films", "tva"):
            graph = read_json(self.out / f"{slug}.json")
            callbacks = [r for r in graph["relations"] if r["kind"] == "callback"]
            if slug != "tva":
                expected = {"blade-trinity-2004", "elektra-2005", "fantastic-four-rise-of-the-silver-surfer-2007"}
                if slug == "atlas":
                    expected.add("inhumans-2017")
                self.assertEqual({r["source_work_id"] for r in callbacks}, expected)
            callback, = [r for r in callbacks if r["source_work_id"] == "blade-trinity-2004"]
            self.assertEqual(callback["source_work_id"], "blade-trinity-2004")
            self.assertEqual(callback["target_work_id"], "deadpool-wolverine-2024")
            self.assertNotIn("entity_id", callback)
            self.assertEqual(callback["fact_refs"][0]["verification_status"], "legacy_seed")
            self.assertTrue(callback["fact_refs"][0]["sources"])

    def test_animation_uses_work_ids_and_does_not_treat_conflicting_dates_as_certain(self):
        build.build_atlas(ROOT, self.out)
        graph = read_json(self.out / "animated_spider.json")
        work = next(w for w in graph["works"] if w["work_id"] == "your-friendly-neighborhood-spider-man-s2-2026")
        self.assertIsNone(work["year"])
        self.assertEqual(work["release_label"], "日程確認中")
        with closing(sqlite3.connect(self.out / "animated_spider.sqlite")) as db:
            self.assertEqual(db.execute("SELECT year, release_label FROM works WHERE work_id = ?",
                                        (work["work_id"],)).fetchone(), (None, "日程確認中"))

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

    def test_review_can_cite_related_facts_but_still_needs_evidence_for_the_exact_relation(self):
        facts = CanonicalFacts(ROOT)
        key = ("work_relations.csv", "work-relation-the-fantastic-four-first-steps-2025-avengers-doomsday-2026-12-18-lead-in")
        evidence = facts.reference(*key, "lead_in")
        self.assertEqual(evidence["verification_status"], "source_verified")
        self.assertTrue(any("evidence-first-steps-earth-828-membership-marvel-2025" in row["evidence_ids"]
                            for row in evidence["reviews"]))
        facts.evidence_by_fact[key].clear()
        with self.assertRaisesRegex(ValueError, "missing qualifying source and review"):
            facts.reference(*key, "lead_in")

    def test_frank_alias_requires_reviewed_identity_not_variant(self):
        from scripts.map_pilot.model import load_pilot
        for folder in ("data/library", "data/map_pilot"):
            shutil.copytree(ROOT / folder, self.root / folder)
        reviews = Path("data/content_audit/reviews.csv")
        (self.root / reviews).parent.mkdir()
        shutil.copyfile(ROOT / reviews, self.root / reviews)
        config = self.root / "data/map_pilot/future.json"
        relation, = [r for r in load_pilot(self.root, config)["relations"]
                     if r.get("source_work_id", "").startswith("the-punisher-one-last-kill")]
        identity, = [ref for ref in relation["fact_refs"] if ref["fact_table"] == "entity_relations.csv"]
        self.assertTrue(identity["reviews"] and identity["sources"])
        path = Path("data/library/entity_relations.csv")
        for fields in (dict(relation_kind="variant_of"), dict(verification_status="legacy_seed"),
                       dict(target_entity_id="entity-mcu"), dict(certainty="unknown")):
            with self.subTest(fields=fields):
                shutil.copyfile(ROOT / path, self.root / path)
                edit_csv(self.root / path, lambda rows: [
                    dict(row, **fields) if row["entity_relation_id"] == identity["fact_id"] else row for row in rows])
                with self.assertRaisesRegex(ValueError, "invalid character identity"):
                    load_pilot(self.root, config)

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
        self.assertEqual(report["works"]["spider-man-homecoming-2017"], ["spider_man", "mcu", "sony"])
        self.assertEqual(report["pairs"]["edge-thor-2011-the-avengers-2012"]["maps"], ["avengers", "mcu"])
        self.assertEqual(report["works"]["iron-man-3-2013"], ["founders", "shorts"])
        self.assertEqual(report["works"]["guardians-of-the-galaxy-2014"], ["space"])
        self.assertEqual(report["works"]["blade-1998-1998"], ["tva", "legacy_films"])
        self.assertEqual([work for work, maps in report["works"].items() if not maps], [])
        indexed = read_json(self.out / "atlas.json")["search"]
        overview_ids = {w["work_id"] for w in read_json(self.out / "atlas.json")["works"]}
        self.assertEqual({row["id"] for row in indexed}, set(report["works"]))
        maps = {}
        for row in indexed:
            expected = {f"{name}.html"
                        for name in report["works"][row["id"]]}
            if row["id"] in overview_ids:
                expected.add("atlas.html")
                self.assertEqual(row["maps"][0], {"page": "atlas.html", "label": "全体地図"})
            self.assertEqual({link["page"] for link in row["maps"]}, expected)
            for link in row["maps"]:
                page = link["page"]
                if page not in maps:
                    self.assertTrue((self.out / page).is_file(), page)
                    stem = page[:-5]
                    maps[page] = {w["work_id"] for w in read_json(self.out / (stem + ".json"))["works"]}
                self.assertIn(row["id"], maps[page], (row["id"], page))
        graph = read_json(self.out / "sony.json")
        for name in ("madame-web-2024", "kraven-the-hunter-2024"):
            self.assertFalse(any(name in (edge["source_work_id"], edge["target_work_id"])
                                 for edge in graph["edges"]), name)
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
