# ビブリオ組版（vivlio-kumihan）

Markdown の原稿から、縦書き・横書きの本を [Vivliostyle](https://vivliostyle.org/) で組む道具です。作者が自分の本作りのために作っている試作で、ブラウザで見開きを眺め、紙面の段落を押して原稿を直し、PDF と EPUB を書き出します。

## できること

- **縦書きの本**：行の折れ目と頁の切れ目を道具が自前で決める（升目どおり・句読点と閉じ括弧の一字ぶら下げ・ルビの熟語は割らずに送る）。青空文庫式のルビ・傍点・縦中横・改ページの注記を読む
- **横書きの本**：VFM（Vivliostyle Flavored Markdown）に、ルビ・Obsidian の書き方（`==…==`・`%%…%%`・囲み）・対談の吹き出しを足して組む。本ごとの CSS をテーマの後ろに重ねられる
- **見開きの画面**（PC）：段落を押すと原稿がそのまま開き、手を止めると写しへ保存してその編だけ組み直す
- **巻物の画面**（スマホ）：Vivliostyle を使わず、ブラウザの縦書きに直に打つ。縦式と同じ形の選ぶ・矢印の帯と、飾りのボタン
- **出口**：入稿用の PDF・EPUB に加え、表紙の絵を付けた読む用の PDF と、家のプリンターで刷るコピー本（中綴じ）の面付けの PDF
- 原稿の元は書き換えない。直しは本ごとのフォルダの写しにだけ書く

## 動かし方

Node.js 24 以上が要ります。

```sh
npm install
npm run browser          # 組版用の Chrome をプロジェクトの .browsers/ に取る
npm run studio -- <本棚のフォルダ>   # → http://127.0.0.1:13300/
```

本棚は、本ごとのフォルダ（`book.json` と原稿）を並べたフォルダです。画面のトップの「新しい本を作る」で、テンプレート（`templates/`）から空の本を作れます。

```sh
node src/cli.js <本のフォルダ> [--format pdf,epub]   # 一冊組む → out/<本>/
node src/cli.js <本のフォルダ> --inspect              # 組むだけで頁割りを見る
npm test
```

## 見本（ブラウザだけで動く形）

`src/demo/` は、鯖（`src/studio/server.js`）をファイルの読み書きだけ差し替えてブラウザの中で動かし、静的なファイルだけで画面を試せる見本を作る道具です。見本では PDF・EPUB は書き出しません。

```sh
node src/demo/snapshot.js --out out/demo/shelf.json --book <本のフォルダ>:<話>,<話> …
npx vite build --config src/demo/server-bundle/vite.config.mjs   # → out/demo/kh-server.js
node src/demo/pack.js                                            # → out/demo/site/
```

## ライセンス

[GNU Affero General Public License v3.0 or later](LICENSE)（AGPL-3.0-or-later）。

組版の心臓部の [Vivliostyle.js](https://github.com/vivliostyle/vivliostyle.js) と [Vivliostyle CLI](https://github.com/vivliostyle/vivliostyle-cli)、PDF の読み書きの [mupdf.js](https://github.com/ArtifexSoftware/mupdf.js) は AGPL-3.0、横書きの原稿を読む [VFM](https://github.com/vivliostyle/vfm) は Apache-2.0 です。この道具を組み込んで人に使わせる時は、その形のソースも同じ条件で出してください。
