// 縦書きの段落の折り返し。ブラウザを使わず、原稿の一段落と一行の字数から「行の並び」を出す。
// 純粋な計算なので、Node（紙面の HTML を作る src/fixed.js）でもブラウザ（巻物）でもそのまま使える。
//
// 決まり（持ち主の言葉から。これ以上は足さない）：
//   1. 升目きっちり：一行は決めた字数の升。全角の字は一升、二つ続きの「！？」（縦中横）も一升。
//      字間は伸び縮みさせない。ルビは升を動かさない（読みが親字より長くても前後へはみ出すだけ）。
//   2. 句読点（、。）と閉じ括弧（」』）など）は、行に入りきらない時、行末に一字だけぶら下げる。
//   3. 「？」「！」はぶら下げない。二つ続き（「。」」など）の二つ目は次の行の頭になる（書き手が言い回しで避ける）。
//   4. ルビの付いた熟語は割らず、入りきらなければ次の行へ送る。その行は短いまま（両端揃えにして隠さない）。
// それ以外は道具が調整しない（追い出し・字間の調整はしない）。

const HAN = '\\p{Script=Han}々〆〇ヶヵ';
const RUBY_RE = new RegExp(`[|｜]([^|｜《》\\n]+)《([^》\\n]*)》|([${HAN}]+)《([^》\\n]*)》`, 'gu');
const MARKS_RE = /(?<![！？!?])[！？!?]{2}(?![！？!?])/gu;
const NOTE_RE = /［＃([^］]*)］/gu;
const PAGE_BREAK = '\u0000';
const VS_RE = /^[︀-️]$/u;

// ぶら下げてよい字（句読点と閉じ括弧）
export const HANG = new Set([...'、。，．」』）】〕〉》］｝”’']);

/**
 * 一行ぶんの原稿（段落）を、組みの単位（トークン）に分ける。
 * トークン: { text: 紙面に出る字, width: 升の数, ruby?: { base, rt }, tcy?: true }
 * ［＃改ページ］は text が PAGE_BREAK のトークンになる。
 */
export function tokenize(line, { combineMarks = false } = {}) {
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
        if (VS_RE.test(c) && prev && !prev.ruby && !prev.tcy && prev.text !== PAGE_BREAK) prev.text += c;
        else tokens.push({ text: c, width: c === PAGE_BREAK ? 0 : 1 });
      }
    }
  };
  let last = 0;
  const src = line.replace(NOTE_RE, (all, body) => (body === '改ページ' || body === '改頁' ? PAGE_BREAK : all));
  for (const m of src.matchAll(RUBY_RE)) {
    pushText(src.slice(last, m.index));
    const base = m[1] ?? m[3];
    const rt = m[2] ?? m[4];
    if (!rt) pushText(base);
    else tokens.push({ text: base, width: [...base].length, ruby: { base, rt } });
    last = m.index + m[0].length;
  }
  pushText(src.slice(last));
  return tokens;
}

/**
 * 段落を行に折る。
 * @param {string} line 原稿の一段落（青空文庫式のルビ・［＃改ページ］・字下げの全角空白を含む）
 * @param {number} charsPerLine 一行の字数
 * @param {{ combineMarks?: boolean }} [opts] 二つ続きの「！？」を一升にするか（本の設定のまま渡す）
 * @returns {{ text: string, tokens: object[], hang: boolean, pageBreakAfter: boolean }[]}
 *   行の並び。text は紙面に出る字（ルビの読みは含まない）。hang: 行末の一字がぶら下がっている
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
    if (!t.ruby && !t.tcy && HANG.has(t.text) && used === charsPerLine && !cur.at(-1).hung) {
      cur.push({ ...t, hung: true });
      flush(true);
      continue;
    }
    flush();
    cur.push(t);
    used = t.width;
  }
  if (cur.length) flush();
  return lines;
}
