// 自前の折り返し（縦書きの本の既定。--browser-lines で今まで通りブラウザ任せ）：行の折れ目と頁の切れ目を道具が決め、組版（Vivliostyle）には並べさせるだけにする。
//   - 折れ目は src/linebreak.js（升目きっちり・句読点と閉じ括弧の一字ぶら下げ・ルビの熟語は割らずに送る）
//   - 頁は一頁の行数で道具が割る。話の区切り（追い込みの区切り記号と前後の空き行）・［＃改ページ］も道具が数える
//   - 見出し（話の題・編の名前の行）は升目の一行に乗せる。字が大きくても行の太さは変えず、後ろの行の升は動かさない
//   - 一行は一つの段落（<p class="kh-ln">）。改行させず（nowrap）、太さは行送りに固定。頁の頭で強制的に改ページ
//   - ルビの読みは組みの外（絶対配置）に描き、升を動かさない。位置は字の大きさ（em）と行の真ん中だけで決め、書体の上下の高さに頼らない
// 紙（PDF）と見開きの画面だけに使う。電子（EPUB）は読む側が字の大きさを変えるので、今まで通りの段落のまま。
import { breakParagraph } from './linebreak.js';
import { escapeHtml } from './ruby.js';

const NOTE_PAGE_BREAK = /［＃改(?:ページ|頁)］/u;

const mm = (n) => `${Math.round(n * 100) / 100}mm`;

/**
 * 歯止め：道具が決めた行と頁が、判型と版面の数字に入るかを見る。入らなければ、何がどれだけ足りないかの知らせを返す。
 * （入らないまま組ませると、Vivliostyle は頁の途中で割り直し、黙って頁がずれる）
 * @returns {string[]} 知らせ（空なら入る）
 */
export function fitProblems(layout) {
  const L = layout;
  const out = [];
  // 一行の字（升）が行の長さに入るか（行末のぶら下げの一字は、地の余白へ出る）
  const need = L.font * L.charsPerLine;
  if (L.lineLength + 1e-6 < need) {
    out.push(`一行 ${L.charsPerLine} 字（字 ${mm(L.font)} × ${L.charsPerLine} = ${mm(need)}）が、行の長さ ${mm(L.lineLength)}（天地 ${mm(L.H)} − 天 ${mm(L.top)} − 地 ${mm(L.bottom)}）に入りません。あと ${mm(need - L.lineLength)} 要ります`);
  }
  if (L.bottom < 0) out.push(`版面が判型の下からはみ出します（地が ${mm(L.bottom)}）。あと ${mm(-L.bottom)} 要ります`);
  // 一頁の行数ぶんの行（行送り × 行数）が、判型の幅から余白を引いた残りに入るか
  const width = L.boxBlockWidth;
  const room = L.W - L.pageInner;
  if (L.pageOuter < 0.01) { // 0.01mm は組みの遊び（layout.js の SLACK）
    out.push(`版面の幅に ${L.linesPerPage} 行が入りません（行送り ${mm(L.pitch)} × ${L.linesPerPage} 行 = ${mm(width)}、判型の幅 ${mm(L.W)} からノドの余白を引いた残りは ${mm(room)}）。あと ${mm(0.01 - L.pageOuter)} 要ります`);
  }
  if (L.pageInner < 0) out.push(`ノドの余白が行間の半分（${mm(L.halfLeading)}）より狭く、行が判型からはみ出します。あと ${mm(-L.pageInner)} 要ります`);
  return out;
}

// 見出しの三段と、字の大きさの倍率（本文の何倍か）。本の設定の headings で変えられる
const HEADING_SCALE = { large: 1.5, medium: 1.2, small: 1 };
export function headingScale(book, level) {
  const n = Number(book.headings?.[level] ?? HEADING_SCALE[level]);
  return n > 0 ? n : 1;
}

/**
 * 見出しの形（本の設定から）。level: 段（large / medium / small）、indent: 字下げ（見出しの字で何字ぶん）、
 * before / after: 前後に空ける行数。
 *   話の題（episodeHeading）: 話の題を出す本（showEpisodeTitles が既定の true）だけ。既定は小見出し・字下げなし・後ろに一行
 *   編の名前の行（partHeading）: 書いた本だけ。編の最初の話の題の前に置く。既定は中見出し
 */
export function headingSpecs(book) {
  const spec = (v, base) => (v ? { ...base, ...(typeof v === 'object' ? v : {}) } : null);
  return {
    episode: spec((book.showEpisodeTitles ?? true) && (book.episodeHeading ?? true), { level: 'small', indent: 0, before: 0, after: 1 }),
    part: spec(book.partHeading, { level: 'medium', indent: 0, before: 0, after: 0 }),
  };
}

/** 見出し一つぶんの行（前の空き・見出しの行・後ろの空き）。長い見出しは、その字の大きさで入る字数で折る */
function headingItems(book, layout, text, spec, ref) {
  const scale = headingScale(book, spec.level);
  const cells = Math.max(1, Math.floor(layout.charsPerLine / scale + 1e-6));
  const blanks = (n) => Array.from({ length: Math.max(0, n | 0) }, () => ({ kind: 'blank', keep: true }));
  const lines = breakParagraph('　'.repeat(Math.max(0, spec.indent | 0)) + text, cells, { combineMarks: book.combineMarks })
    .map((l) => ({ kind: 'heading', ref, level: spec.level, scale, tokens: l.tokens, hang: l.hang }));
  return [...blanks(spec.before), ...lines, ...blanks(spec.after)];
}

/**
 * 一編の本文を、行と頁に割る。
 * @returns {{ pages: object[][] }}
 *   行: { kind: 'text'|'sep'|'blank'|'heading', src?, ep?, epStart?, tokens?, hang?, level?, scale? }
 * opts.partHeading: 編の名前の行を置くか（一話だけを組む時は置かない）
 */
export function planPart(book, layout, part, opts = {}) {
  const runIn = (book.episodeBreak ?? 'page') === 'run-in';
  const specs = headingSpecs(book);
  const items = [];
  part.episodes.forEach((ep, i) => {
    if (i > 0) {
      if (runIn) items.push({ kind: 'blank' }, { kind: 'sep', text: book.episodeSeparator ?? '＊' }, { kind: 'blank' });
      else items.push({ kind: 'break' });
    }
    // 見出し：編の最初の話は「編の名前の行 → 話の題」。見出しと本文の一行目は同じ頁に置く（頁の終わりに見出しだけ残さない）
    const head = [
      ...(i === 0 && specs.part && (opts.partHeading ?? true) ? headingItems(book, layout, part.title, specs.part, 'part:' + part.id) : []),
      ...(specs.episode ? headingItems(book, layout, ep.title, specs.episode, 'episode:' + ep.id) : []),
    ];
    if (head.length) {
      head[0].keepRun = head.length + 1;
      items.push(...head);
    }
    let first = true;
    let pendingBlank = false;
    ep.body.split('\n').forEach((rawLine, li) => {
      const line = rawLine.replace(/[ \t\r]+$/, '');
      if (!line.trim()) {
        // 話の頭の空行（フロントマターの後ろなど）は数えない。空きは本文と本文の間だけ
        pendingBlank = !first;
        return;
      }
      if (pendingBlank && book.blankLines === 'keep') items.push({ kind: 'blank', keep: true });
      pendingBlank = false;
      const src = `${ep.id}:${ep.bodyLine + li}`;
      line.split(NOTE_PAGE_BREAK).forEach((piece, k) => {
        if (k > 0) items.push({ kind: 'break' });
        if (!piece.trim()) return;
        for (const l of breakParagraph(piece, layout.charsPerLine, { combineMarks: book.combineMarks })) {
          items.push({ kind: 'text', src, ep: ep.id, tokens: l.tokens, hang: l.hang, epStart: first });
          first = false;
        }
      });
    });
  });

  // 頁に割る。頁の頭に来た空き行は捨てる（区切り記号の前後の空きは、頁の変わり目では空けない）
  const L = layout.linesPerPage;
  const pages = [];
  let cur = [];
  for (const it of items) {
    if (it.kind === 'break') {
      if (cur.length) { pages.push(cur); cur = []; }
      continue;
    }
    if (cur.length === L) { pages.push(cur); cur = []; }
    // 見出しのかたまり（と本文の一行目）がこの頁の残りに入らなければ、次の頁から
    if (it.keepRun && cur.length && it.keepRun <= L && cur.length + it.keepRun > L) { pages.push(cur); cur = []; }
    if (!cur.length && it.kind === 'blank' && !it.keep) continue;
    cur.push(it);
  }
  if (cur.length) pages.push(cur);
  return { pages };
}

/**
 * 行の中身の HTML。ルビの読みは <span class="kh-rt">（<rt> は WebKit が絶対配置を受け付けない）（組みの外に絶対配置。位置は読みの字の大きさ＝0.5em を単位に書く）。
 * 読みは行の字の後ろにまとめて置く（WebKit は、字の間に絶対配置の物があると、改行させない指定でもそこで行を割った）
 */
function lineHtml(tokens) {
  let cell = 0; // 行頭からの升（em）
  let html = '';
  let rts = '';
  for (const t of tokens) {
    if (t.ruby) {
      const b = t.width;
      const chars = [...t.ruby.rt];
      const r = chars.length;
      html += `<span class="kh-rb">${escapeHtml(t.ruby.base)}</span>`;
      if (r > 1 && r < 2 * b) {
        // 親字より短い読み（二字以上）：Chrome の本物のルビと同じく、親字の長さいっぱいに配る（ruby-align: space-around）。
        // 余り（親字の長さ − 読みの長さ。親字の em）を読みの字数で割った g を字の間に、g/2 を両端に置く。
        // Chrome を測った値（行方《ゆくえ》で 2 字目 0.750・3 字目 1.417 字目など）と一致する。字ごとに置き、書体に頼らない
        const g = (b - r / 2) / r;
        chars.forEach((c, k) => {
          const top = 2 * (cell + g / 2 + k * (0.5 + g)); // 読みの em
          rts += `<span class="kh-rt" style="top: ${Number(top.toFixed(4))}em">${escapeHtml(c)}</span>`;
        });
      } else {
        // 一字の読み・親字と同じ長さ・親字より長い読み：読みの真ん中を親字の真ん中に（長い読みは前後へ均等にはみ出す）。
        // 読みの字は親字の半分の大きさなので、読みの em では 2 倍
        const top = 2 * cell + b - r / 2;
        rts += `<span class="kh-rt" style="top: ${top}em">${escapeHtml(t.ruby.rt)}</span>`;
      }
    } else if (t.tcy) {
      html += `<span class="tcy">${escapeHtml(t.text)}</span>`;
    } else {
      html += escapeHtml(t.text);
    }
    cell += t.width;
  }
  return html + rts;
}

/** 道具が割った頁を、そのまま並べさせる HTML（一編の本文） */
export function fixedPartBodyHtml(book, part, plan) {
  const runIn = (book.episodeBreak ?? 'page') === 'run-in';
  const cls = `kh-body kh-fixed part-${part.id}${runIn ? ' run-in' : ' break-page'}`;
  const pages = plan.pages.map((lines) => {
    const ls = lines.map((it) => {
      if (it.kind === 'blank') return '<p class="kh-ln kh-blank"></p>';
      if (it.kind === 'sep') return `<p class="kh-ln kh-separator" aria-hidden="true">${escapeHtml(it.text)}</p>`;
      if (it.kind === 'heading') {
        const size = it.scale !== 1 ? ` style="font-size: ${Number(it.scale.toFixed(4))}em"` : '';
        return `<p class="kh-ln kh-hd kh-hd-${it.level}${it.hang ? ' kh-hang' : ''}" role="heading" data-kh-title="${escapeHtml(it.ref)}"${size}>${lineHtml(it.tokens)}</p>`;
      }
      const start = it.epStart ? ` id="ep-${it.ep}" data-kh-ep-start="${it.ep}"` : '';
      return `<p class="kh-ln${it.hang ? ' kh-hang' : ''}"${start} data-kh-src="${it.src}">${lineHtml(it.tokens)}</p>`;
    });
    return `<div class="kh-pg">\n${ls.join('\n')}\n</div>`;
  });
  return `<!DOCTYPE html>
<html lang="${escapeHtml(book.language)}" class="${cls}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(part.title)}</title>
</head>
<body>
<div class="${cls}">
${pages.join('\n')}
</div>
</body>
</html>
`;
}

/** 測った紙面と比べるための、道具が決めた行と頁（頁は編の本文の中の 0 始まり、行は 1 始まり） */
export function planSummary(plan) {
  const lines = [];
  plan.pages.forEach((page, pi) => page.forEach((it, li) => {
    if (it.kind === 'text') lines.push({ page: pi, line: li + 1, src: it.src, text: it.tokens.map((t) => t.text).join(''), hang: it.hang });
    else if (it.kind === 'sep') lines.push({ page: pi, line: li + 1, src: 'sep', text: it.text });
    else if (it.kind === 'heading') lines.push({ page: pi, line: li + 1, src: 'heading', text: it.tokens.map((t) => t.text).join('') });
  }));
  return { pageCount: plan.pages.length, lines };
}
