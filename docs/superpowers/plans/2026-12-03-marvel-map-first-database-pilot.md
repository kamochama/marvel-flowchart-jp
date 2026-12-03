# 相関図を入口にする Marvel DB 試作の実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** スパイダーマン8作品・7接続を正本から新モデルに取り込み、PCとスマホで同じ地図データから入口と合流までを探索できる開発用試作を作る。

**Architecture:** 現行の事実と根拠を読み取るアダプターに、地図専用の編集設定を重ねる。検証可能な試作用SQLiteと、ブラウザ用の静的JSONを同じ検証済みモデルから生成し、端末共通の探索ロジックで選択を処理する。

**Tech Stack:** 既存の bundled Python、標準ライブラリの `csv`・`sqlite3`・`unittest`、Nodeの `node:test`、静的HTML/CSS/ES modules。

**Spec:** [2026-12-03-marvel-map-first-database-design.md](../specs/2026-12-03-marvel-map-first-database-design.md)

## 全タスク共通の条件

- 現行 `main` の基準は計画時点で `1cf2a65`。実行前にリモートを再確認し、試作は独立した `codex/` ブランチで進める。既存作業フォルダの未追跡ファイルは保持する。
- 更新対象は専用ディレクトリとテスト・文書。正本CSV、既存レビュー、`index.html`、通常ビルド、CI、公開サイトはこの試作の変更範囲外。全作品移行、視聴済み保存、共有リンク移行は後続。
- 作品IDは既存ID。続編は現行行を参照し、合流の端点は地図上の代表作品と明記する。合流の履歴にある置換済みの行は現在の根拠に使わない。
- PCは左から右、スマホは上から下。作品・線IDと点灯結果を端末で共有する。試作の検証にローカル実Chrome監査は要求しない。

## レビューで重点的に見るケース

1. 同じID文字列がイベントと世界間移動の両方にある。根拠はテーブル名とIDの組で区別する（Task 1）。
2. 合流先や参加人物に別系列の有効なIDを割り当てる。存在確認に加えて所属と紐付けを確認する（Task 1）。
3. 真の続編を1本削る、または人物共有を続編に偽装する。手書きの期待値との照合で落とす（Task 2）。
4. 逆向きの続編が加わって循環する。描画前にエラーにし、ブラウザが探索し続けるのを防ぐ（Task 2）。
5. 端末表示を切り替えた後に同じ作品を押す。選択解除が両方で同じ結果を返し、全作品を表示できる（Task 3）。

## ファイル構成と契約

| 場所 | 責務 |
| --- | --- |
| `data/map_pilot/spider_man.json` | 3系列の所属順と入口、5続編の事実ID、2合流の事実参照、代表作品の理由、線の説明7件、視聴ガイド3件。作品名・年・根拠の確認状況は正本から読む。 |
| `scripts/map_pilot/model.py`、`schema.sql` | 正本の読取・参照検証、試作SQLiteの定義。 |
| `scripts/map_pilot/build.py` | 専用CLI、SQLite・JSONとプレビュー用アセットの出力。 |
| `views/map_pilot/{index.html,style.css,route.mjs,app.mjs}` | 静的プレビュー。探索、画面表示、CSS配置を分担。 |
| `tests/map_pilot/` | Pythonの正本・出力検証、Nodeの独立期待値と画面状態の検証。 |

`graph.json` は `schema_version: 1` と `works, lanes, relations, edges, watch_guidance, inventory` の配列を持つ。作品は `{work_id,title_ja,year}`。系列は `{lane_id,label_ja,entry_work_id,work_ids}` で、IDは `raimi`・`mcu`・`webb`。線は `{edge_id,source_work_id,target_work_id,kind,relation_id,explanation_ja,anchor_note_ja}`。種類は `sequel`・`crossover`・`character_context`。線IDは `kind:source_work_id:target_work_id` とし、試作地図の7本には `character_context` を入れない。

関係は `{relation_id,kind,fact_refs}` に種別固有の項目を足す。続編は `source_work_id,target_work_id`。合流は `source_continuity_id,destination_continuity_id,entity_id,target_work_id`。各根拠は `{fact_table,fact_id,role,verification_status,sources,reviews}` とし、`sources[]` に `evidence_id,source_id,url,evidence_role`、`reviews[]` に `review_id,new_verification_status,evidence_ids` を保持する。確認状況を集約して線に付けない。ガイドは `{target_work_id,lane_id,role,note_ja}`、役割は `continue_series` と `optional_context`。棚卸しは `{kind,id,disposition,note_ja}`、判定は `from_existing_fact,editorial,unmapped`。比較する置換済み行の `superseded` と保留・矛盾の意味は元データの確認状況や備考に保つ。

| 系列 | 作品IDの順序（先頭が入口） |
| --- | --- |
| `raimi` | `spider-man-2002` → `spider-man-2-2004` → `spider-man-3-2007` |
| `mcu` | `spider-man-homecoming-2017` → `spider-man-far-from-home-2019` → `spider-man-no-way-home-2021` |
| `webb` | `the-amazing-spider-man-2012` → `the-amazing-spider-man-2-2014` |

続編5本は上の隣接ペアで、現在の確認済み `work-relation-<source>-<target>-sequel` を関係IDとする。合流2本は `raimi` と `webb` の末尾から `mcu` の末尾への点線。試作設定には確認対象の旅人IDも記録し、既存IDの別人物へ入れ替わった場合や、合流の根拠が置換済みになった場合は出力を止める。比較する置換済み行はこの2端点組の `work-relation-<source>-<target>-crossover`。人物共有の比較対象は初代1・3の `entity-x-f162d4b4b2` への出演行。

PowerShellで使う実行ファイルは次のとおり。存在を確認し、パスが変わっていたら現在の bundled runtime を解決する。

```powershell
$MarvelPython = 'C:\Users\ataka\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
$MarvelNode = 'C:\Users\ataka\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
if (!(Test-Path -LiteralPath $MarvelPython) -or !(Test-Path -LiteralPath $MarvelNode)) { throw 'Bundled runtime unavailable' }
```

### Task 1: 既存事実を追える試作DBとデータ生成

**Files:** Create `data/map_pilot/spider_man.json`, `scripts/map_pilot/{__init__.py,model.py,schema.sql,build.py}`, `tests/map_pilot/{__init__.py,test_build.py}`。

**Consumes:** `data/library/` のCSVと `data/content_audit/reviews.csv`。既存フィールド `works.title_ja` と `release_sort_date` の年を使用し、日付等は `work_id` から元の公開・制作状況行へ戻れる。日付が空なら年は `null`。試作設定は作品ID・系列と根拠の参照・編集文だけを持つ。

**Produces:** `load_pilot(repo_root: Path, config_path: Path) -> dict`、`write_database(model: dict, destination: Path) -> None`、`build_pilot(repo_root: Path, out_dir: Path) -> None`。CLIは `--repo-root` と明示の `--out` を受け、既存ファイルがある出力先を拒否。出力は `map.sqlite` と `graph.json`。検証は成果物を置く前に完了し、失敗時に既存の成果物は残る。

- [ ] **REDを書く。** `test_build_has_exact_works_and_seven_grounded_edges` で設計書の8作品・7端点・3入口を直書きで固定し、続編5、合流2、ガイドの役割1＋2、全線の説明ありを確認。さらに合流2件のイベント・登場作品・移動・参加人物・代表作品の世界線所属があり、混在する確認状況が元のままであることを確認する。
- [ ] **参照の負例を書く。** `test_rejects_missing_source_or_wrong_fact_review` は一時コピーで1件の出典を削除、別の事実のレビューに付け替え、それぞれ `ValueError` と成果物未作成を検査。`test_crossing_rejects_wrong_occurrence_traveler_and_anchor` は各参照を別組の既存IDに差し替え、いずれも `ValueError`。同じイベントID文字列を持つ `events.csv` と `multiverse_transitions.csv` の根拠は両方が残ることも検査する。
- [ ] **REDを確認する。** `& $MarvelPython -B -m unittest tests.map_pilot.test_build -v` が実装不在で失敗する。
- [ ] **データと生成処理を実装する。** 5続編は設計書の端点と完全一致する確認済み `work_relations` 行を指定。合流IDは `arrival-raimi-peter` / `arrival-webb-peter`。それぞれの `event-nwh-{raimi,webb}-peter-arrival` と対応する登場作品・移動・参加人物、代表作品の世界線所属を結合する。代表作品の世界線IDは移動元と、登場作品IDは地図線の到着先と一致させる。置換済みの旧crossover行と初代1→3の人物共有は棚卸しで比較できるようにする。
- [ ] **DB・出力を実装する。** SQLiteは `works, lanes, lane_works, relations, relation_facts, edges, watch_guidance, inventory` とし、作品・系列・関係の内部参照にFKを置く。根拠の識別は `(relation_id,fact_table,fact_id,role)`、系列順は `(lane_id,position)`。根拠の明細配列は `relation_facts` に保持する。出力前に参照を解決し、確認済み事実には同一テーブル・同一IDの有効な出典とレビューの組を要求する。JSONは配列順を明示し、UTF-8で決定的に出す。
- [ ] **GREENと隔離を確認する。** 同じテストコマンドで全件成功。`test_build_is_deterministic_and_read_only` では2個の一時出力先に生成し、JSONバイト・SQLite論理ダンプ一致、FK違反0、`integrity_check` が `ok`、正本と既存出力のSHA-256不変を確認する。出力先に既存ファイルがある負例も検査する。
- [ ] **コミットする。** ブランチ上で設計書・計画書とTask 1のファイルを指定して `feat: build map-first Spider-Man pilot data`。

### Task 2: 独立した期待値で前史探索を検証

**Files:** Create `views/map_pilot/route.mjs`, `tests/map_pilot/selection-cases.json`, `tests/map_pilot/route.test.mjs`, `tests/map_pilot/test_route_integration.py`。

**Consumes:** Task 1の `graph.json`。**Produces:** `createRouteResolver(graph)` は `(selectedWorkId: string|null) => {workIds: string[], edgeIds: string[]}` を返す。不明な作品IDと探索可能な接続の循環はエラー。返却配列はIDの昇順。

- [ ] **REDを書く。** `selection-cases.json` に、設計書の『3』2本、アメイジング2の1本、『ノー・ウェイ・ホーム』の7本、入口3作品を個別に各0本、解除の0本を、作品ID集合と線ID集合で直書きする。前史で光る作品は選択作品と期待線の端点。解除時は両集合とも空にする。Pythonの統合テストが一時ディレクトリに実データを生成し、`MARVEL_MAP_PILOT_NODE` と `MARVEL_MAP_PILOT_GRAPH` を通じてNodeテストを起動する（前者は呼び出し側指定、後者はPythonが子プロセスに設定）。
- [ ] **欠落と誤導出の負例を書く。** `missing_sequel_fails_independent_expectation` は初代2→3を取り除き、`promoted_shortcut_fails_independent_expectation` は初代1→3を `sequel` として追加し、同じ期待値照合が両方で失敗することを検査。 `character_context_does_not_propagate` は同じ線を `character_context` とした場合に期待値が通る。 `cycle_and_unknown_work_are_rejected` は3→2を足した場合と未知の選択IDをそれぞれ拒否する。
- [ ] **REDを確認する。** `$env:MARVEL_MAP_PILOT_NODE = $MarvelNode` の後に `& $MarvelPython -B -m unittest tests.map_pilot.test_route_integration -v` が未実装の探索で失敗する。
- [ ] **探索を実装する。** 選択作品へ直接入る `crossover` だけを取り、選択作品と各合流元から `sequel` を逆引きする。合流の代表作品をたどる途中で別の合流に入らない。訪問済みの作品・線で重複を抑止し、方向は変えない。
- [ ] **GREENを確認する。** 同コマンドで全期待値に一致し、上の負例すべてが意図通り検出される。
- [ ] **コミットする。** Task 2のファイルを指定して `test: pin map routes independently of generated data`。

### Task 3: 同じ地図をPCとスマホで読めるプレビュー

**Files:** Create `views/map_pilot/{index.html,style.css,app.mjs}`, `tests/map_pilot/preview.test.mjs`, `data/map_pilot/README.md`。Modify `scripts/map_pilot/build.py`, `tests/map_pilot/test_build.py`, `tests/map_pilot/test_route_integration.py`。

**Consumes:** Task 1のJSON、Task 2の探索。**Produces:** `mountMap(root: HTMLElement, graph: object) -> {select(workId: string|null): void}` と、ブラウザ用の `index.html,style.css,route.mjs,app.mjs,graph.json` を含む一時出力ディレクトリ。 `mountMap` は作品ボタン・線・説明をDOMに接続し、初期状態では全作品と全線を表示する。

- [ ] **REDを書く。** `preview.test.mjs` でPCとスマホの配置に対して同じ作品を選び、選択状態の `aria-pressed`、強調した作品ID・線ID、全8作品・7線の残存を確認。配置を切り替え、同じ作品をもう一度押したら両集合が空になることも検査。出力されたページはルートからの相対パスで必要な5ファイルを読めることをPythonで検査する。
- [ ] **REDを確認する。** `& $MarvelPython -B -m unittest tests.map_pilot.test_build tests.map_pilot.test_route_integration -v` で未実装の画面接続が失敗箇所であることを確認。
- [ ] **画面と出力を実装する。** 前回のラフの横レーン・縦レーンを基準に、同じ作品ボタンと線をCSSで再配置し、幅変更で選択状態を初期化しない。続編は実線、合流は点線。作品はネイティブボタン、説明は選択に連動して読み取れる形で表示。データ取得失敗は画面に明示する。通常ビルドから独立し、専用CLIだけがプレビュー資産を出力する。
- [ ] **GREENと手元での起動を確認する。** 同コマンドで成功。READMEに `& $MarvelPython -B -m scripts.map_pilot.build --repo-root . --out <未使用ディレクトリ>` と `& $MarvelPython -B -m http.server 8765 --bind 127.0.0.1 --directory <同ディレクトリ>` を記載し、プレビューのHTML・JSONがHTTP 200で返ることを確認する。
- [ ] **全体を確認する。** `& $MarvelPython -B -m unittest discover -s tests/library_v5 -p 'test_*.py' -q` と全試作テストを実行。DB整合性、データと出力の比較、およびブランチ全差分の `git diff --check` を確認する。既存のテスト環境に必要なNodeの解決を確認し、ブラウザ監査の環境ゲートは従来どおり扱う。
- [ ] **コミットし、試作をレビューへ渡す。** Task 3のファイルを指定して `feat: preview the same relationship map on desktop and mobile`。全文差分をレビューし、設計の合格条件ごとの結果、残った保留、次に試す代表ケースを記録してプレビューを提示する。公開切替は別の判断とする。

## 実行記録

- データ生成、経路探索、プレビューを専用ブランチに実装。現行の正本・通常ビルド・公開ファイルの差分は0。
- 独立レビューの指摘から、別人物の参加記録、置換済み根拠、続編と合流をまたぐ循環、狭幅の作品配置と選択解除、初期表示の合流点強調、棚卸しの欠落を検査に追加し、失敗を確認してから修正した。
- 試作11件のPythonテスト、内側のNode 16件が成功。既存スイート637件は7件の環境ゲートによるスキップで成功。通常ビルドは監査指摘0件。試作DBは外部キー違反0件、整合性 `ok`。ローカル配信でプレビューのHTML/CSS/JS/JSONはすべてHTTP 200。
- 根拠の実本文は既存レビューを参照。今回の確認範囲は現行事実への参照整合、データ生成、探索、DOMへの反映。実ブラウザでの外観・実機操作、スパイダーマン以外の移行、公開切替は後続の検証範囲。
