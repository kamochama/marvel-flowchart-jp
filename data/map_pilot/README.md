# 作品相関図の開発用プレビュー

## 地図を切り替えて試す

[全体地図を開く](http://127.0.0.1:8766/atlas.html)。中央のMCUをアイアンマンからたどり、各系列がどの作品で合流するかを確認できます。主な合流点は左上のメニューから開けます。選んだ作品を含む個別地図へのリンクが地図の下に出ます。「系列ごとの地図」からは各地図を直接開けます。全131作品を27枚の個別地図に収録しています。

地図の上で作品を選ぶと、そこまでの道筋と説明を確認できます。同じ作品か地図の余白を選ぶと解除します。PCでは右へ、幅680px以下では下へ進みます。下部で「見たい」と視聴済みを切り替えられます。スマホでは下部の取っ手を上へ動かすと予習リストが開き、下へ動かすと選択が解除されます。

紫の破線は公開前の仮接続です。地図設定の `previews` と検索用の `preview_before` に分けて保持し、通常の接続や根拠の集計には加えません。『シークレット・ウォーズ』公開時に日程表示と『ブランド・ニュー・デイ』からの仮接続を再確認します。2026年12月の表示確認には[Marvel公式](https://marvel.disney.co.jp/movie/avengers-doomsday)と[ソニー公式](https://www.sonypictures.jp/index.php/corp/press/2026-11-17)を使用しました。

`callback` は旧作の役での再登場を示します。旧作からの世界間移動や同一世界線の本人であることまでは断定しません。『デッドプール＆ウルヴァリン』には旧ブレイド三部作、エレクトラ、旧ファンタスティック・フォーからの線があります。

| 地図 | 見どころ |
| --- | --- |
| スパイダーマン | 『ノー・ウェイ・ホーム』に集まる3系列 |
| アベンジャーズ | 4人の入口からチーム結成まで。合流の4本は出典確認中 |
| トニーとスティーブ | 2人がチームに集まり、単独作を経てまた合流する様子をシビル・ウォーまで追う |
| MCUの中心線 | ソーとピーターの道がチームに交わり、『エンドゲーム』の後まで続く |
| ガーディアンズ | 『リミックス』からアベンジャーズ、ホリデー特番、グルートの短編へ |
| マーベルズ | カマラとキャロルの合流、フューリーに関わる世界設定 |
| ストレンジと魔術 | ストレンジの単独作にピーターとワンダの物語が交わる |
| ワンダとアガサ | ワンダヴィジョンからアガサを経て三部作の最終作へ |
| ロキとデッドプール | TVA、ウェイド、ローガンの3方向からたどる |
| ホワット・イフ…？ | シリーズの続きとゾンビ回からの分岐 |
| アントマン | スコットの単独作とチームへの合流 |
| ワカンダ | ティ・チャラの物語、ワカンダの歴史、リリの活躍 |
| 盾を引き継ぐ | サムの歩みと、バッキーやゴーストが集まる道 |
| アニメのスパイダーマン | マイルスの映画とピーターのアニメシリーズ |
| アニメのX-MEN | 90年代のアニメシリーズから『X-MEN '97』へ |
| X-MEN | 『SAMURAI』からローガンを追う道と若い世代の物語に進む道。分岐は視聴上の選択肢 |
| デアデビル | ディフェンダーズを経て旧S3に至る道と、ボーン・アゲインの別入口 |

```powershell
$MarvelPython = 'C:\Users\ataka\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
$AtlasOut = Join-Path (Get-Location) ('.superpowers/atlas-' + [guid]::NewGuid())
& $MarvelPython -B -m scripts.map_pilot.build --repo-root . --out $AtlasOut --atlas
if ($LASTEXITCODE -ne 0) { throw 'Atlas build failed' }
& $MarvelPython -B -m http.server 8766 --bind 127.0.0.1 --directory $AtlasOut
```

[全体地図を開く](http://127.0.0.1:8766/atlas.html)。生成したフォルダでは個別地図のJSONとSQLiteを同じ名前で照合できます。全体地図は個別地図から選んだ線を使います。既存の作品IDを使用します。

## GitHub Pages用の生成

GitHub Pagesでは `map/atlas.html` が新しい相関図の入口です。従来の相関図と予習プランはルートの `index.html` から利用できます。

```powershell
$MapOut = Join-Path (Get-Location) ('.superpowers/public-' + [guid]::NewGuid())
& $MarvelPython -B -m scripts.map_pilot.build --repo-root . --atlas --public --out $MapOut
```

公開用の出力先は未使用のフォルダを指定します。生成物の差分を確認してから `map/` に反映します。CIは新規出力と公開ファイルの一致を検査します。SQLiteと監査用の集計は開発用ビルドで確認できます。

検索では全131作品の日本語のタイトル、別名、英語名で絞り込めます。複数の地図に登場する作品は行き先を選べます。ひらがなとカタカナ、全角と半角の違いを吸収します。Escapeで検索結果を閉じます。

世界設定の接点は一点鎖線です。直接選択した作品から背景となる作品まで1本だけたどり、さらにその前作へは進みません。

「マルチバースの接点」は魔術の余波やTVAのような物語上のつながりを示します。地図設定で `bridge` を明示し、確認済みの直接関係を参照します。人物の世界間移動は別にイベントと参加者の根拠から検証します。

PCで地図が横に続くときは余白をドラッグできます。複数の地図に登場する作品を選ぶと、地図の下にあるリンクから同じ作品へ移動できます。例えば[MCU側のノー・ウェイ・ホーム](http://127.0.0.1:8766/mcu.html?work=spider-man-no-way-home-2021)からスパイダーマン側に移ると、別世界の2系列を含む7本に点灯が切り替わります。

各地図の `links` は、明示された2作品と関係種別が正本に一致する場合に限り使います。細かい点線は出典確認中の参考経路で、続編の確定や世界間移動を意味しません。確認済み続編は `sequels`、別世界からの合流は `crossovers` に分けています。

`coverage.json` には現行の全作品・作品ペア・理由を記録します。個々の理由ごとに地図への採用を `mapped`、比較用の保持を `comparison`、残りを `pending` とします。複数の理由を持つ同じペアでも判定は別です。これは移行範囲の記録で、真偽や出典の監査結果は正本の各事実を参照してください。

## 接続漏れを確認する

地図の CI は正本から一時 SQLite を作り直し、保存済みの作品ペア・理由 CSV と照合します。全カテゴリを通して、明示的な作品関係と世界間移動の根拠を理由 ID 単位で検査します。別カテゴリの作品同士や、同じペアに別の理由がある場合も対象です。

- 線を追加する場合は該当する個別地図に根拠を設定し、全作品地図と予習リストで確認します。表示しないと判断した関係は、個別地図の `comparisons` に理由を残します。
- [未判定一覧](pending_connections.csv) は未解決の作業です。根拠の確認中に限り、理由 ID、根拠の検証状態、次に調べる内容を個別に記録します。一覧の自動更新は行いません。解決した行は同じ変更で削除します。
- 一覧にない漏れ、解決済みの行、検証状態の変化や空の確認事項はビルドエラーです。`coverage.json` の `summary.pending_connections` で残件を確認できます。
- 人物等の共有だけを示す `shared_entity` は別途集計します。共有だけで前史の線を増やしません。DB 自体に登録されていない関係や、意図的な非表示が妥当かは内容監査が必要です。
- [人物線の調査記録](connection-review.md)に採用基準を記載しました。`coverage.json` の `summary.character_routes` は予習リストでの到達性を集計します。[保留一覧](character_holds.csv)に理由のない未接続や、解消済みの保留はビルドで止まります。

## スパイダーマン単独の試作

初代・MCU版・アメイジングの8作品と7本の線を、現行の正本から組み立てる開発用プレビューです。作品を選ぶと前史が光り、もう一度選ぶと解除されます。横幅に応じて地図が横向き・縦向きに切り替わります。

### PowerShellで起動

この作業ブランチのルートから実行します。出力先には未使用の名前を選んでください。

```powershell
$MarvelPython = 'C:\Users\ataka\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
$PilotOut = Join-Path (Get-Location) '.superpowers/map-pilot-preview'
& $MarvelPython -B -m scripts.map_pilot.build --repo-root . --out $PilotOut
if ($LASTEXITCODE -ne 0) { throw 'Preview build failed' }
& $MarvelPython -B -m http.server 8765 --bind 127.0.0.1 --directory $PilotOut
```

[ローカルのプレビュー](http://127.0.0.1:8765/)で表示します。生成物は `map.sqlite`、`graph.json` と表示用の静的ファイルです。合流の根拠と代表作品の選定理由は `graph.json` の関係・線から確認できます。

## 試作の検査

```powershell
$env:MARVEL_MAP_PILOT_NODE = 'C:\Users\ataka\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
& $MarvelPython -B -m unittest discover -s tests/map_pilot -p 'test_*.py' -v
```

`tests/map_pilot/selection-cases.json` は設計書から書き起こした期待値です。続編を1本抜いた場合と、人物共有を続編に置き換えた場合の両方で、期待値との比較が失敗することを検査します。
