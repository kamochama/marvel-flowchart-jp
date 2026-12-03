# スパイダーマン相関図の試作

初代・MCU版・アメイジングの8作品と7本の線を、現行の正本から組み立てる開発用プレビューです。作品を選ぶと前史が光り、もう一度選ぶと解除されます。横幅に応じて地図が横向き・縦向きに切り替わります。

## PowerShellで起動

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
