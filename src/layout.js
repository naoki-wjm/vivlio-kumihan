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

/** 紙（PDF）用の CSS。@page の数字と、編ごとの柱・章扉の絵 */
export function printCss(layout, parts, book = {}) {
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
  // 右綴じ（rtl）: 奇数頁が左頁でノドが右、偶数頁が右頁でノドが左
  lines.push(`@page :left  { margin-left: ${r(L.pageOuter)}mm; margin-right: ${r(L.pageInner)}mm; }`);
  lines.push(`@page :right { margin-left: ${r(L.pageInner)}mm; margin-right: ${r(L.pageOuter)}mm; }`);

  // 柱とノンブル。余白箱は地の全高。字の下端を仕上がり下端から runningBottom に置く
  const padTop = L.bottom - L.runningBottom - L.runningFont;
  // 余白箱の横の始まりは @page の余白の内側（＝行の箱の端）なので、半行間ぶん内へずらすと版面の字の端に揃う
  const edgeShift = L.halfLeading;
  const sep = book.runningSeparator ?? '　';
  const boxStyle = `font-size: ${r(L.runningFont)}mm; padding-top: ${r(padTop)}mm;${book.fontFamily ? ` font-family: ${book.fontFamily};` : ''}`;
  for (const p of parts) {
    const running = p.running ?? p.title ?? '';
    // 左頁（奇数）: 「ノンブル　柱」 / 右頁（偶数）: 「柱　ノンブル」
    lines.push(`@page body-${p.id}:left { @bottom-left { content: counter(page) ${css(sep)} ${css(running)}; ${boxStyle} padding-left: ${r(edgeShift)}mm; } }`);
    lines.push(`@page body-${p.id}:right { @bottom-right { content: ${css(running)} ${css(sep)} counter(page); ${boxStyle} padding-right: ${r(edgeShift)}mm; } }`);
    lines.push(`.kh-body.part-${p.id} { page: body-${p.id}; }`);
    if (p.coverHref) {
      const bw = L.W + 2 * (L.bleed || 0);
      const bh = L.H + 2 * (L.bleed || 0);
      lines.push(`@page cover-${p.id} { margin: 0; background: url(${css(p.coverHref)}) center / ${bw}mm ${bh}mm no-repeat; }`);
      lines.push(`.kh-part-cover.part-${p.id} { page: cover-${p.id}; }`);
    }
  }
  return lines.join('\n') + '\n';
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
