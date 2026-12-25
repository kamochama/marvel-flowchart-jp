# AGENTS.md — marvel-flowchart-jp

## 作業と公開

- 日本語で報告する。「進めて」で承認済みの範囲を継続し、根拠の不確かさ・失敗・公開への影響を伝える。
- 開始時に `git fetch origin`、`git status -sb`、`git rev-parse HEAD origin/main` で最新の main と対象ブランチを照合する。差分は上書きせず調べる。古い引継ぎの SHA に戻さない。
- 範囲を決めて `codex/` ブランチで作業する。main 直コミット、force push、履歴の書き換えは禁止。統合済みの旧 freeze ブランチを再マージしない。
- 認証が有効な間、通常の作業ブランチの push、レビュー・CI 通過後の PR 経由の main 統合、通常版 ChatGPT への相談は都度確認不要。ChatGPT Work は使わない。未解決のリスクや承認範囲外の変更は止めて相談する。
- 仕様変更や不具合は原因確認 → 失敗するテスト → 最小修正 → 再検証。失敗を隠すためテストを弱めない。PR 全差分と `git diff --check` を確認し、統合後は main SHA、該当 CI、Pages と公開ファイルを検証する。基準更新は引継ぎ文書に記録する。
- 独立した調査や差分レビューはサブエージェントに分担する。利用可能なら `gpt-5.6-luna`、`xhigh`、`fork_turns: none` を明示。同一 CSV を並行編集しない。修正依頼は既存担当へ。親が差分・テスト・ビルドを再確認する。

## 地図と検査

- 新地図の入力は `data/map_pilot/`、実装は `scripts/map_pilot/` と `views/map_pilot/`。公開用 `map/` は再生成する。旧版のルート `index.html` と区別する。手順は [地図 README](data/map_pilot/README.md)。
- 全作品地図とカテゴリタブを維持する。PC は横・ホイール、スマホは縦・ピンチ。選択解除、経路点灯、予習リスト、視聴済みも検証する。実機・ブラウザ・模擬 DOM の結果を区別する。
- DB の明示的な関係と世界間移動はカテゴリをまたいで理由 ID ごとに照合する。`pending_connections.csv` は未判定の作業一覧。機械的な追加や一括再生成で検査を通さない。公開前の仮接続は `previews` に分ける。
- Windows はリポジトリ直下で同梱ランタイムを明示する。見つからなければ現行パスを確認し、別の Python に黙って切り替えない。

```powershell
$Runtime = 'C:\Users\ataka\.cache\codex-runtimes\codex-primary-runtime\dependencies'
$MarvelPython = Join-Path $Runtime 'python\python.exe'
$env:MARVEL_MAP_PILOT_NODE = Join-Path $Runtime 'node\bin\node.exe'
$env:PYTHONUTF8 = '1'
& $MarvelPython -B -m unittest discover -s tests/map_pilot -q
if ($LASTEXITCODE) { throw 'Map tests failed' }
$Out = Join-Path '.superpowers' ('map-' + [guid]::NewGuid().ToString('N'))
& $MarvelPython -B -m scripts.map_pilot.build --atlas --public --out $Out
if ($LASTEXITCODE) { throw 'Map build failed' }
git diff --no-index --stat map $Out
```

- 差分があれば内容を確認してから公開用ファイルを同期する。CI は [map-preview-ci.yml](.github/workflows/map-preview-ci.yml)。削除は検査済みの生成物だけに限定する。
- Git の権限エラーは権限付きターミナル等で再試行し、HEAD を再確認する。HTTPS 認証の問題には `git -c 'credential.helper=' -c 'credential.helper=!gh auth git-credential' fetch origin main` を使える。

## DB と根拠

- 正本は `data/library/`、監査履歴は `data/content_audit/`。通常ビルドで正本・履歴を変更しない。ID を維持し、CSV は列数とファイル別差分を確認する。件数を正しさの基準にしない。
- `source_verified` は同じ事実の適格な evidence と reviews が必要。新規は原則 `created_verified`。意味・状態の変更はレビュー遷移を残し、移行時は必要に応じて `applied/` も記録する。
- 世界間移動はイベント・描写・移動・参加者で記録する。作品線は派生結果。描写から作品間の時系列を推定しない。世界線の共有だけで線を作らず、移動は独立に支持されたペアだけを補強する。
- 検証済みの移動者の出演を優先し、同じ世界の周辺作品に広げない。ライミ版・ウェブ版ピーターの代表作を維持する。移動が新しい線を生まない場合もある。
- 同じ俳優、同一人物、別世界の変種を区別する。別名は `identity_of` に従う。Earth-616、旧 MCU、FOX、帰還先不明の世界を混同しない。世界番号・乗船者・移動手段は推測しない。
- 移動の代理関係を廃止できるのは、代替後も同じペアが独立に成立するテストと根拠・レビューがある場合だけ。物語・続編・因果など別の意味が残る関係は維持する。
- DB 変更は [library-v5-ci.yml](.github/workflows/library-v5-ci.yml) に従う。下記に加えて正本ハッシュ、再生成の決定性、SQLite FK・integrity、監査とレビュー整合性を検証する。

```powershell
& $MarvelPython -B -m unittest discover -s tests/library_v5 -p 'test_*.py' -v
if ($LASTEXITCODE) { throw 'Library tests failed' }
& $MarvelPython -B -m scripts.library_v5.build --repo-root .
```

- 新しい意味論のフェーズは別途範囲を合意する。旧 Phase 2 の意味論を変更する前に [引継ぎ](NEXT_CODEX_HANDOFF_MARVEL_LIBRARY_PHASE2_2026-08-28.md)、[ロードマップ](CODEX_MASTER_ROADMAP_MARVEL_DB_V1_TO_MAIN_2026-08-28.md)、[統合記録](NEXT_CHAT_HANDOFF_MARVEL_DB_PHASE2_RECONCILED_2026-08-28.md)、[イベント計画](docs/superpowers/plans/2026-08-27-marvel-library-db-v1-phase2-events-multiverse.md)、[DB 設計](docs/superpowers/specs/2026-08-27-marvel-library-db-v1-design.md)を読む。
- 旧版配布 ZIP の直下は `index.html`、`README.md`、`AUDIT.md`、`AUDIT.json`、`preview.png`、`.nojekyll` のみ。
