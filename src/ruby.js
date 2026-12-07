// 青空文庫式の注記を HTML に変える（電子とブラウザ任せの紙。字の読み取りは src/linebreak.js の tokenize と同じ）。
//   ルビ: |漢字《かんじ》 ・ ｜漢字《かんじ》 ・ 漢字《かんじ》（縦棒なしは直前の漢字の連なりに掛ける）
//   改ページ: ［＃改ページ］（行の中にあっても、その位置で段落を割る）。［＃改丁］［＃改見開き］もここでは改ページ
//   絵: ［＃説明（ファイル名.png、横W×縦H）入る］（その位置で段落を割り、絵の頁を置く。絵の HTML は src/manuscript.js の bodyToHtml が呼ぶ側から受ける）
//   見出し: ［＃「…」は大見出し／中見出し／小見出し］（直前の字を見出しの大きさに）。［＃ページの左右中央］は外す
//   （改丁・改見開き・左右中央・見出しの行を紙面どおりに組むのは、紙の自前の折り返し src/fixed.js）
//   字に付ける印（src/linebreak.js の頭の説明）：傍点・傍線・縦中横・太字・斜体の注記と、Markdown の *斜体* **太字**
//
// 印の HTML（自前の折り返しの src/fixed.js も同じ形。CSS は themes/common.css）：
//   斜体 <em>、太字 <strong>（両方は <strong><em>）、傍点 <span class="kh-bt kh-bt-<形>">、傍線 <span class="kh-bl kh-bl-<形>">、
//   縦中横 <span class="tcy">、見出しの注記 <span class="kh-note-hd kh-hd-<段>">。外から順に 見出し → 太字 → 斜体 → 傍線 → 傍点
import { tokenize } from './linebreak.js';

export const PAGE_BREAK = '\u0000PAGEBREAK\u0000';
// 絵の注記の切れ目（convertInline が段落を割る所。後ろに絵の通し番号ではなく、注記の中身をそのまま持たせる）
const FIG_CUT = '\u0000FIG\u0001';
export const CUT_RE = /\u0000(?:PAGEBREAK|FIG\u0001([^\u0000]*))\u0000/u;

/**
 * 絵の注記（青空文庫式。縦式の書き出しも同じ形）：［＃説明（ファイル名.png、横W×縦H）入る］。「、横W×縦H」は無くてもよい。
 * 行の中のどこにあっても拾う（その所で頁を改め、絵を一頁に置き、次の頁から続ける）
 */
const FIG_BODY = '［＃([^［］（）\\n]*)（([^（）、\\n]+?\\.(?:jpe?g|png|gif|webp|svg))(?:、横(\\d+)×縦(\\d+))?[^（）\\n]*）入る］';
export const FIG_NOTE_RE = new RegExp(FIG_BODY, 'iu');
/** 分けるための、中に組を持たない形 */
export const FIG_NOTE_ANY = FIG_BODY.replace(/\((?!\?)/g, '(?:');
/** 注記の字から { caption, file, width?, height? }。絵の注記でなければ null */
export function parseFigureNote(s) {
  const m = String(s).match(FIG_NOTE_RE);
  if (!m) return null;
  return { caption: m[1].trim(), file: m[2].trim(), ...(m[3] ? { width: Number(m[3]), height: Number(m[4]) } : {}), note: m[0] };
}

export function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 印の包み（外から順）。値が同じトークンが続く間は一つの包みにまとめる
// 太字・斜体（段落まるごとのように長く掛かる物）を外に、傍線・傍点（数字の短い物）を内に
const WRAPS = [
  ['hd', (v) => [`<span class="kh-note-hd kh-hd-${v}">`, '</span>']],
  ['bold', () => ['<strong>', '</strong>']],
  ['italic', () => ['<em>', '</em>']],
  ['line', (v) => [`<span class="kh-bl kh-bl-${v}">`, '</span>']],
  ['em', (v) => [`<span class="kh-bt kh-bt-${v}">`, '</span>']],
];

/**
 * トークンの並びを、印の包みを付けて HTML にする。
 * @param {object[]} tokens src/linebreak.js の tokenize のトークン
 * @param {(t: object) => string|null} inner トークンの中身の HTML。null を返したトークンの所では包みを全部閉じ、
 *   代わりに cut(t) の返す物を置く（改ページの切れ目。包みが段落をまたがないように）
 * @param {{ skip?: string[], cut?: (t: object) => string }} [opts] skip: 付けない印（自前の折り返しでは見出しの字の大きさを付けない）
 */
export function wrapTokensHtml(tokens, inner, { skip = [], cut = () => '' } = {}) {
  const wraps = WRAPS.filter(([k]) => !skip.includes(k));
  let html = '';
  let stack = []; // 今開いている包み: [k, v]
  const closeTo = (n) => {
    while (stack.length > n) {
      const [top] = stack.pop();
      html += wraps.find(([k]) => k === top)[1](null)[1];
    }
  };
  for (const t of tokens) {
    const body = inner(t);
    if (body === null) {
      closeTo(0);
      html += cut(t);
      continue;
    }
    const want = wraps.filter(([k]) => t[k]).map(([k]) => [k, t[k]]);
    let same = 0;
    while (same < stack.length && same < want.length && stack[same][0] === want[same][0] && stack[same][1] === want[same][1]) same++;
    closeTo(same);
    for (const [k, v] of want.slice(same)) {
      html += wraps.find(([w]) => w === k)[1](v)[0];
      stack.push([k, v]);
    }
    html += body;
  }
  closeTo(0);
  return html;
}

/** 斜体・太字の包みだけ（ルビの読みを親字と同じ書体にする時） */
export function faceWrap(t, html) {
  if (t.italic) html = `<em>${html}</em>`;
  if (t.bold) html = `<strong>${html}</strong>`;
  return html;
}

/**
 * 一行ぶんの原稿を HTML に変える。
 * @param {string} line
 * @param {(kind: string, detail: string) => void} [warn]
 * @param {{ combineMarks?: boolean }} [opts] 「！？」「！！」のような二つ続きの感嘆符・疑問符を、縦中横で一字ぶんに収める（本ごとの設定で選ぶ）
 */
export function convertInline(line, warn = () => {}, opts = {}) {
  const tokens = tokenize(line, { combineMarks: !!opts.combineMarks, keepNotes: true, warn });
  let stray = '';
  const html = wrapTokensHtml(tokens, (t) => {
    if (t.note !== undefined) {
      // 改丁（奇数頁から）・改見開き（偶数頁から）は、ここでは改ページとして扱う（頁の奇数・偶数を合わせるのは紙の自前の折り返しだけ）
      if (['改ページ', '改頁', '改丁', '改見開き'].includes(t.note)) return null;
      // 左右中央は紙の自前の折り返しだけ（src/fixed.js）。ここでは外す
      if (t.note === 'ページの左右中央') return '';
      // 絵の注記：段落をそこで割り、絵の頁を置く（bodyToHtml が切れ目を絵の HTML に替える）
      if (parseFigureNote(t.text)) return null;
      // 印の注記で指す字が見つからなかった物（t.failed）は、tokenize が知らせ済み
      if (!t.failed) warn('unknown-note', t.text);
      return escapeHtml(t.text);
    }
    if (t.ruby) return `<ruby>${escapeHtml(t.ruby.base)}<rt>${escapeHtml(t.ruby.rt)}</rt></ruby>`;
    if (t.tcy) return `<span class="tcy">${escapeHtml(t.text)}</span>`;
    stray += t.text;
    return escapeHtml(t.text);
  }, { cut: (t) => (parseFigureNote(t.text) ? `${FIG_CUT}${t.text}\u0000` : PAGE_BREAK) });
  // 変換されずに残った記号は、原稿の書き損じの目印として報告だけする
  if (/《|》/.test(stray)) warn('stray-ruby-bracket', line);
  if (/[|｜]/.test(stray)) warn('stray-ruby-bar', line);
  return html;
}
