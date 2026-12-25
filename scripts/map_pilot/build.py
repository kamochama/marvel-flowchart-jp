"""Build local-only pilot artifacts without changing the current site."""

import argparse
import hashlib
import json
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path
from string import Template

from .coverage import compare_maps
from .model import load_pilot, read_table
from .overview import project_overview


def write_database(model: dict, destination: Path) -> None:
    # This function only creates new databases, including when used directly.
    with destination.open("xb"):
        pass
    with closing(sqlite3.connect(destination)) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        db.executescript(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))
        db.executemany("INSERT INTO works VALUES (:work_id,:title_ja,:year,:release_label)",
                       [{"release_label": None, **work} for work in model["works"]])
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


MAPS = {
    "spider_man": ("スパイダーマン", "3人のスパイダーマンはどこで出会う？"),
    "avengers": ("アベンジャーズ", "チーム結成までを、好きなヒーローからたどれます。"),
    "founders": ("トニーとスティーブ", "それぞれの単独作からチームへ。2人の道をシビル・ウォーまでたどれます。"),
    "mcu": ("MCUの中心線", "チームの戦いを中心に、ソーとピーターの道が交わります。"),
    "space": ("ガーディアンズ", "『リミックス』からチームの続き、アベンジャーズとの合流、グルートの短編へ。"),
    "marvels": ("マーベルズ", "キャロルとカマラ、それぞれの物語が交わります。"),
    "magic": ("ストレンジと魔術", "ストレンジ、ピーター、ワンダの物語が交わる場所へ。"),
    "witches": ("ワンダとアガサ", "ワンダからアガサ、ヴィジョンへと続く三部作です。"),
    "tva": ("ロキとデッドプール", "TVAの背景を追う道と、ウェイドやローガンを知る道があります。"),
    "what_if": ("ホワット・イフ…？", "ゾンビの物語は第1シーズンから分かれます。"),
    "quantum": ("アントマン", "スコットの単独作と、チームでの戦いをたどれます。"),
    "xmen": ("X-MEN", "ローガンを追う道と、若い世代へつながる道。線は物語の見方を示しています。"),
    "daredevil": ("デアデビル", "旧シリーズをたどるか、ボーン・アゲインから始めるかを選べます。"),
    "animated_spider": ("アニメのスパイダーマン", "マイルスの映画シリーズと、ピーターのアニメシリーズをそれぞれたどれます。"),
    "animated_xmen": ("アニメのX-MEN", "90年代のアニメシリーズから『X-MEN '97』へ続きます。"),
    "wakanda": ("ワカンダ", "ティ・チャラの物語からワカンダの歴史、リリの活躍へ。"),
    "shield": ("盾を引き継ぐ", "サムの道と、バッキーやゴーストが集まる道をたどれます。"),
    "defenders": ("ディフェンダーズ", "4人がそれぞれのシリーズから合流します。"),
    "street": ("街のヒーロー", "ナターシャ、クリント、マヤ、マットをたどれます。"),
    "frank": ("パニッシャー", "フランクが登場するデアデビルから単独シリーズへ。"),
    "sony": ("ソニーの実写作品", "ヴェノムの三部作や、ピーターとトゥームスの接点。"),
    "legacy_films": ("旧実写映画", "ブレイド、エレクトラ、旧ファンタスティック・フォーの系列。"),
    "shorts": ("短編とスピンオフ", "短編で描かれる舞台裏と、ペギーやトレヴァーの物語。"),
    "legacy_tv": ("旧テレビシリーズ", "シールドやアティランの物語、クローク＆ダガーとランナウェイズの合流。"),
    "mutants": ("ウルヴァリンとミュータント", "ローガンを追う道と、若いミュータントの物語。"),
    "future": ("次のアベンジャーズ", "サンダーボルツ*とファンタスティック4の接点から。"),
    "other_mcu": ("MCUの別の入口", "エターナルズやムーンナイトなど、ここから始められる作品。"),
}
OVERVIEW = "atlas"


def page_name(slug: str) -> str:
    return f"{slug}.html"


def write_map(repo_root: Path, staged: Path, slug: str, model: dict, atlas: bool, public: bool) -> None:
    stem = slug if atlas else "graph"
    if slug != OVERVIEW and not public:
        write_database(model, staged / (f"{slug}.sqlite" if atlas else "map.sqlite"))
    if public:
        model = dict(model, inventory=[row for row in model["inventory"]
                                      if row["kind"] in {"work_caution", "map_caution"}])
    encoding = {"separators": (",", ":")} if public else {"indent": 2}
    (staged / f"{stem}.json").write_bytes(
        (json.dumps(model, ensure_ascii=False, sort_keys=True, **encoding) + "\n").encode("utf-8")
    )
    navigation = ""
    if atlas:
        links = []
        for key, (label, _) in {OVERVIEW: ("全作品", ""), **MAPS}.items():
            current = ' aria-current="page"' if key == slug else ""
            home = ' class="overview-link"' if key == OVERVIEW else ''
            links.append(f'<a{home} href="{page_name(key)}"{current}>{label}</a>')
        navigation = ('<div class="tab-strip"><button type="button" aria-label="前のカテゴリを表示">‹</button>'
                      '<nav class="map-tabs" aria-label="系列ごとの地図">' + "".join(links) + "</nav>"
                      '<button type="button" aria-label="次のカテゴリを表示">›</button></div>')
    if slug == OVERVIEW:
        title = "マーベル作品の相関図"
        hint = f"全{len(model['works'])}作品。作品を選ぶと、そこまでの道が光ります。線のない作品はつながりを確認中です。"
    else:
        name, hint = MAPS[slug]
        title = f"{name}の相関図"
        hint += " 作品を選ぶと、そこまでの道筋が光ります。"
    if public:
        navigation += '<a class="overview-link" href="../index.html">従来の相関図・予習プラン</a>'
    template = Template((repo_root / "views/map_pilot/index.html").read_text(encoding="utf-8"))
    html = template.substitute(title=title, navigation=navigation, graph=f"{stem}.json", hint=hint)
    (staged / (page_name(slug) if atlas else "index.html")).write_bytes(html.encode("utf-8"))


def version_public_assets(staged: Path) -> None:
    """Keep a cached module from interpreting a newer graph with an older schema."""
    digest = hashlib.sha256()
    for path in sorted(staged.iterdir()):
        digest.update(path.name.encode())
        digest.update(path.read_bytes())
    suffix = "?v=" + digest.hexdigest()[:12]
    for path in staged.glob("*.html"):
        text = path.read_text("utf-8")
        for name in ("app.mjs", "style.css"):
            text = text.replace(f'"{name}"', f'"{name}{suffix}"')
        path.write_bytes(text.encode())
    app = staged / "app.mjs"
    text = app.read_text("utf-8")
    for name in ("route.mjs", "watch.mjs"):
        text = text.replace(f"'./{name}'", f"'./{name}{suffix}'")
    app.write_bytes(text.encode())


def build_pilot(repo_root: Path, out_dir: Path, *, atlas: bool = False, public: bool = False) -> None:
    if public and not atlas:
        raise ValueError("public output requires atlas")
    if out_dir.exists() or out_dir.is_symlink():
        raise ValueError(f"output directory already exists: {out_dir}")
    out_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".map-pilot-", dir=out_dir.parent) as temporary:
        staged = Path(temporary) / "output"
        staged.mkdir()
        if atlas:
            maps = {slug: load_pilot(repo_root, repo_root / f"data/map_pilot/{slug}.json") for slug in MAPS}
            report = compare_maps(repo_root, maps)
            works = read_table(repo_root / "data/library/works.csv", "work_id")
            overview = project_overview(repo_root / "data/map_pilot/overview.json", maps)
            overview_ids = {work["work_id"]: work for work in overview["works"]}
            # Category views need the same complete ancestry as the atlas.
            before = {key: [] for key in overview_ids}
            for edge in overview["edges"]:
                before[edge["target_work_id"]].append(edge["source_work_id"])
            preview_before = {}
            for edge in overview["previews"]:
                preview_before.setdefault(edge["target_work_id"], []).append(edge["source_work_id"])
            destinations = {
                key: ([{"page": page_name(OVERVIEW), "label": "全体地図"}] if key in overview_ids else [])
                + [{"page": page_name(name), "label": MAPS[name][0]} for name in names]
                for key, names in report["works"].items() if names
            }
            search = [
                {"id": key, "title": overview_ids[key]["title_ja"] + (
                    f"｜米国{overview_ids[key]['year']}年公開予定"
                    if overview_ids[key].get("release_label") == "公開予定" else ""),
                 **({"preview_before": preview_before[key]} if key in preview_before else {}),
                 "english": works[key]["title_en"],
                 "aliases": works[key]["aliases_ja"],
                 "maps": links, "before": before[key], "stage": overview["stages"][key],
                 "year": overview_ids[key]["year"]}
                for key, links in destinations.items()
            ]
            for slug, model in {**maps, OVERVIEW: overview}.items():
                model["search"] = search
                model["related_maps"] = {
                    work["work_id"]: [
                        link for link in destinations[work["work_id"]] if link["page"] != page_name(slug)
                    ] for work in model["works"]
                }
                write_map(repo_root, staged, slug, model, True, public)
            shutil.copyfile(staged / "atlas.html", staged / "index.html")
            if not public:
                (staged / "coverage.json").write_bytes(
                    (json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")
                )
        else:
            model = load_pilot(repo_root, repo_root / "data/map_pilot/spider_man.json")
            write_map(repo_root, staged, "spider_man", model, False, False)
        assets = repo_root / "views/map_pilot"
        for name in ("style.css", "route.mjs", "watch.mjs", "app.mjs"):
            shutil.copyfile(assets / name, staged / name)
        if public:
            version_public_assets(staged)
        staged.rename(out_dir)


def build_atlas(repo_root: Path, out_dir: Path) -> None:
    build_pilot(repo_root, out_dir, atlas=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=Path("."))
    parser.add_argument("--atlas", action="store_true", help="Build all linked regional maps")
    parser.add_argument("--public", action="store_true", help="Write only the static Pages files")
    parser.add_argument("--out", type=Path, required=True, help="A new output directory")
    args = parser.parse_args()
    try:
        build_pilot(args.repo_root, args.out, atlas=args.atlas, public=args.public)
    except (OSError, ValueError, sqlite3.Error) as exc:
        parser.exit(1, f"{exc}\n")


if __name__ == "__main__":
    main()
