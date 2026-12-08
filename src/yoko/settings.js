// 横書きの本の設定の画面が読み書きする値（book.json）。縦書きの src/settings.js とは別の決め方：
//   一行の字数・一頁の行数は持たず、字の大きさ・行送り（倍率）・四方の余白・柱とノンブルの場所で決める。
//   ほかに段落の形（紙・電子）・揃え・章と部の番号・章の始まり・目次の深さ・書体（本文・見出し・コード）・差し色・
//   作者名・部の扉・表情の札・対談の話者の名簿（名前・左右・地の色・線の色・絵・名前の字を出すか）。
// 書くのは本のフォルダの book.json だけ。書く前の中身は book.json.bak に控える（書く所は src/settings.js が持つ）。
import { YOKO_DEFAULT_LAYOUT, FOLIO_PLACES, computeYokoLayout, yokoRunningSpec } from './layout.js';

const r2 = (n) => Math.round(n * 100) / 100;
const PT_MM = 25.4 / 72;

export const YOKO_TRIMS = [
  { id: 'a5', label: 'A5', size: [148, 210] },
  { id: 'b5', label: 'B5', size: [182, 257] },
  { id: 'b6', label: 'B6', size: [128, 182] },
  { id: 'a6', label: 'A6（文庫）', size: [105, 148] },
];
export const YOKO_FONTS = [
  { id: 'noto-serif', label: 'Noto Serif JP（明朝）', value: '"Noto Serif JP", serif' },
  { id: 'noto-sans', label: 'Noto Sans JP（ゴシック）', value: '"Noto Sans JP", sans-serif' },
  { id: 'biz-mincho', label: 'BIZ UD明朝', value: '"BIZ UDMincho", "BIZ UDPMincho", serif' },
  { id: 'biz-gothic', label: 'BIZ UDゴシック', value: '"BIZ UDGothic", "BIZ UDPGothic", sans-serif' },
  { id: 'yu-mincho', label: '游明朝', value: '"Yu Mincho", "YuMincho", serif' },
  { id: 'yu-gothic', label: '游ゴシック', value: '"Yu Gothic", "YuGothic", sans-serif' },
];
export const YOKO_CHOICES = {
  folio: [
    { id: 'bottom-outer', label: '下の小口（外側の端）' },
    { id: 'bottom-center', label: '下の真ん中' },
    { id: 'top-outer', label: '上の小口' },
    { id: 'none', label: '出さない' },
  ],
  runnings: [
    { id: 'book', label: '書名' },
    { id: 'part', label: '部の名前' },
    { id: 'episode', label: '章の題' },
    { id: 'none', label: '出さない（ノンブルだけ）' },
  ],
  paragraph: [
    { id: 'spaced', label: '段落の間を空け、字下げしない' },
    { id: 'indent', label: '段落の間を詰め、字下げは原稿の行頭の空白のまま' },
    { id: 'indent-fill', label: '段落の間を詰め、字下げの無い地の文の行にだけ一字足す（会話の行には足さない）' },
    { id: 'indent-auto', label: '段落の間を詰め、段落の頭を一字下げる（空白で始まる段落はそのまま）' },
  ],
  epubParagraph: [
    { id: '', label: '紙と同じ' },
    { id: 'spaced', label: '段落の間を空ける（字下げはそのまま）' },
    { id: 'indent', label: '間を詰めて一字下げる' },
    { id: 'flush', label: '間を詰めて字下げしない' },
  ],
  textAlign: [
    { id: 'justify', label: '両端揃え' },
    { id: 'left', label: '左揃え（欧文の語の前で字の間が空かない）' },
  ],
  chapterStart: [
    { id: 'page', label: '次の頁から' },
    { id: 'recto', label: '右の頁（奇数頁）から' },
  ],
  tocDepth: [
    { id: 1, label: '章まで' },
    { id: 2, label: '章の中の節まで' },
  ],
  side: [
    { id: 'left', label: '左' },
    { id: 'right', label: '右' },
  ],
};

const DEF = {
  paragraph: 'spaced', epubParagraph: '', textAlign: 'justify', chapterStart: 'page', tocDepth: 1, folio: 'bottom-outer',
  chapterLabel: '', partLabel: '', fontFamily: '', headingFontFamily: '', codeFontFamily: '', accentColor: '', author: '',
};

const num = (v, name, { min, max }) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name}は ${min}〜${max} の数字で書いてください（今は「${v}」）`);
  return n;
};
const color = (v, name) => {
  const s = String(v ?? '').trim();
  if (s && !/^#[0-9a-f]{3,8}$/i.test(s)) throw new Error(`${name}は #5b8a9c のような色の番号で書いてください（今は「${s}」）`);
  return s;
};
// 書体の名前は CSS にそのまま入るので ; { } < > を断る。番号の欄（{n} を使う）は < > だけ
const plain = (v, name, { label = false } = {}) => {
  const s = String(v ?? '').replace(/[\r\n]+/g, '').trim();
  if (label ? /[<>]/.test(s) : /[;{}<>]/.test(s)) throw new Error(`${name}に ${label ? '< >' : '; { } < >'} は書けません`);
  return s;
};
const pick = (list, v, name) => {
  if (!list.some((x) => x.id === v)) throw new Error(`${name}の選びが分かりません`);
  return v;
};

/** 画面に出す値 */
export function yokoValuesOf(raw) {
  const L = { ...YOKO_DEFAULT_LAYOUT, ...(raw.layout ?? {}) };
  const c = computeYokoLayout(raw.layout ?? {});
  return {
    trim: [Number(L.trim[0]), Number(L.trim[1])],
    fontSize: r2(c.font / PT_MM),
    lineHeight: r2(c.lineRatio),
    marginTop: r2(c.top), marginBottom: r2(c.bottom), marginInner: r2(c.inner), marginOuter: r2(c.outer),
    folio: FOLIO_PLACES.includes(raw.folio) ? raw.folio : DEF.folio,
    runningHead: yokoRunningSpec(raw),
    paragraph: raw.paragraph ?? DEF.paragraph,
    epubParagraph: raw.epubParagraph ?? DEF.epubParagraph,
    textAlign: raw.textAlign ?? DEF.textAlign,
    chapterStart: raw.chapterStart ?? DEF.chapterStart,
    tocDepth: raw.tocDepth ?? DEF.tocDepth,
    chapterLabel: raw.chapterLabel ?? '',
    partLabel: raw.partLabel ?? '',
    fontFamily: raw.fontFamily ?? '',
    headingFontFamily: raw.headingFontFamily ?? '',
    codeFontFamily: raw.codeFontFamily ?? '',
    accentColor: raw.accentColor ?? '',
    author: raw.author ?? '',
    showPartCovers: raw.showPartCovers ?? true,
    speakerFaces: raw.speakerFaces ?? true,
    speakers: (Array.isArray(raw.speakers) ? raw.speakers : []).filter((s) => s && typeof s.name === 'string').map((s) => ({
      name: s.name, side: s.side === 'right' ? 'right' : 'left', color: s.color ?? '', accent: s.accent ?? '', icon: s.icon ?? '',
      label: s.label !== false, faces: s.faces && typeof s.faces === 'object' ? Object.keys(s.faces) : [],
    })),
  };
}

/** 既定と同じなら消し、違えば書く */
const setOr = (obj, key, value, def) => { if (value === def || value === '' || value == null) delete obj[key]; else obj[key] = value; };

/** 画面から来た値を確かめて、本の設定に重ねた形を返す（書かない） */
export function yokoMerge(raw, v) {
  const cur = yokoValuesOf(raw);
  const next = { ...raw, layout: { ...(raw.layout ?? {}) } };
  const L = next.layout;
  if (v.trim !== undefined) L.trim = [num(v.trim?.[0], '判型の横', { min: 50, max: 420 }), num(v.trim?.[1], '判型の縦', { min: 50, max: 600 })];
  if (v.fontSize !== undefined && num(v.fontSize, '字の大きさ', { min: 5, max: 30 }) !== cur.fontSize) L.fontSize = Number(v.fontSize) + 'pt';
  if (v.lineHeight !== undefined && num(v.lineHeight, '行送り', { min: 1, max: 3 }) !== cur.lineHeight) L.lineHeight = Number(v.lineHeight);
  for (const [k, name] of [['marginTop', '天の余白'], ['marginBottom', '地の余白'], ['marginInner', 'ノドの余白'], ['marginOuter', '小口の余白']]) {
    if (v[k] !== undefined && num(v[k], name, { min: 0, max: 100 }) !== cur[k]) L[k] = Number(v[k]);
  }
  if (v.folio !== undefined) setOr(next, 'folio', pick(YOKO_CHOICES.folio, v.folio, '柱とノンブルの場所'), DEF.folio);
  if (v.runningHead !== undefined) {
    const h = {};
    for (const k of ['left', 'right']) h[k] = pick(YOKO_CHOICES.runnings, v.runningHead?.[k], '柱');
    if (JSON.stringify(h) !== JSON.stringify(cur.runningHead)) {
      if (h.left === 'book' && h.right === 'episode') delete next.runningHead; else next.runningHead = h;
    }
  }
  if (v.paragraph !== undefined) setOr(next, 'paragraph', pick(YOKO_CHOICES.paragraph, v.paragraph, '段落の形'), null);
  if (v.epubParagraph !== undefined) setOr(next, 'epubParagraph', pick(YOKO_CHOICES.epubParagraph, v.epubParagraph, '電子の段落の形'), DEF.epubParagraph);
  if (v.textAlign !== undefined) setOr(next, 'textAlign', pick(YOKO_CHOICES.textAlign, v.textAlign, '揃え'), DEF.textAlign);
  if (v.chapterStart !== undefined) setOr(next, 'chapterStart', pick(YOKO_CHOICES.chapterStart, v.chapterStart, '章の始まり'), DEF.chapterStart);
  if (v.tocDepth !== undefined) setOr(next, 'tocDepth', pick(YOKO_CHOICES.tocDepth, Number(v.tocDepth), '目次の深さ'), DEF.tocDepth);
  for (const [k, name] of [['chapterLabel', '章の番号'], ['partLabel', '部の番号']]) {
    if (v[k] === undefined) continue;
    const s = plain(v[k], name, { label: true });
    if (s && !s.includes('{n}')) throw new Error(`${name}には、番号の入る所に {n} を書いてください（例：第{n}章）`);
    setOr(next, k, s, '');
  }
  for (const [k, name] of [['fontFamily', '本文の書体'], ['headingFontFamily', '見出しの書体'], ['codeFontFamily', 'コードの書体']]) {
    if (v[k] !== undefined) setOr(next, k, plain(v[k], name), '');
  }
  if (v.accentColor !== undefined) setOr(next, 'accentColor', color(v.accentColor, '差し色'), '');
  if (v.author !== undefined) setOr(next, 'author', String(v.author).replace(/[\r\n]+/g, '').trim(), '');
  if (v.showPartCovers !== undefined) { if (v.showPartCovers) delete next.showPartCovers; else next.showPartCovers = false; }
  if (v.speakerFaces !== undefined) { if (v.speakerFaces) delete next.speakerFaces; else next.speakerFaces = false; }
  if (v.speakers !== undefined) {
    if (!Array.isArray(v.speakers)) throw new Error('話者の名簿の形が分かりません');
    const old = new Map((Array.isArray(raw.speakers) ? raw.speakers : []).map((s) => [s?.name, s]));
    const seen = new Set();
    const list = [];
    for (const s of v.speakers) {
      const name = String(s?.name ?? '').replace(/[\r\n]+/g, '').trim();
      if (!name) continue; // 名前の空の行は捨てる
      if (seen.has(name)) throw new Error(`話者の名前が重なっています：${name}`);
      seen.add(name);
      const icon = String(s.icon ?? '').trim().replace(/\\/g, '/');
      if (icon && (icon.includes('..') || /^[a-z]+:|^\//i.test(icon))) throw new Error(`話者の絵は、本のフォルダの中の道筋で書いてください：${icon}`);
      // 画面で触らない項目（表情の絵 faces など）は、元の名前の行から引き継ぐ
      const base = { ...(old.get(String(s.orig ?? name)) ?? {}) };
      const e = { ...base, name };
      setOr(e, 'side', pick(YOKO_CHOICES.side, s.side ?? 'left', '話者の左右'), 'left');
      setOr(e, 'color', color(s.color, `${name}の地の色`), '');
      setOr(e, 'accent', color(s.accent, `${name}の線の色`), '');
      setOr(e, 'icon', icon, '');
      if (s.label === false) e.label = false; else delete e.label;
      list.push(e);
    }
    if (list.length) next.speakers = list; else delete next.speakers;
  }
  return next;
}

/** 画面に返す形 */
export function yokoDescribe(raw) {
  const c = computeYokoLayout(raw.layout ?? {});
  return {
    values: yokoValuesOf(raw),
    computed: {
      fontMm: r2(c.font), pitchMm: r2(c.pitch),
      bodyWidth: r2(c.bodyWidth), bodyHeight: r2(c.bodyHeight),
      charsPerLine: c.charsPerLine, linesPerPage: c.linesPerPage,
    },
    // 版面が狭すぎる時だけ書かない（行数・字数は決めない）
    problems: c.warnings,
    vertical: false,
    yoko: true,
  };
}

export const yokoChoices = () => ({ trims: YOKO_TRIMS, fonts: YOKO_FONTS, ...YOKO_CHOICES });
