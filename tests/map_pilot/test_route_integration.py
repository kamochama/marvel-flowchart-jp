import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.map_pilot.build import build_pilot
from tests.map_pilot.test_build import ROOT


class RouteIntegrationTests(unittest.TestCase):
    def run_node_suite(self, name: str) -> None:
        node = os.environ.get("MARVEL_MAP_PILOT_NODE") or shutil.which("node")
        self.assertIsNotNone(node, "Set MARVEL_MAP_PILOT_NODE to the bundled Node executable")
        with tempfile.TemporaryDirectory() as temporary:
            out = Path(temporary) / "preview"
            build_pilot(ROOT, out)
            env = dict(os.environ, MARVEL_MAP_PILOT_GRAPH=str(out / "graph.json"))
            result = subprocess.run(
                [node, "--test", str(ROOT / "tests/map_pilot" / name)], cwd=ROOT, env=env,
                capture_output=True, text=True, encoding="utf-8", timeout=30,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_generated_graph_matches_independent_routes(self):
        self.run_node_suite("route.test.mjs")

    def test_browser_entry_state_uses_same_map_at_both_widths(self):
        self.run_node_suite("preview.test.mjs")
