// 設定の画面が読み書きする、本の設定（book.json）の中の値。
//   判型・字の大きさ・行送り・一頁の行数・一行の字数・余白（天・ノド）・書体・話の題を出すか・話の間・区切りの記号・柱・
//   作者名・章扉を出すか・絵の直後の空行
// 書くのは本のフォルダの book.json だけ。書く前の中身は book.json.bak に控える。
// 数字が判型に入らない時は書かず、何がどれだけ足りないかを返す（src/fixed.js の歯止めと同じ言葉）。
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_LAYOUT, computeLayout, runningSpec, RUNNING_KINDS } from './layout.js';
import { fitProblems, episodeBreakOf } from './fixed.js';
import { yokoMerge, yokoDescribe, yokoChoices } from './yoko/settings.js';

/** 横書きの本（writingMode が horizontal-tb）は、横書きの決め方（src/yoko/settings.js）で読み書きする */
const isYoko = (raw) => /^horizontal/i.test(raw.writingMode ?? '');

/** 判型の選び（仕上がりの横 × 縦、mm） */
export const TRIMS = [
  { id: 'a6', label: 'A6（文庫）', size: [105, 148] },
  { id: 'b6', label: 'B6', size: [128, 182] },
  { id: 'a5', label: 'A5', size: [148, 210] },
];

/** 書体の選び。入っていない書体は、後ろに並べた書体で出る */
export const FONTS = [
  { id: 'yu-mincho', label: '游明朝', value: '"Yu Mincho", "YuMincho", serif' },
  { id: 'hiragino-mincho', label: 'ヒラギノ明朝（無ければ游明朝）', value: '"Hiragino Mincho ProN", "Yu Mincho", "YuMincho", serif' },
  { id: 'yu-gothic', label: '游ゴシック', value: '"Yu Gothic", "YuGothic", sans-serif' },
];

export const BREAKS = [
  { id: 'page', label: '改頁（次の頁から）' },
  { id: 'run-in', label: '追い込み（改頁せず、区切りの記号を挟む）' },
  { id: 'recto', label: '改丁（次の奇数頁から）' },
  { id: 'verso', label: '見開きの右から（次の偶数頁から）' },
];

/** 柱（頁の下の端の見出し）に出す物。左＝奇数頁・右＝偶数頁（右綴じ） */
export const RUNNINGS = [
  { id: 'part', label: '部の名前' },
  { id: 'book', label: '書名' },
  { id: 'episode', label: '話の題' },
  { id: 'none', label: '出さない（ノンブルだけ）' },
];

const r2 = (n) => Math.round(n * 100) / 100;
const PT_MM = 25.4 / 72;
const file = (dir) => path.join(dir, 'book.json');
const readRaw = (dir) => JSON.parse(fs.readFileSync(file(dir), 'utf8'));

/** 本の設定から、画面に出す八つの値 */
function valuesOf(raw) {
  const L = { ...DEFAULT_LAYOUT, ...(raw.layout ?? {}) };
  const c = computeLayout(raw.layout ?? {});
  return {
    trim: [Number(L.trim[0]), Number(L.trim[1])],
    // 字の大きさと行送りは pt で出す（本の設定には "9pt"・倍率・mm のどれで書いてあってもよい）
    fontSize: r2(c.font / PT_MM),
    linePitch: r2(c.pitch / PT_MM),
    linesPerPage: L.linesPerPage,
    charsPerLine: L.charsPerLine,
    marginTop: L.marginTop,
    marginInner: L.marginInner,
    fontFamily: raw.fontFamily ?? '',
    showEpisodeTitles: raw.showEpisodeTitles ?? true,
    episodeBreak: episodeBreakOf(raw),
    episodeSeparator: raw.episodeSeparator ?? '＊',
    runningHead: runningSpec(raw),
    author: raw.author ?? '',
    showPartCovers: raw.showPartCovers ?? true,
    blankAfterFigure: raw.blankAfterFigure === 'keep',
    lastPageNoRunning: raw.lastPageRunning === 'none',
  };
}

const num = (v, name, { min, max, int = false }) => {
  const n = Number(v);
  if (!Number.isFinite(n) || (int && !Number.isInteger(n)) || n < min || n > max) {
    throw new Error(`${name}は ${min}〜${max} の${int ? '整数' : '数字'}で書いてください（今は「${v}」）`);
  }
  return n;
};

/** 画面から来た値を確かめて、本の設定に重ねた形を返す（書かない） */
function merge(raw, v) {
  const cur = valuesOf(raw);
  const next = { ...raw, layout: { ...(raw.layout ?? {}) } };
  const L = next.layout;
  if (v.trim !== undefined) L.trim = [num(v.trim?.[0], '判型の横', { min: 50, max: 420 }), num(v.trim?.[1], '判型の縦', { min: 50, max: 600 })];
  if (v.linesPerPage !== undefined) L.linesPerPage = num(v.linesPerPage, '一頁の行数', { min: 1, max: 80, int: true });
  if (v.charsPerLine !== undefined) L.charsPerLine = num(v.charsPerLine, '一行の字数', { min: 1, max: 120, int: true });
  if (v.marginTop !== undefined) L.marginTop = num(v.marginTop, '天の余白', { min: 0, max: 200 });
  if (v.marginInner !== undefined) L.marginInner = num(v.marginInner, 'ノドの余白', { min: 0, max: 200 });
  // 字の大きさ・行送りは、変えた時だけ pt で書く（行送りを倍率で持つ本は、字の大きさだけ変えれば行送りも付いて来る）
  const fontMoved = v.fontSize !== undefined && num(v.fontSize, '字の大きさ', { min: 4, max: 40 }) !== cur.fontSize;
  const pitchMoved = v.linePitch !== undefined && num(v.linePitch, '行送り', { min: 4, max: 120 }) !== cur.linePitch;
  if (fontMoved) L.fontSize = Number(v.fontSize) + 'pt';
  if (pitchMoved) L.lineHeight = Number(v.linePitch) + 'pt';
  {
    const c = computeLayout(L);
    if (c.pitch + 1e-6 < c.font) throw new Error('行送りが字の大きさより小さく、行が重なります。行送りを字の大きさ以上にしてください');
  }
  // 地・小口を数字で持っている本は、判型や字数を変えると食い違う。変えた時は外して、残りから出し直す
  const moved = (k) => JSON.stringify(valuesOf(next)[k]) !== JSON.stringify(cur[k]);
  if (moved('trim') || moved('charsPerLine') || moved('marginTop') || moved('fontSize')) delete L.marginBottom;
  if (moved('trim') || moved('linesPerPage') || moved('marginInner') || moved('fontSize') || moved('linePitch')) delete L.marginOuter;
  if (v.fontFamily !== undefined) {
    const f = String(v.fontFamily).trim();
    if (/[;{}<>]/.test(f)) throw new Error('書体の名前に ; { } < > は書けません');
    if (f) next.fontFamily = f; else delete next.fontFamily;
  }
  if (v.showEpisodeTitles !== undefined) next.showEpisodeTitles = !!v.showEpisodeTitles;
  if (v.episodeBreak !== undefined) {
    if (!BREAKS.some((b) => b.id === v.episodeBreak)) throw new Error('話の間の選びが分かりません');
    next.episodeBreak = v.episodeBreak;
  }
  if (v.episodeSeparator !== undefined) {
    const s = String(v.episodeSeparator).replace(/[\r\n]/g, '').trim();
    if (s) next.episodeSeparator = s; else delete next.episodeSeparator;
  }
  if (v.author !== undefined) {
    const a = String(v.author).replace(/[\r\n]+/g, '').trim();
    if (a) next.author = a; else delete next.author;
  }
  // 章扉を出すか（既定は出す。出す時は書かない）
  if (v.showPartCovers !== undefined) {
    if (v.showPartCovers) delete next.showPartCovers; else next.showPartCovers = false;
  }
  // 絵の直後の空行を残すか（既定は残さない。残さない時は書かない）
  if (v.blankAfterFigure !== undefined) {
    if (v.blankAfterFigure) next.blankAfterFigure = 'keep'; else delete next.blankAfterFigure;
  }
  // 本の最後の頁（奥付など）は柱を出さない
  if (v.lastPageNoRunning !== undefined) {
    if (v.lastPageNoRunning) next.lastPageRunning = 'none'; else delete next.lastPageRunning;
  }
  if (v.runningHead !== undefined) {
    const h = {};
    for (const k of ['left', 'right']) {
      const x = v.runningHead?.[k];
      if (!RUNNING_KINDS.includes(x)) throw new Error('柱の選びが分かりません');
      h[k] = x;
    }
    // 左右とも既定（部の名前）なら書かない。変えていなければ元の書き方のまま
    if (JSON.stringify(h) !== JSON.stringify(cur.runningHead)) {
      if (h.left === 'part' && h.right === 'part') delete next.runningHead;
      else next.runningHead = h;
    }
  }
  return next;
}

/** 画面に返す形：八つの値、道具が出した数字（地・小口・字の大きさ・行送り）、入らない時の知らせ */
function describe(raw) {
  const layout = computeLayout(raw.layout ?? {});
  return {
    values: valuesOf(raw),
    computed: {
      fontMm: r2(layout.font),
      pitchMm: r2(layout.pitch),
      marginBottom: r2(layout.bottom),
      marginOuter: r2(layout.outer),
    },
    problems: fitProblems(layout),
    vertical: !/^horizontal/i.test(raw.writingMode ?? 'vertical-rl'),
  };
}

/**
 * 一つの部の章扉を出すか（show）と、章扉の無い時の始まり方（start: verso|recto|page）を book.json に書く（巻物の一覧のチェックから）。
 * 本の既定と同じになった部は partCoverPages から外す。始まり方は既定（verso）なら書かない。book（読み込んだ本）の値も合わせる
 */
export function setPartCover(book, partId, { show, start } = {}) {
  const dir = book.configDir;
  const before = fs.readFileSync(file(dir), 'utf8');
  const raw = JSON.parse(before);
  const id = String(partId);
  if (typeof show === 'boolean') {
    const map = { ...(raw.partCoverPages ?? {}) };
    if (show === (raw.showPartCovers !== false)) delete map[id]; else map[id] = show;
    if (Object.keys(map).length) raw.partCoverPages = map; else delete raw.partCoverPages;
  }
  if (start !== undefined) {
    if (!['verso', 'recto', 'page'].includes(start)) throw new Error('始まり方が分かりません: ' + start);
    const map = { ...(raw.partStart ?? {}) };
    if (start === 'verso') delete map[id]; else map[id] = start;
    if (Object.keys(map).length) raw.partStart = map; else delete raw.partStart;
  }
  const after = JSON.stringify(raw, null, 2) + '\n';
  if (after === before) return false;
  fs.writeFileSync(file(dir) + '.bak', before);
  fs.writeFileSync(file(dir), after);
  book.partCoverPages = raw.partCoverPages;
  book.partStart = raw.partStart;
  return true;
}

export function readSettings(bookDir) {
  const raw = readRaw(bookDir);
  if (isYoko(raw)) return { title: raw.title ?? '', ...yokoDescribe(raw), choices: yokoChoices() };
  return { title: raw.title ?? '', ...describe(raw), choices: { trims: TRIMS, fonts: FONTS, breaks: BREAKS, runnings: RUNNINGS } };
}

/**
 * 値を重ねて確かめる。dry なら書かずに結果だけ返す。入らない数字（problems がある）の時も書かない。
 * @returns {{ saved: boolean, values, computed, problems }}
 */
export function applySettings(bookDir, values, { dry = false } = {}) {
  const raw = readRaw(bookDir);
  const yoko = isYoko(raw);
  const next = yoko ? yokoMerge(raw, values ?? {}) : merge(raw, values ?? {});
  const d = yoko ? yokoDescribe(next) : describe(next);
  if (dry || d.problems.length) return { saved: false, ...d };
  const before = fs.readFileSync(file(bookDir), 'utf8');
  const after = JSON.stringify(next, null, 2) + '\n';
  if (before === after) return { saved: false, same: true, ...d };
  fs.writeFileSync(file(bookDir) + '.bak', before);
  fs.writeFileSync(file(bookDir), after);
  return { saved: true, ...d };
}
