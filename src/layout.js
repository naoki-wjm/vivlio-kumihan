// 本ごとの設定（判型・字詰め・行数など）から、小さな CSS を作る。
// テーマ側（themes/*.css）は変数を読むだけにして、数字はここで差し込む。

const PT_MM = 25.4 / 72;

export function toMm(v) {
  if (typeof v === 'number') return v;
  const m = String(v).trim().match(/^([\d.]+)\s*(mm|pt|q|Q|px)?$/);
  if (!m) throw new Error(`長さが読めません: ${v}`);
  const n = Number(m[1]);
  switch (m[2]) {
    case 'pt': return n * PT_MM;
    case 'q': case 'Q': return n * 0.25;
    case 'px': return n * 25.4 / 96;
    default: return n;
  }
}

const r = (n) => Math.round(n * 1000) / 1000;

export const DEFAULT_LAYOUT = {
  trim: [105, 148],
  bleed: 3,
  fontSize: '9pt',
  lineHeight: 1.75, // 倍率（数字）か、行送りの長さ（"18pt" など）
  charsPerLine: 38,
  linesPerPage: 15,
  marginTop: 14,
  marginInner: 14,
  runningFontSize: '7pt',
  runningBottom: 8, // 仕上がり下端から柱の字の下端まで
};

/**
 * 縦組みの版面を計算する。
 *   字詰め × 文字の大きさ = 行の長さ（天地方向）
 *   行数 × 行送り        = 版面の幅（左右方向）
 * 余白は「仕上がりの端から字の端まで」で受け取る。CSS の行の箱は字の外に半分ずつ行間を持つので、
 * 左右の余白（ノド・小口）はその半分を差し引いて @page に渡す。
 * 地・小口を省くと、残りから計算する。
 */
export function computeLayout(input = {}) {
  const L = { ...DEFAULT_LAYOUT, ...input };
  const [W, H] = L.trim;
  const font = toMm(L.fontSize);
  const pitch = typeof L.lineHeight === 'number' ? font * L.lineHeight : toMm(L.lineHeight);
  const halfLeading = (pitch - font) / 2;
  const top = toMm(L.marginTop);
  const lineLength = L.marginBottom != null ? H - top - toMm(L.marginBottom) : font * L.charsPerLine;
  const bottom = H - top - lineLength;
  const glyphBlockWidth = pitch * (L.linesPerPage - 1) + font; // 字の端から字の端まで
  const boxBlockWidth = pitch * L.linesPerPage; // CSS の行の箱で数えた幅
  const inner = toMm(L.marginInner);
  const outer = L.marginOuter != null ? toMm(L.marginOuter) : W - inner - glyphBlockWidth;
  const pageInner = inner - halfLeading;
  const pageOuter = W - pageInner - boxBlockWidth;
  const runningFont = toMm(L.runningFontSize);
  const warnings = [];
  if (bottom < 0 || pageOuter < 0) warnings.push(`版面が判型からはみ出します（地 ${r(bottom)}mm・小口 ${r(pageOuter)}mm）`);
  const charsFit = Math.floor(lineLength / font + 1e-6);
  if (charsFit !== L.charsPerLine) warnings.push(`行の長さ ${r(lineLength)}mm には ${charsFit} 字入ります（設定は ${L.charsPerLine} 字）`);
  if (L.marginOuter != null && Math.abs(W - inner - outer - glyphBlockWidth) > 0.3) {
    warnings.push(`ノド＋小口＋版面幅が判型と ${r(W - inner - outer - glyphBlockWidth)}mm ずれます。小口は ${r(pageOuter + halfLeading)}mm として組みます`);
  }
  return {
    ...L,
    W, H, font, pitch, halfLeading, lineLength, glyphBlockWidth, boxBlockWidth,
    top, bottom, inner, outer, pageInner, pageOuter,
    runningFont,
    runningBottom: toMm(L.runningBottom),
    warnings,
  };
}

const css = (s) => JSON.stringify(s);

/**
 * 柱（頁の下の端の見出し）に何を出すか。本の設定 runningHead: { "left": …, "right": … }（左頁＝奇数頁、右頁＝偶数頁。右綴じ）
 *   "book": 書名 / "part": 部の名前（部の設定に running があればそれ。今までの柱）/ "episode": 話の題 / "none": 出さない（ノンブルだけ）
 * 書かなければ左右とも "part"（今までと同じ柱）。知らない値も "part"
 */
export const RUNNING_KINDS = ['book', 'part', 'episode', 'none'];
export function runningSpec(book = {}) {
  const v = book.runningHead ?? {};
  const pick = (k) => (RUNNING_KINDS.includes(v?.[k]) ? v[k] : 'part');
  return { left: pick('left'), right: pick('right') };
}
/** 柱のどちらかの頁に kind を出す本か */
export const runningUses = (book, kind) => Object.values(runningSpec(book)).includes(kind);

/**
 * 頁いっぱいに敷く絵の大きさ（mm）。縦横比を保ったまま、塗り足しまで含めた頁に収まるいちばん大きな大きさ（contain）。
 * 絵の縦横比が仕上がりと塗り足しの比と違う時は、余りは塗り足しの外側の端に白く残る（仕上がりの内側に白が出ない範囲なら断ち落とされる）。
 * size（絵の画素の横・縦）が分からなければ CSS の contain に任せる
 */
export function backgroundSize(layout, size) {
  const bw = layout.W + 2 * (layout.bleed || 0);
  const bh = layout.H + 2 * (layout.bleed || 0);
  if (!size?.width || !size?.height) return 'contain';
  const k = Math.min(bw / size.width, bh / size.height);
  return `${r(size.width * k)}mm ${r(size.height * k)}mm`;
}

/**
 * 紙（PDF）用の CSS。@page の数字と、編ごとの柱・章扉の絵。
 * extra.title: 扉の絵 { href, size }。extra.figures: 本文の中の絵 [{ cls, href, size }]（href は CSS からの道筋。size は絵の画素の { width, height }）
 * parts の coverSize: 章扉の絵の画素の { width, height }（縦横比を保って敷く）
 */
export function printCss(layout, parts, book = {}, extra = {}) {
  const L = layout;
  const lines = [];
  lines.push('/* 自動生成（vivlio-kumihan）: 本ごとの設定から作った版面。手で直さない */');
  lines.push(':root {');
  lines.push(`  --kh-font-size: ${r(L.font)}mm;`);
  lines.push(`  --kh-line-height: ${r(L.pitch)}mm;`);
  lines.push(`  --kh-line-pitch: ${r(L.pitch)}mm;`);
  if (book.fontFamily) lines.push(`  --kh-font-family: ${book.fontFamily};`);
  lines.push('}');
  lines.push('@page {');
  lines.push(`  size: ${L.W}mm ${L.H}mm;`);
  if (L.bleed) lines.push(`  bleed: ${L.bleed}mm;`);
  if (L.cropMarks) lines.push('  marks: crop cross;');
  lines.push(`  margin-top: ${r(L.top)}mm;`);
  lines.push(`  margin-bottom: ${r(L.bottom)}mm;`);
  lines.push('}');
  // 右綴じ（rtl）: 奇数頁が左頁でノドが右、偶数頁が右頁でノドが左。
  // 縦組みの行は右から並ぶので、字の位置を決めるのは右の余白。左の余白は版面の幅の残りとして計算し、
  // そこから「遊び」を取る（右の余白・字の位置・柱は動かない）。
  // 遊び：版面の幅が行数 × 行送りちょうど（ここでは 0.001mm 足りなかった）だと、画素の細かい画面（devicePixelRatio 2 以上）で
  // 最後の 1 行が入らず一頁の行数が減った。0.001mm 足せば入ると測れたので、内部の丸め（1/64px ≈ 0.004mm）を見込んで 0.01mm。
  const SLACK = 0.01;
  const floor3 = (n) => Math.floor(n * 1000) / 1000;
  const leftOf = (right) => floor3(L.W - right - L.boxBlockWidth - SLACK);
  const leftPage = { right: r(L.pageInner) };
  leftPage.left = leftOf(leftPage.right);
  const rightPage = { right: r(L.pageOuter) };
  rightPage.left = leftOf(rightPage.right);
  lines.push(`@page :left  { margin-left: ${leftPage.left}mm; margin-right: ${leftPage.right}mm; }`);
  lines.push(`@page :right { margin-left: ${rightPage.left}mm; margin-right: ${rightPage.right}mm; }`);

  // 柱とノンブル。余白箱は地の全高。字の下端を仕上がり下端から runningBottom に置く
  const padTop = L.bottom - L.runningBottom - L.runningFont;
  // 余白箱の横の始まりは @page の余白の内側（＝行の箱の端）なので、半行間ぶん内へずらすと版面の字の端に揃う
  const edgeShift = L.halfLeading;
  const sep = book.runningSeparator ?? '　';
  const boxStyle = `font-size: ${r(L.runningFont)}mm; padding-top: ${r(padTop)}mm;${book.fontFamily ? ` font-family: ${book.fontFamily};` : ''}`;
  const spec = runningSpec(book);
  // 柱の中身（CSS の content の値）。話の題は、話の最初の行の data-kh-running を string-set で拾う（themes/print.css）
  // 奥付の部（src/build.js の markColophon）は柱を出さない（ノンブルだけ）
  const runOf = (kind, p) => (p.colophon ? null : {
    book: css(book.title ?? ''),
    part: css(p.running ?? p.title ?? ''),
    episode: 'string(kh-episode)',
    none: null,
  }[kind]);
  // 頁いっぱいの絵（章扉・扉・挿絵）：余白なしの頁の背景に、縦横比を保って塗り足しまで敷く
  const bg = (href, size) => `margin: 0; background: url(${css(href)}) center / ${backgroundSize(L, size)} no-repeat;`;
  for (const p of parts) {
    // 左頁（奇数）: 「ノンブル　柱」 / 右頁（偶数）: 「柱　ノンブル」（柱を出さない側はノンブルだけ）
    // 左頁の左下の箱は、左の余白から遊びを取った分だけ左へ伸びるので、その分を足して字の位置を前と同じに保つ
    const leftShift = r(L.pageOuter) - leftPage.left;
    const lr = runOf(spec.left, p);
    const rr = runOf(spec.right, p);
    lines.push(`@page body-${p.id}:left { @bottom-left { content: counter(page)${lr ? ` ${css(sep)} ${lr}` : ''}; ${boxStyle} padding-left: ${r(edgeShift + leftShift)}mm; } }`);
    lines.push(`@page body-${p.id}:right { @bottom-right { content: ${rr ? `${rr} ${css(sep)} ` : ''}counter(page); ${boxStyle} padding-right: ${r(edgeShift)}mm; } }`);
    lines.push(`.kh-body.part-${p.id} { page: body-${p.id}; }`);
    // 本の最後の頁を柱なし（ノンブルだけ）にする本（lastPageRunning: "none"。自前の折り返しの時だけ）
    if (book.lastPageRunning === 'none') {
      lines.push(`@page body-${p.id}-last:left { @bottom-left { content: counter(page); ${boxStyle} padding-left: ${r(edgeShift + leftShift)}mm; } }`);
      lines.push(`@page body-${p.id}-last:right { @bottom-right { content: counter(page); ${boxStyle} padding-right: ${r(edgeShift)}mm; } }`);
      lines.push(`.kh-body.part-${p.id} .kh-pg-last { page: body-${p.id}-last; }`);
    }
    if (p.coverHref) {
      lines.push(`@page cover-${p.id} { ${bg(p.coverHref, p.coverSize)} }`);
      lines.push(`.kh-part-cover.part-${p.id} { page: cover-${p.id}; }`);
    }
  }
  // 絵が見つからない時の枠：版面いっぱい
  lines.push(`.kh-fig-frame { width: ${r(L.boxBlockWidth)}mm; height: ${r(L.lineLength)}mm; }`);
  if (extra.title?.href) {
    lines.push(`@page kh-title-image { ${bg(extra.title.href, extra.title.size)} }`);
    lines.push('.kh-title-page.has-image { page: kh-title-image; }');
  }
  for (const f of extra.figures ?? []) {
    lines.push(`@page ${f.cls} { ${bg(f.href, f.size)} }`);
    lines.push(`.${f.cls} { page: ${f.cls}; }`);
  }
  return lines.join('\n') + '\n';
}

/**
 * 見開きの画面のうち、WebKit（iPhone・iPad の全ブラウザと Mac の Safari）でだけ読む CSS。
 * 紙（PDF）・電子・Chrome には使わない（studio.js が WebKit の時だけ足す）。紙の組みは Chrome なので、それに合わせる。
 *
 * WebKit のルビ（<rt>）は、頁割りで Chrome と三つ食い違う。
 *   - 読みを親字の書体の上下の高さの外に置き、行間に収まらない分だけ行の箱を広げる（游明朝で 1 行 24px → 28px）
 *   - 読みが行の枠から少しはみ出すため、頁の最後の行にルビがあると、その行を次の頁へ送ることがある（11 行目が空く）
 *   - 読みが親字より長い時、行を割る判断で前後の字への掛け（読みを隣へ少し掛けて詰める）を数えない
 * そこで WebKit では <rt> を組みから外し、読みは ruby::after に、組みに関わらない絶対配置で描く（server.js が data-kh-rt に読みを写す）。
 * 書体に頼らない。読みの長さで親字より長くなる分だけ、Chrome と同じ量を ruby の内側の余白で与える
 * （server.js が kh-rp-親字数-はみ出し の印を付ける）。
 *   Chrome の幅＝親字＋はみ出し（読みの長さ−親字の長さ）−両側の掛け。掛けは片側 min(0.25em, はみ出し÷(2×親字数))。
 *   行頭・行末では Chrome は掛けないが、ここでは区別できない（そこだけ 0.25em まで食い違い得る）。
 * 読みが親字より短い時、Chrome は読みを親字の長さに割り付けるが、ここでは真ん中に寄せるだけ（見た目だけの違い）。
 */
export const RUBY_PAD_MAX_BASE = 12;
export const RUBY_PAD_MAX_OVER = 24;
const rubyPad = (b, d) => (d - Math.min(1, d / b)) / 4; // 片側の余白（em）。d＝読みの字数−2×親字数（読みは半分の大きさ）
export function screenWebkitCss() {
  const lines = [
    '/* 自動生成（vivlio-kumihan）: 見開きの画面・WebKit だけ（src/layout.js の screenWebkitCss） */',
    'ruby > rt { display: none; }',
    'ruby { position: relative; }',
    'ruby::after { content: attr(data-kh-rt); position: absolute; left: 0; margin-left: 1em; top: 50%; transform: translateY(-50%); font-size: 0.5em; line-height: 1; white-space: nowrap; }',
    // 斜体：紙と Chromium は箱にして傾ける（themes/fixed-lines.css）が、WebKit の Vivliostyle はその箱を頁からはみ出すと見て
    // 頁を早く送ってしまう。WebKit の縦書きの斜体はもともと手本にした向きなので、ここでは素の斜体に戻す
    '.kh-fixed em { font-style: italic; display: inline; transform: none; }',
    '.kh-fixed span.kh-rt.kh-rt-i { font-style: italic; transform: none; }',
  ];
  for (let b = 1; b <= RUBY_PAD_MAX_BASE; b++) {
    for (let d = 1; d <= RUBY_PAD_MAX_OVER; d++) {
      const p = rubyPad(b, d);
      if (p > 0) lines.push(`ruby.kh-rp-${b}-${d} { padding-inline: ${Number(p.toFixed(5))}em; }`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

/** ルビの親字と読みから、余白の印（kh-rp-親字数-はみ出し）を返す。要らなければ null。字はすべて全角とみなす */
export function rubyPadClass(base, rt) {
  const b = [...base].length;
  const d = [...rt].length - 2 * b;
  if (b < 1 || b > RUBY_PAD_MAX_BASE || d < 1 || rubyPad(b, Math.min(d, RUBY_PAD_MAX_OVER)) <= 0) return null;
  return `kh-rp-${b}-${Math.min(d, RUBY_PAD_MAX_OVER)}`;
}

/** 電子（EPUB）用。文字の大きさは読む側に任せ、行送りを倍率で渡す */
export function epubCss(layout, book = {}) {
  const ratio = layout.pitch / layout.font;
  return [
    '/* 自動生成（vivlio-kumihan）: 電子版向けの変数 */',
    ':root {',
    `  --kh-line-height: ${r(ratio)};`,
    `  --kh-line-pitch: ${r(ratio)}em;`,
    ...(book.fontFamily ? [`  --kh-font-family: ${book.fontFamily};`] : []),
    '}',
    '',
  ].join('\n');
}
