"""Build local-only pilot artifacts without changing the current site."""

import argparse
import json
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

from .model import load_pilot


def write_database(model: dict, destination: Path) -> None:
    # This function only creates new databases, including when used directly.
    with destination.open("xb"):
        pass
    with closing(sqlite3.connect(destination)) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        db.executescript(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))
        db.executemany("INSERT INTO works VALUES (:work_id,:title_ja,:year)", model["works"])
        db.executemany("INSERT INTO lanes VALUES (:lane_id,:label_ja,:entry_work_id)", model["lanes"])
        db.executemany("INSERT INTO lane_works VALUES (?,?,?)", [
            (lane["lane_id"], position, work_id)
            for lane in model["lanes"] for position, work_id in enumerate(lane["work_ids"])
        ])
        for relation in model["relations"]:
            db.execute(
                "INSERT INTO relations VALUES (?,?,?,?,?,?,?)",
                (relation["relation_id"], relation["kind"], relation.get("source_work_id"),
                 relation["target_work_id"], relation.get("source_continuity_id"),
                 relation.get("destination_continuity_id"), relation.get("entity_id")),
            )
            db.executemany("INSERT INTO relation_facts VALUES (?,?,?,?,?,?,?)", [
                (relation["relation_id"], fact["fact_table"], fact["fact_id"], fact["role"],
                 fact["verification_status"], json.dumps(fact["sources"], ensure_ascii=False),
                 json.dumps(fact["reviews"], ensure_ascii=False))
                for fact in relation["fact_refs"]
            ])
        db.executemany(
            "INSERT INTO edges VALUES (:edge_id,:source_work_id,:target_work_id,:kind,:relation_id,"
            ":explanation_ja,:anchor_note_ja)", model["edges"],
        )
        db.executemany("INSERT INTO watch_guidance VALUES (:target_work_id,:lane_id,:role,:note_ja)",
                       model["watch_guidance"])
        db.executemany("INSERT INTO inventory VALUES (:kind,:id,:disposition,:note_ja,:status)",
                       [dict(row, status=row.get("status")) for row in model["inventory"]])


def build_pilot(repo_root: Path, out_dir: Path) -> None:
    if out_dir.exists() or out_dir.is_symlink():
        raise ValueError(f"output directory already exists: {out_dir}")
    model = load_pilot(repo_root, repo_root / "data/map_pilot/spider_man.json")
    out_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".map-pilot-", dir=out_dir.parent) as temporary:
        staged = Path(temporary) / "output"
        staged.mkdir()
        write_database(model, staged / "map.sqlite")
        (staged / "graph.json").write_bytes(
            (json.dumps(model, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")
        )
        assets = repo_root / "views/map_pilot"
        for name in ("index.html", "style.css", "route.mjs", "app.mjs"):
            shutil.copyfile(assets / name, staged / name)
        staged.rename(out_dir)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=Path("."))
    parser.add_argument("--out", type=Path, required=True, help="A new output directory")
    args = parser.parse_args()
    try:
        build_pilot(args.repo_root, args.out)
    except (OSError, ValueError, sqlite3.Error) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
