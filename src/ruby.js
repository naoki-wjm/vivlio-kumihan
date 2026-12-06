// 青空文庫式の注記を HTML に変える。
//   ルビ: |漢字《かんじ》 ・ ｜漢字《かんじ》 ・ 漢字《かんじ》（縦棒なしは直前の漢字の連なりに掛ける）
//   改ページ: ［＃改ページ］（行の中にあっても、その位置で段落を割る）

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
  html = html.replace(NOTE_RE, (all, body) => {
    if (body === '改ページ' || body === '改頁') return PAGE_BREAK;
    warn('unknown-note', all);
    return all;
  });
  return html;
}
