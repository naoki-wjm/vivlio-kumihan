// 縦書きの段落の折り返し。ブラウザを使わず、原稿の一段落と一行の字数から「行の並び」を出す。
// 純粋な計算なので、Node（紙面の HTML を作る src/fixed.js）でもブラウザ（巻物）でもそのまま使える。
//
// 決まり（持ち主の言葉から。これ以上は足さない）：
//   1. 升目きっちり：一行は決めた字数の升。全角の字は一升、二つ続きの「！？」（縦中横）も一升。
//      字間は伸び縮みさせない。ルビは升を動かさない（読みが親字より長くても前後へはみ出すだけ）。
//   2. 句読点（、。）と閉じ括弧（」』）など）は、行に入りきらない時、行末に一字だけぶら下げる。
//   3. 「？」「！」はぶら下げない。二つ続き（「。」」など）の二つ目は次の行の頭になる（書き手が言い回しで避ける）。
//   4. ルビの付いた熟語は割らず、入りきらなければ次の行へ送る。その行は短いまま（両端揃えにして隠さない）。
//   5. 続いたダッシュ（——）は割らず、入りきらなければ一続きで次の行へ送る（4 と同じく、その行は短いまま。2026-12-08 わーさん【おけ】）。
// それ以外は道具が調整しない（追い出し・字間の調整はしない）。
//
// 字に付ける印（升は親字の数だけ。印の記号は升を取らない）：
//   傍点・傍線（青空文庫式の注記）: …字［＃「字」に傍点］、［＃傍点］…［＃傍点終わり］ → トークンの em（傍点の形）・line（傍線の形）
//   縦中横（注記）: …Ｒ18［＃「18」は縦中横］、［＃縦中横］…［＃縦中横終わり］ → その字をまとめて一升の tcy
//   太字・斜体（注記）: ［＃「…」は太字］［＃「…」は斜体］と範囲の形 → bold・italic
//   太字・斜体（Markdown）: *斜体* **太字** ***両方*** → italic・bold。記号は消える。一段落の中だけ。
//     空白（全角の空白も。行の端も空白とみなす）に向いた側の「*」は、その側では開け閉めしない。対にならない「*」は字のまま。
//     _斜体_ は拾わない
//   見出しの注記（行の途中の物）: ［＃「…」は中見出し］ → hd（電子とブラウザ任せの紙で字を大きくするだけ。
//     行まるごとの見出しは、自前の折り返しでは src/fixed.js が見出しの行として組む）

const HAN = '\\p{Script=Han}々〆〇ヶヵ';
const RUBY_RE = new RegExp(`[|｜]([^|｜《》\\n]+)《([^》\\n]*)》|([${HAN}]+)《([^》\\n]*)》`, 'gu');
// ルビ・注記・「*」の並びを一度に拾う（群 1〜4 はルビ、5 は注記の中身）
const SCAN_RE = new RegExp(`${RUBY_RE.source}|［＃([^］\\n]*)］|\\*+`, 'gu');
const MARKS_RE = /(?<![！？!?])[！？!?]{2}(?![！？!?])/gu;
const PAGE_BREAK = '\u0000';
const VS_RE = /^[︀-️]$/u;

// 半角の字（英数字・記号・半角の空白）。縦書きでは横に寝て並び、升の半分を取る
const HALF_RE = /^[ -~]$/;
/** 一字が取る升の数（全角は 1、半角は 0.5） */
export const charWidth = (c) => (HALF_RE.test(c) ? 0.5 : 1);
const isHalf = (t) => !t.ruby && !t.tcy && HALF_RE.test(t.text);
const isHalfWord = (t) => isHalf(t) && t.text !== ' ';
// 続いたダッシュ（——）は行の境で割らない（決まり 5）。ルビ・縦中横の付いた物は数えない
const DASHES = new Set(['—', '―', '─']);
const isDash = (t) => !t.ruby && !t.tcy && DASHES.has(t.text);

// ぶら下げてよい字（句読点と閉じ括弧）
export const HANG = new Set([...'、。，．」』）】〕〉》］｝”’']);

// 傍点（em の値は印の形の名前。CSS は themes/common.css の .kh-bt-<形>）と傍線（line の値は text-decoration-style）
export const BOUTEN = {
  傍点: 'sesame', 白ゴマ傍点: 'open-sesame', 丸傍点: 'circle', 黒丸傍点: 'circle', 白丸傍点: 'open-circle',
  二重丸傍点: 'double-circle', 蛇の目傍点: 'open-double-circle',
  黒三角傍点: 'triangle', 白三角傍点: 'open-triangle', ばつ傍点: 'cross',
};
export const BOSEN = { 傍線: 'solid', 二重傍線: 'double', 鎖線: 'dotted', 破線: 'dashed', 波線: 'wavy' };
const HEADING = { 大見出し: 'large', 中見出し: 'medium', 小見出し: 'small' };

/** 注記の名前（「…」に／は の後ろ、または範囲の形の名前）が、字に付ける印なら { key, value } */
function markOf(name) {
  if (BOUTEN[name]) return { key: 'em', value: BOUTEN[name] };
  if (BOSEN[name]) return { key: 'line', value: BOSEN[name] };
  if (name === '縦中横') return { key: 'tcy', value: true };
  if (name === '太字') return { key: 'bold', value: true };
  if (name === '斜体') return { key: 'italic', value: true };
  if (HEADING[name]) return { key: 'hd', value: HEADING[name] };
  return null;
}

// 字を比べる形：縦中横の「!?」は元の「！？」と同じに、字の形を選ぶ見えない字は無いものとして
const plain = (s) => s.replace(/[︀-️]/gu, '').replace(/！/g, '!').replace(/？/g, '?');
// 縦中横の中の全角の英数字は半角に（全角のまま横に並べると一升に入らない）
const toHalf = (s) => s.replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

const FLAGS = ['em', 'line', 'bold', 'italic', 'hd'];
function copyFlags(from, to) {
  for (const k of FLAGS) if (from[k]) to[k] = from[k];
  return to;
}

/**
 * 一行ぶんの原稿（段落）を、組みの単位（トークン）に分ける。
 * トークン: { text: 紙面に出る字, width: 升の数, ruby?: { base, rt }, tcy?: true,
 *            em?: 傍点の形, line?: 傍線の形, bold?: true, italic?: true, hd?: 見出しの段 }
 * ［＃改ページ］は text が PAGE_BREAK のトークンになる。
 * opts.keepNotes: 印にならなかった注記（改ページ・知らない注記）を、一つの { note: 中身, text: 注記まるごと, width } のトークンで返す
 *   （電子の HTML を作る src/ruby.js 用。既定は今まで通り、改ページは PAGE_BREAK、それ以外は字のまま）
 * opts.warn(kind, detail): 拾えなかった物の知らせ（empty-ruby・note-target-missing・note-unclosed）
 */
export function tokenize(line, { combineMarks = false, keepNotes = false, warn = () => {} } = {}) {
  const toks = resolveNotes(resolveStars(scan(line, combineMarks, warn)), warn);
  const out = [];
  for (const t of toks) {
    if (t.note === undefined || keepNotes) { out.push(t); continue; }
    if (t.note === '改ページ' || t.note === '改頁') { out.push({ text: PAGE_BREAK, width: 0 }); continue; }
    // 知らない注記は、今まで通り字として組む
    for (const c of t.text) out.push(copyFlags(t, { text: c, width: charWidth(c) }));
  }
  return out;
}

/** 原稿の一行を、字・ルビ・縦中横（二つ続きの！？）・注記・「*」の並びの、印を付ける前のトークンにする */
function scan(line, combineMarks, warn) {
  const tokens = [];
  const pushText = (s) => {
    const parts = [];
    let last = 0;
    if (combineMarks) {
      for (const m of s.matchAll(MARKS_RE)) {
        parts.push([s.slice(last, m.index), false], [m[0], true]);
        last = m.index + m[0].length;
      }
    }
    parts.push([s.slice(last), false]);
    for (const [t, tcy] of parts) {
      if (tcy) tokens.push({ text: t.replace(/！/g, '!').replace(/？/g, '?'), width: 1, tcy: true });
      else for (const c of t) {
        // 字の形を選ぶだけの見えない字（異体字セレクタ）は升を取らない。前の字に付ける
        const prev = tokens.at(-1);
        if (VS_RE.test(c) && prev && !prev.ruby && !prev.tcy && prev.note === undefined && prev.star === undefined && prev.text !== PAGE_BREAK) prev.text += c;
        else tokens.push({ text: c, width: c === PAGE_BREAK ? 0 : charWidth(c) });
      }
    }
  };
  let last = 0;
  for (const m of line.matchAll(SCAN_RE)) {
    pushText(line.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[5] !== undefined) {
      tokens.push({ note: m[5], text: m[0], width: [...m[0]].length });
      continue;
    }
    if (m[0][0] === '*') {
      tokens.push({ star: m[0].length, text: m[0], width: m[0].length });
      continue;
    }
    const base = m[1] ?? m[3];
    const rt = m[2] ?? m[4];
    if (!rt) {
      warn('empty-ruby', m[0]);
      pushText(base);
    } else tokens.push({ text: base, width: [...base].length, ruby: { base, rt } });
  }
  pushText(line.slice(last));
  return tokens;
}

const BREAK_NOTES = new Set(['改ページ', '改頁', '改丁', '改見開き']);
// 「*」の隣が空白か（行の端・改ページも空白とみなす）
const isSpace = (t) => !t || t.text === PAGE_BREAK || BREAK_NOTES.has(t.note) ||(t.star === undefined && t.note === undefined && !t.ruby && !t.tcy && /^[\s　]+$/u.test(t.text));

/**
 * Markdown の強調（*斜体* **太字** ***両方***）。CommonMark の組み方を、和文向けに縮めた物：
 *   - 「*」の並び（三つまで）は、後ろが空白でなければ開け、前が空白でなければ閉じられる（約物の決まりは使わない。「*「台詞」*」も組む）
 *   - 閉じは、開けの中でいちばん近い物と組む。両方が二つ以上なら二つ（太字）、そうでなければ一つ（斜体）ずつ使う
 *   - 組めなかった「*」は字のまま
 */
function resolveStars(raw) {
  let stack = [];
  raw.forEach((t, i) => {
    // 改ページ類の注記は段落の切れ目（紙の自前の折り返しは、そこで行を分けてから折る）。またいで組まない
    if (BREAK_NOTES.has(t.note) || t.text === PAGE_BREAK) { stack = []; return; }
    if (t.star === undefined) return;
    t.left = t.star;
    if (t.star > 3) return; // 四つ以上の並び（区切りの線など）は字のまま
    t.canOpen = !isSpace(raw[i + 1]);
    t.canClose = !isSpace(raw[i - 1]);
    if (t.canClose) {
      let k = stack.length - 1;
      while (t.left > 0 && k >= 0) {
        const oi = stack[k];
        const o = raw[oi];
        // CommonMark の「三の決まり」：どちらかが開け閉め両方できる時、二つの並びの長さの和が 3 の倍数なら組まない
        //（「**太字の中に*斜体*が入る**」の一つ目の * を、** の閉じにしない）
        if ((o.canClose || t.canOpen) && (o.star + t.star) % 3 === 0 && !(o.star % 3 === 0 && t.star % 3 === 0)) { k--; continue; }
        const n = t.left >= 2 && o.left >= 2 ? 2 : 1;
        for (let j = oi + 1; j < i; j++) raw[j][n === 2 ? 'bold' : 'italic'] = true;
        o.left -= n;
        t.left -= n;
        // 組んだ開けより上（内側）に残った開けは、もう組めない
        stack.length = o.left > 0 ? k + 1 : k;
        k = stack.length - 1;
      }
    }
    if (t.left > 0 && t.canOpen) stack.push(i);
  });
  // 使った「*」は消え、残った「*」は一字ずつの字になる
  const out = [];
  for (const t of raw) {
    if (t.star === undefined) { out.push(t); continue; }
    for (let k = 0; k < t.left; k++) out.push(copyFlags(t, { text: '*', width: charWidth('*') }));
  }
  return out;
}

/** toks[end] の直前の字の並びが target と同じなら、その始まりの位置（トークンの境目で一致する時だけ）。無ければ -1 */
function findBefore(toks, end, target) {
  const want = plain(target);
  let acc = '';
  let j = end;
  while (j > 0 && acc.length < want.length) {
    const t = toks[j - 1];
    if (t.note !== undefined || t.text === PAGE_BREAK) return -1;
    acc = plain(t.ruby ? t.ruby.base : t.text) + acc;
    j--;
  }
  return acc === want ? j : -1;
}

/** 印を toks[from..to) に付ける。縦中横は、その字をまとめて一升のトークンにする（ルビの字は縦中横にしない） */
function applyMark(toks, from, to, mark) {
  if (mark.key !== 'tcy') {
    for (let j = from; j < to; j++) toks[j][mark.key] = mark.value;
    return true;
  }
  const seg = toks.slice(from, to);
  if (!seg.length || seg.some((t) => t.ruby || t.text === PAGE_BREAK || t.note !== undefined)) return false;
  const one = copyFlags(seg[0], { text: toHalf(seg.map((t) => t.text).join('')), width: 1, tcy: true });
  toks.splice(from, to - from, one);
  return true;
}

/**
 * 字に付ける注記を読む。前の字を指す形（…字［＃「字」に傍点］）と、範囲の形（［＃傍点］…［＃傍点終わり］）。
 * 読めた注記はトークンから消える。印の名前を知っていても、指す字が直前に無い・範囲が閉じない注記は、知らせて字のまま残す
 */
function resolveNotes(toks, warn) {
  const open = []; // 範囲の形の開き: { name, at }
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.note === undefined) continue;
    const ref = t.note.match(/^「(.+)」(?:に|は)(.+)$/u);
    if (ref) {
      const mark = markOf(ref[2]);
      if (!mark) continue;
      const from = findBefore(toks, i, ref[1]);
      if (from < 0 || !applyMark(toks, from, i, mark)) { t.failed = true; warn('note-target-missing', t.text); continue; }
      // 縦中横は字をまとめたので、注記の位置が前へずれている
      const at = toks.indexOf(t);
      toks.splice(at, 1);
      i = at - 1;
      continue;
    }
    const end = t.note.match(/^(.+)終わり$/u);
    if (end && markOf(end[1])) {
      const k = open.findLastIndex((o) => o.name === end[1]);
      if (k < 0) { t.failed = true; warn('note-unclosed', t.text); continue; }
      const [o] = open.splice(k, 1);
      const startAt = toks.indexOf(o.tok);
      const mark = markOf(end[1]);
      if (!applyMark(toks, startAt + 1, i, mark)) { t.failed = o.tok.failed = true; warn('note-target-missing', `${o.tok.text}…${t.text}`); continue; }
      const endAt = toks.indexOf(t);
      toks.splice(endAt, 1);
      toks.splice(startAt, 1);
      i = endAt - 2;
      continue;
    }
    if (markOf(t.note)) open.push({ name: t.note, tok: t });
  }
  for (const o of open) { o.tok.failed = true; warn('note-unclosed', o.tok.text); }
  return toks;
}

/**
 * 段落を行に折る。
 * @param {string} line 原稿の一段落（青空文庫式のルビ・注記・［＃改ページ］・Markdown の * と **・字下げの全角空白を含む）
 * @param {number} charsPerLine 一行の字数
 * @param {{ combineMarks?: boolean }} [opts] 二つ続きの「！？」を一升にするか（本の設定のまま渡す）
 * @returns {{ text: string, tokens: object[], hang: boolean, pageBreakAfter: boolean }[]}
 *   行の並び。text は紙面に出る字（ルビの読み・印の記号は含まない）。hang: 行末の一字がぶら下がっている
 */
export function breakParagraph(line, charsPerLine, opts = {}) {
  return breakTokens(tokenize(line, opts), charsPerLine);
}

/**
 * 組みの単位（トークン）の並びを行に折る。巻物のように、原稿の字ではなく紙面の要素からトークンを作る側も使う。
 * トークン: { text, width, ruby?, tcy? }（それ以外の項目はそのまま行に写る）
 */
export function breakTokens(tokens, charsPerLine) {
  const lines = [];
  let cur = [];
  let used = 0;
  const flush = (hang = false, pageBreakAfter = false) => {
    lines.push({ text: cur.map((t) => t.text).join(''), tokens: cur, hang, pageBreakAfter });
    cur = [];
    used = 0;
  };
  for (const t of tokens) {
    if (t.text === PAGE_BREAK) {
      if (cur.length) flush(false, true);
      else if (lines.length) lines.at(-1).pageBreakAfter = true;
      continue;
    }
    if (used + t.width <= charsPerLine || !cur.length) {
      cur.push(t);
      used += t.width;
      continue;
    }
    // 入りきらない。句読点・閉じ括弧なら、この行の末にぶら下げる（一字だけ）
    // （半角の字が混じると升が半端になる。全角の一字ぶんの空きが無ければ「入りきらない」）
    if (!t.ruby && !t.tcy && HANG.has(t.text) && used > charsPerLine - 1 && !cur.at(-1).hung) {
      cur.push({ ...t, hung: true });
      flush(true);
      continue;
    }
    // 行末の半角の空白は、行に残す（次の行の頭に空白を回さない）
    if (isHalf(t) && t.text === ' ') { cur.push(t); used += t.width; continue; }
    // 半角の語（英単語・URL）は途中で割らず、語ごと次の行へ送る。行まるごとが一語なら、入る所で割る
    let carry = [];
    if (isHalfWord(t)) {
      let k = cur.length;
      while (k > 0 && isHalfWord(cur[k - 1])) k--;
      if (k > 0 && k < cur.length) carry = cur.splice(k);
    } else if (isDash(t)) {
      // 続いたダッシュは、行末の分も次の行へ送って一続きに（行まるごとがダッシュなら、入る所で割る）
      let k = cur.length;
      while (k > 0 && isDash(cur[k - 1])) k--;
      if (k > 0 && k < cur.length) carry = cur.splice(k);
    }
    flush();
    cur.push(...carry, t);
    used = cur.reduce((s, x) => s + x.width, 0);
  }
  if (cur.length) flush();
  return lines;
}

/**
 * 字数（縦式の「総文字数」に揃えた数え方）：原稿の字から、空白・改行・注記（［＃…］）・ルビの読みと記号（｜《》）・
 * Markdown の斜体と太字の記号（*）を抜いて数える。ルビの親字・縦中横の字は数える。話の題は呼ぶ側で足す
 */
export function countChars(text) {
  let s = String(text ?? '');
  s = s.replace(/［＃[^］\n]*］/g, '');
  s = s.replace(/[|｜]([^|｜《》\n]*)《[^》\n]*》/g, '$1');
  s = s.replace(/《[^》\n]*》/g, '');
  s = s.replace(/(?<!\*)(\*{1,3})(?![\s　*])([^*\n]+?)(?<![\s　])\1(?!\*)/g, '$2');
  return [...s.replace(/[\s　]/g, '')].length;
}
