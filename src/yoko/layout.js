// 横書きの本の版面：本の設定の数字から、@page の CSS を作る。
// 縦書きと違い、一行の字数・一頁の行数は持たない（分数・表・コードで行の高さが変わるので当てにできない）。
// 決めるのは、字の大きさ・行送り・周りの余白（天・地・ノド・小口）だけで、折り返しと頁の切れ目はブラウザに任せる。
// 綴じは左（横書きの本の普通）：奇数頁が右の頁で、ノドはその左。
import { toMm } from '../layout.js';

const r = (n) => Math.round(n * 1000) / 1000;

export const YOKO_DEFAULT_LAYOUT = {
  trim: [148, 210],
  bleed: 3,
  // 見本の六冊のうち技術書・対談の五冊の数字（A5・10pt・行送り 1.7・天地 18mm・左右 15mm）。ノドは綴じる分だけ 1mm 足した（仮）
  fontSize: '10pt',
  lineHeight: 1.7, // 倍率（数字）か、行送りの長さ（"17pt" など）
  marginTop: 18,
  marginBottom: 18,
  marginInner: 16,
  marginOuter: 15,
  runningFontSize: '7.5pt',
  runningBottom: 9, // 仕上がりの下端から、柱とノンブルの字の下端まで（上に置く時は上端から字の上端まで）
};

/** 柱・ノンブルの置き場所（本の設定 folio）。既定は下の小口 */
export const FOLIO_PLACES = ['bottom-outer', 'bottom-center', 'top-outer', 'none'];

export function computeYokoLayout(input = {}) {
  const L = { ...YOKO_DEFAULT_LAYOUT, ...input };
  const [W, H] = L.trim;
  const font = toMm(L.fontSize);
  const pitch = typeof L.lineHeight === 'number' ? font * L.lineHeight : toMm(L.lineHeight);
  const top = toMm(L.marginTop);
  const bottom = toMm(L.marginBottom);
  const inner = toMm(L.marginInner);
  const outer = toMm(L.marginOuter);
  const warnings = [];
  const bodyWidth = W - inner - outer;
  const bodyHeight = H - top - bottom;
  if (bodyWidth < font * 10) warnings.push(`版面の幅が狭すぎます（${r(bodyWidth)}mm。字の 10 字ぶん ${r(font * 10)}mm より狭い）`);
  if (bodyHeight < pitch * 5) warnings.push(`版面の高さが低すぎます（${r(bodyHeight)}mm。5 行ぶん ${r(pitch * 5)}mm より低い）`);
  return {
    W, H,
    bleed: L.bleed ?? 0,
    cropMarks: !!L.cropMarks,
    font, pitch,
    lineRatio: pitch / font,
    top, bottom, inner, outer,
    bodyWidth, bodyHeight,
    // 縦書きの欄と同じ名前で、目安だけ（一行の全角の字数・一頁の行数。本の設定には持たない）
    charsPerLine: Math.floor(bodyWidth / font + 1e-6),
    linesPerPage: Math.floor((bodyHeight - font) / pitch + 1 + 1e-6),
    runningFont: toMm(L.runningFontSize),
    runningBottom: toMm(L.runningBottom),
    warnings,
  };
}

/** 本の設定から CSS の変数：書体（fontFamily 本文・headingFontFamily 見出し・codeFontFamily コード）と差し色（accentColor） */
function rootVars(book) {
  const v = [];
  if (book.fontFamily) v.push(`--kh-font-family: ${book.fontFamily};`);
  if (book.headingFontFamily) v.push(`--kh-heading-font-family: ${book.headingFontFamily};`);
  if (book.codeFontFamily) v.push(`--kh-code-font-family: ${book.codeFontFamily};`);
  if (book.accentColor && /^#[0-9a-f]{3,8}$|^[a-z]+$/i.test(book.accentColor)) v.push(`--kh-accent: ${book.accentColor};`);
  return v.length ? ` ${v.join(' ')}` : '';
}

const css = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`;

/**
 * 柱に何を出すか。本の設定 runningHead: { "left": …, "right": … }（左綴じなので left＝偶数頁・right＝奇数頁）
 *   "book": 書名 / "part": 部の名前 / "episode": 章の題（既定。右の頁）/ "none": 出さない（ノンブルだけ）
 * 既定は、左の頁に書名、右の頁に章の題
 */
export function yokoRunningSpec(book = {}) {
  const v = book.runningHead ?? {};
  const ok = (x, d) => (['book', 'part', 'episode', 'none'].includes(x) ? x : d);
  return { left: ok(v.left, 'book'), right: ok(v.right, 'episode') };
}

/**
 * 紙（PDF）用の CSS。@page の数字・柱とノンブル・章の名前の頁。
 * parts: 部の一覧（id・title・running）。章の頁は名前 yk-<部id> の頁（部ごとに柱の部の名前が変わる）
 */
export function yokoPrintCss(L, parts, book, extra = {}) {
  const lines = [];
  const fam = rootVars(book);
  lines.push(`:root { --kh-font-size: ${r(L.font)}mm; --kh-line-height: ${r(L.lineRatio)};${fam} }`);
  lines.push('@page {');
  lines.push(`  size: ${L.W}mm ${L.H}mm;`);
  if (L.bleed) lines.push(`  bleed: ${L.bleed}mm;`);
  if (L.cropMarks) lines.push('  marks: crop cross;');
  lines.push(`  margin-top: ${r(L.top)}mm; margin-bottom: ${r(L.bottom)}mm;`);
  lines.push('}');
  // 左綴じ：右の頁（奇数頁）は左がノド、左の頁（偶数頁）は右がノド
  lines.push(`@page :right { margin-left: ${r(L.inner)}mm; margin-right: ${r(L.outer)}mm; }`);
  lines.push(`@page :left  { margin-left: ${r(L.outer)}mm; margin-right: ${r(L.inner)}mm; }`);

  const place = FOLIO_PLACES.includes(book.folio) ? book.folio : 'bottom-outer';
  const sep = book.runningSeparator ?? '　';
  const spec = yokoRunningSpec(book);
  const family = book.fontFamily ? ` font-family: ${book.fontFamily};` : '';
  const ofKind = (kind, p) => ({
    book: css(book.title ?? ''),
    part: css(p?.running ?? p?.title ?? ''),
    episode: 'string(kh-chapter)',
    none: '',
  })[kind];
  // 余白箱：下に置く時は地の全高、上に置く時は天の全高。字の下端（上端）を仕上がりの端から runningBottom に置く
  const vpad = place.startsWith('top')
    ? `vertical-align: top; padding-top: ${r(Math.max(0, L.runningBottom))}mm;`
    : `vertical-align: top; padding-top: ${r(Math.max(0, L.bottom - L.runningBottom - L.runningFont))}mm;`;
  const box = `font-size: ${r(L.runningFont)}mm; line-height: 1; ${vpad}${family}`;
  const edge = place.startsWith('top') ? 'top' : 'bottom';
  const pageRule = (name, p, folioOnly) => {
    if (place === 'none') return;
    const l = folioOnly ? '' : ofKind(spec.left, p);
    const rr = folioOnly ? '' : ofKind(spec.right, p);
    if (place === 'bottom-center') {
      lines.push(`@page ${name}:left { @bottom-center { content: counter(page); ${box} text-align: center; } }`);
      lines.push(`@page ${name}:right { @bottom-center { content: counter(page); ${box} text-align: center; } }`);
      return;
    }
    // 小口側に「ノンブル　柱」（左の頁）・「柱　ノンブル」（右の頁）。ノンブルが外側の端
    lines.push(`@page ${name}:left { @${edge}-left { content: counter(page)${l ? ` ${css(sep)} ${l}` : ''}; ${box} text-align: left; } }`);
    lines.push(`@page ${name}:right { @${edge}-right { content: ${rr ? `${rr} ${css(sep)} ` : ''}counter(page); ${box} text-align: right; } }`);
  };
  for (const p of parts) {
    lines.push(`html.yk-part-${p.id}:not(.yk-colophon) { page: yk-${p.id}; }`);
    pageRule(`yk-${p.id}`, p, false);
    // 章の最初の頁（その HTML の最初の頁）：柱は出さず、ノンブルだけ（章の題が頁の頭にあるので）
    pageRule(`yk-${p.id}:nth(1)`, p, true);
  }
  // 奥付など：ノンブルだけ
  pageRule('yk-front', null, true);

  const bg = (href, size) => {
    // 頁の背景に、塗り足しまで縦横比を保って敷く
    return `background-image: url(${css(href)}); background-size: cover; background-position: center; background-repeat: no-repeat;${size ? '' : ''}`;
  };
  if (extra.title) lines.push(`@page yk-title-image { ${bg(extra.title.href, extra.title.size)} }`);
  for (const p of parts) if (p.coverHref) lines.push(`@page yk-cover-${p.id} { ${bg(p.coverHref, p.coverSize)} }`);
  return lines.join('\n') + '\n';
}

/** 電子（EPUB）用の CSS。数字は字の大きさ・行送りだけ（頁の大きさは読むアプリが決める） */
export function yokoEpubCss(L, book) {
  const fam = rootVars(book);
  let s = `:root { --kh-line-height: ${r(L.lineRatio)};${fam} }\n`;
  // 電子だけ段落の形を変える（本の設定 epubParagraph。紙は詰めて、電子は段落の間を空ける、など）
  //   "spaced": 段落の間を空ける（字下げはそのまま）／"indent": 間を詰めて一字下げ／"flush": 間を詰めて字下げなし
  const ep = book.epubParagraph;
  // （電子書籍アプリの古い作りでも効くよう、:not() に入れ子を書かず、吹き出し・囲みの中は後ろで戻す）
  const sel = 'html body p';
  if (ep === 'spaced') s += `${sel} { margin: 0.6em 0; }\n`;
  else if (ep === 'indent') s += `${sel} { margin: 0; text-indent: 1em; }\n${sel}.kh-lead-sp { text-indent: 0; }\n`;
  else if (ep === 'flush') s += `${sel} { margin: 0; text-indent: 0; }\n`;
  if (['spaced', 'indent', 'flush'].includes(ep)) s += 'html body .kh-speech p, html body .kh-callout p { margin: 0; text-indent: 0; }\n';
  return s;
}
