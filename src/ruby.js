// 青空文庫式の注記を HTML に変える。
//   ルビ: |漢字《かんじ》 ・ ｜漢字《かんじ》 ・ 漢字《かんじ》（縦棒なしは直前の漢字の連なりに掛ける）
//   改ページ: ［＃改ページ］（行の中にあっても、その位置で段落を割る）。［＃改丁］［＃改見開き］もここでは改ページ
//   見出し: ［＃「…」は大見出し／中見出し／小見出し］（直前の字を見出しの大きさに）。［＃ページの左右中央］は外す
//   （改丁・改見開き・左右中央・見出しの行を紙面どおりに組むのは、紙の自前の折り返し src/fixed.js）

const HAN = '\\p{Script=Han}々〆〇ヶヵ';
const RUBY_RE = new RegExp(
  `[|｜]([^|｜《》\\n]+)《([^》\\n]*)》|([${HAN}]+)《([^》\\n]*)》`,
  'gu',
);
const NOTE_RE = /［＃([^］]*)］/g;
export const PAGE_BREAK = '\u0000PAGEBREAK\u0000';

export function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * 一行ぶんの原稿を HTML に変える。
 * @param {string} line
 * @param {(kind: string, detail: string) => void} [warn]
 */
export function convertInline(line, warn = () => {}, opts = {}) {
  let html = escapeHtml(line);
  // 「！？」「！！」のような二つ続きの感嘆符・疑問符を、縦中横で一字ぶんに収める（本ごとの設定で選ぶ）
  if (opts.combineMarks) {
    html = html.replace(/(?<![！？!?])[！？!?]{2}(?![！？!?])/g, (m) =>
      `<span class="tcy">${m.replace(/！/g, '!').replace(/？/g, '?')}</span>`);
  }
  html = html.replace(RUBY_RE, (all, base1, rt1, base2, rt2) => {
    const base = base1 ?? base2;
    const rt = rt1 ?? rt2;
    if (!rt) {
      warn('empty-ruby', all);
      return base;
    }
    return `<ruby>${base}<rt>${rt}</rt></ruby>`;
  });
  // 変換されずに残った記号は、原稿の書き損じの目印として報告だけする
  if (/《|》/.test(html)) warn('stray-ruby-bracket', line);
  if (/[|｜]/.test(html)) warn('stray-ruby-bar', line);
  // 見出しの注記：「見出しの字［＃「見出しの字」は中見出し］」の見出しの字を、見出しの字の大きさにする
  //（紙の自前の折り返しでは src/fixed.js が見出しの行として組む。ここは電子とブラウザ任せの紙）
  for (let m; (m = /［＃「([^」］]+)」は(大|中|小)見出し］/.exec(html));) {
    const t = escapeHtml(m[1]);
    const head = html.slice(0, m.index);
    const level = { 大: 'large', 中: 'medium', 小: 'small' }[m[2]];
    const wrapped = head.endsWith(t) ? `${head.slice(0, -t.length)}<span class="kh-note-hd kh-hd-${level}">${t}</span>` : head;
    html = wrapped + html.slice(m.index + m[0].length);
  }
  html = html.replace(NOTE_RE, (all, body) => {
    // 改丁（奇数頁から）・改見開き（偶数頁から）は、ここでは改ページとして扱う（頁の奇数・偶数を合わせるのは紙の自前の折り返しだけ）
    if (body === '改ページ' || body === '改頁' || body === '改丁' || body === '改見開き') return PAGE_BREAK;
    // 左右中央は紙の自前の折り返しだけ（src/fixed.js）。ここでは外す
    if (body === 'ページの左右中央') return '';
    warn('unknown-note', all);
    return all;
  });
  return html;
}
