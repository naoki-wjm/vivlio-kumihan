// 自前の折り返し（縦書きの本の既定。--browser-lines で今まで通りブラウザ任せ）：行の折れ目と頁の切れ目を道具が決め、組版（Vivliostyle）には並べさせるだけにする。
//   - 折れ目は src/linebreak.js（升目きっちり・句読点と閉じ括弧の一字ぶら下げ・ルビの熟語は割らずに送る）
//   - 頁は一頁の行数で道具が割る。話の区切り（追い込みの区切り記号と前後の空き行）・［＃改ページ］も道具が数える
//   - 見出し（話の題・編の名前の行）は升目の一行に乗せる。字が大きくても行の太さは変えず、後ろの行の升は動かさない
//   - 一行は一つの段落（<p class="kh-ln">）。改行させず（nowrap）、太さは行送りに固定。頁の頭で強制的に改ページ
//   - ルビの読みは組みの外（絶対配置）に描き、升を動かさない。位置は字の大きさ（em）と行の真ん中だけで決め、書体の上下の高さに頼らない
// 紙（PDF）と見開きの画面だけに使う。電子（EPUB）は読む側が字の大きさを変えるので、今まで通りの段落のまま。
import { breakParagraph } from './linebreak.js';
import { escapeHtml, wrapTokensHtml, parseFigureNote, FIG_NOTE_ANY } from './ruby.js';

// 本文の中の区切りの注記：改ページ（次の頁）・改丁（次の奇数頁＝左頁。間に白頁が入る）・改見開き（次の偶数頁＝見開きの右）
const NOTE_BREAK = /［＃(改ページ|改頁|改丁|改見開き)］/u;
// 行を分ける所：区切りの注記と絵の注記（どちらも注記まるごとを組にして残す）
const NOTE_CUT = new RegExp(`(［＃(?:改ページ|改頁|改丁|改見開き)］|${FIG_NOTE_ANY})`, 'iu');
// 話の頭に置ける、絵の注記だけの行（題の行より前に、絵の頁として効かせる）
const FIG_ONLY = new RegExp(`^(?:${FIG_NOTE_ANY})+$`, 'iu');
const BREAK_TO = { 改ページ: 'page', 改頁: 'page', 改丁: 'recto', 改見開き: 'verso' };
// その頁の中身を、頁の左右の真ん中に置く
const NOTE_CENTER = /［＃ページの左右中央］/gu;
// 見出しの注記：「（字下げの全角空白）見出しの字［＃「見出しの字」は中見出し］」の一行を、見出しの行として組む
const NOTE_HEADING = /^([\s　]*)(.+?)［＃「(.+?)」は(大|中|小)見出し］$/u;
const NOTE_LEVEL = { 大: 'large', 中: 'medium', 小: 'small' };

/**
 * 話の間の形。page: 次の頁から / recto: 改丁（次の奇数頁から。間に白頁）/ verso: 見開きの右（次の偶数頁から）/ run-in: 追い込み
 * 知らない値は page として扱う
 */
export function episodeBreakOf(book) {
  const v = book.episodeBreak ?? 'page';
  return ['page', 'run-in', 'recto', 'verso'].includes(v) ? v : 'page';
}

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

/**
 * 話の題の行を紙面に出すか。出さないのは、題の行を出さない本（showEpisodeTitles: false）と、
 *   - 題が空の話（目録の題が ""。扉の後ろの注意書きのような、題の無い前付けの話）
 *   - 原稿が自分で見出しを持つ話（本文の頭が、空行と区切りの注記を飛ばして、見出しの注記の行。あとがき等の形の違う見出し）。題が二重に出ないように
 */
export function episodeTitleShown(book, ep) {
  if (ep.colophon) return false; // 奥付の部の話（src/build.js の markColophon）
  if (!headingSpecs(book).episode) return false;
  if (String(ep.title ?? '') === '') return false;
  return !startsWithHeadingNote(ep.body);
}

function startsWithHeadingNote(body) {
  return leadingHeadingText(body) !== null;
}

/** 本文の頭が見出しの注記なら、その字（ルビは外す）。違えば null */
function leadingHeadingText(body) {
  for (const raw of String(body ?? '').split('\n')) {
    const line = raw.replace(/[ \t\r]+$/, '');
    if (!line.trim() || LEAD_NOTE.test(line.trim()) || FIG_ONLY.test(line.trim())) continue;
    const hd = line.match(NOTE_HEADING);
    return hd && plainRuby(hd[2].trim()) === hd[3] ? hd[3] : null;
  }
  return null;
}

/**
 * 編の名前の行を置くか。編の最初の話の本文の頭に、編の名前と同じ字の見出しの注記がある時は置かない
 * （あとがき・既刊紹介を章扉の無い部にした本で、「あとがき」の行が二つ並ばないように）
 */
export function partHeadingShown(part, ep) {
  if (part.colophon) return false;
  const t = leadingHeadingText(ep?.body);
  const norm = (s) => String(s ?? '').replace(/[\s　]/g, '');
  return t === null || norm(t) !== norm(part.title);
}

// 話の頭に置ける、区切りと左右中央だけの行
const LEAD_NOTE = /^(［＃(改ページ|改頁|改丁|改見開き|ページの左右中央)］)+$/u;
const LEAD_BREAK = /^(［＃(改ページ|改頁|改丁|改見開き)］)+$/u;
const RUBY_PLAIN = /[|｜]([^|｜《》\n]+)《[^》\n]*》|([\p{Script=Han}々〆〇ヶヵ]+)《[^》\n]*》/gu;
const plainRuby = (s) => s.replace(RUBY_PLAIN, (_, a, b) => a ?? b);

/** 見出し一つぶんの行（前の空き・見出しの行・後ろの空き）。長い見出しは、その字の大きさで入る字数で折る */
const keepBlanks = (n) => Array.from({ length: Math.max(0, n | 0) }, () => ({ kind: 'blank', keep: true }));

function headingItems(book, layout, text, spec, ref, extra = {}) {
  const scale = headingScale(book, spec.level);
  const cells = Math.max(1, Math.floor(layout.charsPerLine / scale + 1e-6));
  const lines = breakParagraph('　'.repeat(Math.max(0, spec.indent | 0)) + text, cells, { combineMarks: book.combineMarks })
    .map((l) => ({ kind: 'heading', ref, level: spec.level, scale, tokens: l.tokens, hang: l.hang, ...extra }));
  const out = [...keepBlanks(spec.before), ...lines, ...keepBlanks(spec.after)];
  // 前の空きの行数（見出しを次の頁へ送った時、前の頁の残りに入るぶんは、そちらに置いた事にして新しい頁の頭には持ち込まない）
  out[0].lead = Math.max(0, spec.before | 0);
  return out;
}

/**
 * 一編の本文を、行と頁に割る。
 * @returns {{ pages: object[][], linesPerPage: number, pitch: number }}
 *   行: { kind: 'text'|'sep'|'blank'|'heading', src?, ep?, epStart?, tokens?, hang?, level?, scale? }
 *   頁（配列）の印: blank（改丁・改見開きで入れた白頁）、center（［＃ページの左右中央］の頁）
 * opts.partHeading: 編の名前の行を置くか（一話だけを組む時は置かない）
 * opts.firstPageOdd: 編の本文の最初の頁が奇数頁か。既定は偶数頁（本文は奇数頁の章扉の次から始まる）。
 *   一話だけを組む時（--only 話id）は、その話が 1 頁目から始まるので奇数頁
 * opts.runningEpisode: 柱に話の題を出す本。話の最初の行に題を持たせる（running）
 *
 * 本文の中の注記（青空文庫式）：
 *   ［＃改ページ］［＃改丁］［＃改見開き］: 区切り（改丁は次の奇数頁、改見開きは次の偶数頁から。間に白頁を入れる）。
 *     話の本文の頭（空行だけを挟んで）にある物は、話の題の行より前に効く（本の決まりより強い区切りを、話ごとに置く時）
 *     区切りの直後（まだ何も置いていない頁）に来た［＃改ページ］は、その頁を白頁として残す（手で入れた白頁。縦式の「改ページ・空行・改ページ」）
 *   ［＃説明（ファイル名、横W×縦H）入る］: 絵。そこで頁を改め、絵を一頁に置き、次の頁から続ける。話の本文の頭（空行と区切りだけを挟んで）の物は題の行より前
 *   ［＃ページの左右中央］: その頁の行を、頁の左右の真ん中に寄せる
 *   ［＃「…」は大見出し／中見出し／小見出し］: その一行を見出しの行にする。字下げは行頭の全角空白の数（見出しの字で数える）、
 *     前後の空きは原稿の見出しの前後にある空行の数のまま（blankLines に依らず、話の頭でも数える）
 */
export function planPart(book, layout, part, opts = {}) {
  const brk = episodeBreakOf(book);
  const runIn = brk === 'run-in';
  const specs = headingSpecs(book);
  const items = [];
  // 編の名前の行は、編の中で最初に題の行を出す話の前に置く（題の無い前付けの話の後ろ）。どの話も題の行を出さなければ最初の話の前
  const shown = part.episodes.map((ep) => episodeTitleShown(book, ep));
  const partAt = Math.max(0, shown.indexOf(true));
  part.episodes.forEach((ep, i) => {
    if (i > 0) {
      if (runIn) items.push({ kind: 'blank' }, { kind: 'sep', text: book.episodeSeparator ?? '＊' }, { kind: 'blank' });
      else items.push({ kind: 'break', to: brk });
    }
    const lines = ep.body.split('\n').map((l) => l.replace(/[ \t\r]+$/, ''));
    // 本文の頭の区切りの注記（本の決まりより強い改丁・改見開き、手で入れた白頁の改ページ）と絵の注記は、題の行より前に効かせる
    let lead = 0;
    for (let k = 0; k < lines.length; k++) {
      const t = lines[k].trim();
      if (!t) continue;
      if (LEAD_BREAK.test(t)) {
        for (const m of t.matchAll(new RegExp(NOTE_BREAK, 'gu'))) items.push({ kind: 'break', to: BREAK_TO[m[1]], note: true });
      } else if (FIG_ONLY.test(t)) {
        for (const m of t.matchAll(new RegExp(FIG_NOTE_ANY, 'giu'))) items.push({ kind: 'figure', fig: parseFigureNote(m[0]), src: `${ep.id}:${ep.bodyLine + k}` });
      } else break;
      lead = k + 1;
    }
    // 柱に話の題を出す本：話の最初の行に題を持たせる（themes/print.css の string-set が拾う）
    let runMark = opts.runningEpisode ? String(ep.title ?? '') : null;
    const markRun = (it) => {
      if (runMark !== null) { it.running = runMark; runMark = null; }
      return it;
    };
    // 見出し：編の最初の話は「編の名前の行 → 話の題」。見出しと本文の一行目は同じ頁に置く（頁の終わりに見出しだけ残さない）
    const head = [
      ...(i === partAt && specs.part && (opts.partHeading ?? true) && partHeadingShown(part, ep) ? headingItems(book, layout, part.title, specs.part, 'part:' + part.id) : []),
      ...(shown[i] ? headingItems(book, layout, ep.title, specs.episode, 'episode:' + ep.id) : []),
    ];
    if (head.length) {
      head[0].keepRun = head.length + 1;
      markRun(head.find((it) => it.kind === 'heading'));
      items.push(...head);
    }
    const blanksAfter = (li) => { let n = 0; while (li + 1 + n < lines.length && !lines[li + 1 + n].trim()) n++; return n; };
    let first = true; // 話の本文の一行目がまだ
    let blanks = 0; // 直前に続いた空行の数
    let afterHeading = false; // 直前が見出しの注記の行
    let afterFigure = false; // 直前の行が絵の注記で終わった
    lines.forEach((line, li) => {
      if (li < lead) return;
      if (!line.trim()) { blanks++; return; }
      // 絵の頁の直後の空行は、既定では空けない（次の頁は一行目から）。本の設定 blankAfterFigure: "keep" の本は、
      // 原稿の空行のまま次の頁の頭を空ける（縦式で組んだ既刊はこちら）
      let run = afterFigure && book.blankAfterFigure !== 'keep' ? 0 : blanks;
      blanks = 0;
      afterFigure = false;
      const src = `${ep.id}:${ep.bodyLine + li}`;
      const segs = line.split(NOTE_CUT); // [字, 区切りか絵の注記, 字, 区切りか絵の注記, 字 …]
      segs.forEach((seg, k) => {
        if (k % 2 === 1) {
          // 区切りの前の空行は、頁の終わりなので空けない
          const b = seg.match(NOTE_BREAK);
          if (b) items.push({ kind: 'break', to: BREAK_TO[b[1]], note: true });
          // 絵：そこで頁を改め、絵を一頁に置く（次の頁から続ける）
          else {
            items.push({ kind: 'figure', fig: parseFigureNote(seg), src });
            if (k === segs.length - 2 && !segs[k + 1].trim()) afterFigure = true;
          }
          run = 0;
          afterHeading = false;
          return;
        }
        let piece = seg;
        if (piece.search(NOTE_CENTER) >= 0) {
          items.push({ kind: 'center' });
          piece = piece.replace(NOTE_CENTER, '');
        }
        if (!piece.trim()) return;
        const hd = piece.match(NOTE_HEADING);
        // 見出しの字にルビが付いていても、注記の「…」はルビを外した字（episodeTitleShown と同じ比べ方）。見出しの行の字にはルビを残す
        if (hd && plainRuby(hd[2].trim()) === hd[3]) {
          // 見出しの注記の行：前後の空きは原稿の空行の数のまま。見出しと、後ろの空きと、本文の一行目は同じ頁に置く
          const after = k === segs.length - 1 ? blanksAfter(li) : 0;
          const head = headingItems(book, layout, hd[2], { level: NOTE_LEVEL[hd[4]], indent: [...hd[1]].filter((c) => c === '　').length, before: run, after: 0 }, null, { src });
          head[0].keepRun = head.length + after + 1;
          markRun(head[0]);
          items.push(...head);
          run = 0;
          afterHeading = true;
          return;
        }
        // 話の頭の空行（フロントマターの後ろなど）は数えない。空きは本文と本文の間（blankLines: keep の本）と、見出しの後ろだけ
        if (run && (afterHeading || (!first && book.blankLines === 'keep'))) items.push(...keepBlanks(run));
        run = 0;
        afterHeading = false;
        for (const l of breakParagraph(piece, layout.charsPerLine, { combineMarks: book.combineMarks })) {
          items.push(markRun({ kind: 'text', src, ep: ep.id, tokens: l.tokens, hang: l.hang, epStart: first }));
          first = false;
        }
      });
    });
  });

  // 頁に割る。頁の頭に来た空き行は捨てる（区切り記号の前後の空きは、頁の変わり目では空けない）
  const L = layout.linesPerPage;
  // 編の本文の i 頁目（0 始まり）が奇数頁か
  const isOdd = (i) => (i % 2 === 0) === !!opts.firstPageOdd;
  const pages = [];
  let cur = [];
  const close = () => { pages.push(cur); cur = []; };
  let afterBreak = false; // 直前に置いた物が区切り（その後ろにまだ何も置いていない）
  let dropLead = 0; // 次の頁へ送った見出しの前の空きのうち、新しい頁の頭で捨てる行数
  for (const it of items) {
    if (it.kind === 'figure') {
      // 絵の頁：頁を改め、絵を一頁に置く。次の物は次の頁から
      if (cur.length) close();
      const pg = [];
      pg.figure = it.fig;
      pg.src = it.src;
      pages.push(pg);
      cur = [];
      afterBreak = false;
      continue;
    }
    if (it.kind === 'break') {
      // 手で入れた白頁：区切りの直後（何も置いていない頁）に、原稿の［＃改ページ］がもう一つ来たら、その頁を白頁として残す
      // （縦式の「改ページ・空行・改ページ」。話の間の区切りの後ろに、原稿の頭の［＃改ページ］が来た時も同じ）
      if (!cur.length && afterBreak && it.note && it.to === 'page') {
        const blank = [];
        blank.blank = true;
        blank.hand = true;
        pages.push(blank);
      }
      afterBreak = true;
      if (cur.length) close();
      // 改丁は奇数頁、改見開きは偶数頁まで、白頁を足して送る（頁の頭にいる時も、奇数・偶数が合わなければ足す）
      const wantOdd = it.to === 'recto' ? true : it.to === 'verso' ? false : null;
      if (wantOdd !== null) {
        while (isOdd(pages.length) !== wantOdd) {
          const blank = [];
          blank.blank = true;
          pages.push(blank);
        }
      }
      continue;
    }
    if (it.kind === 'center') {
      if (cur.length === L) close();
      cur.center = true;
      continue;
    }
    if (cur.length === L) close();
    // 見出しのかたまり（と本文の一行目）がこの頁の残りに入らなければ、次の頁から。
    // 見出しの前の空きは、前の頁の残りの行に入るぶんだけ前の頁で使い切った事にし、新しい頁の頭には残りだけを持ち込む。
    // 縦式で組んだ既刊は、見出しの前の空行を前の頁の終わりに置き、見出しを次の頁の一行目から組んでいる（空きは流れのまま）
    if (it.keepRun && cur.length && it.keepRun <= L && cur.length + it.keepRun > L) {
      dropLead = Math.min(it.lead ?? 0, L - cur.length);
      close();
    }
    if (dropLead > 0 && it.kind === 'blank' && it.keep) { dropLead--; continue; }
    dropLead = 0;
    if (!cur.length && it.kind === 'blank' && !it.keep) continue;
    afterBreak = false;
    cur.push(it);
  }
  if (cur.length) pages.push(cur);
  return { pages, linesPerPage: L, pitch: layout.pitch };
}

/**
 * 行の中身の HTML。ルビの読みは <span class="kh-rt">（<rt> は WebKit が絶対配置を受け付けない）（組みの外に絶対配置。位置は読みの字の大きさ＝0.5em を単位に書く）。
 * 読みは行の字の後ろにまとめて置く（WebKit は、字の間に絶対配置の物があると、改行させない指定でもそこで行を割った）
 */
// 読みの書体は、包み（<em>・<strong>）ではなく印で付ける。斜体の <em> は箱にして傾けるので（themes/fixed-lines.css）、
// 行の後ろにまとめて置く読みを包むと、読みの位置の基準がその箱に変わってしまう
const rtClass = (t) => 'kh-rt' + (t.italic ? ' kh-rt-i' : '') + (t.bold ? ' kh-rt-b' : '');

function lineHtml(tokens) {
  let cell = 0; // 行頭からの升（em）
  let rts = '';
  // 字に付ける印（傍点・傍線・太字・斜体）は src/ruby.js と同じ包み。見出しの注記の字の大きさは付けない（升目が崩れる）。
  // ルビの読みは、親字が太字・斜体なら同じ書体に（傍点・傍線は読みに付けない）
  const html = wrapTokensHtml(tokens, (t) => {
    let out;
    if (t.ruby) {
      const b = t.width;
      const chars = [...t.ruby.rt];
      const r = chars.length;
      out = `<span class="kh-rb">${escapeHtml(t.ruby.base)}</span>`;
      if (r > 1 && r < 2 * b) {
        // 親字より短い読み（二字以上）：Chrome の本物のルビと同じく、親字の長さいっぱいに配る（ruby-align: space-around）。
        // 余り（親字の長さ − 読みの長さ。親字の em）を読みの字数で割った g を字の間に、g/2 を両端に置く。
        // Chrome を測った値（行方《ゆくえ》で 2 字目 0.750・3 字目 1.417 字目など）と一致する。字ごとに置き、書体に頼らない
        const g = (b - r / 2) / r;
        chars.forEach((c, k) => {
          const top = 2 * (cell + g / 2 + k * (0.5 + g)); // 読みの em
          rts += `<span class="${rtClass(t)}" style="top: ${Number(top.toFixed(4))}em">${escapeHtml(c)}</span>`;
        });
      } else {
        // 一字の読み・親字と同じ長さ・親字より長い読み：読みの真ん中を親字の真ん中に（長い読みは前後へ均等にはみ出す）。
        // 読みの字は親字の半分の大きさなので、読みの em では 2 倍
        const top = 2 * cell + b - r / 2;
        rts += `<span class="${rtClass(t)}" style="top: ${top}em">${escapeHtml(t.ruby.rt)}</span>`;
      }
    } else if (t.tcy) {
      out = `<span class="tcy">${escapeHtml(t.text)}</span>`;
    } else {
      out = escapeHtml(t.text);
    }
    cell += t.width;
    return out;
  }, { skip: ['hd'] });
  return html + rts;
}

/**
 * 道具が割った頁を、そのまま並べさせる HTML（一編の本文）。
 * figureHtml(fig, src): 絵の頁の HTML（src/render.js の figurePageHtml。build.js が絵の置き場を見て渡す）。無ければ白頁
 */
export function fixedPartBodyHtml(book, part, plan, figureHtml = null, { extraClass = '', lastPage = false } = {}) {
  const cls = `${extraClass ? `${extraClass} ` : ''}kh-body kh-fixed part-${part.id} ${breakClass(book)}`;
  const last = plan.pages.length - 1;
  const pages = plan.pages.map((lines, pi) => {
    // 改丁・改見開き・手で入れた白頁（柱・ノンブルを出さない）
    if (lines.blank) return '<div class="kh-pg kh-pg-blank">\n<p class="kh-ln kh-blank"></p>\n</div>';
    // 絵の頁（柱・ノンブルを出さない。絵は頁の背景として塗り足しまで敷く）
    if (lines.figure) return figureHtml ? figureHtml(lines.figure, lines.src, { fixed: true }) : '<div class="kh-pg kh-pg-blank">\n<p class="kh-ln kh-blank"></p>\n</div>';
    const ls = lines.map((it) => {
      // 柱に出す話の題（themes/print.css の string-set が拾う）
      const run = it.running !== undefined ? ` data-kh-running="${escapeHtml(it.running)}"` : '';
      if (it.kind === 'blank') return '<p class="kh-ln kh-blank"></p>';
      if (it.kind === 'sep') return `<p class="kh-ln kh-separator" aria-hidden="true">${escapeHtml(it.text)}</p>`;
      if (it.kind === 'heading') {
        const size = it.scale !== 1 ? ` style="font-size: ${Number(it.scale.toFixed(4))}em"` : '';
        // 話の題・編の名前の行は題の直し（data-kh-title）、本文の中の見出しの注記は原稿の行（data-kh-src）につなぐ
        const ref = it.ref ? ` data-kh-title="${escapeHtml(it.ref)}"` : ` data-kh-src="${it.src}"`;
        return `<p class="kh-ln kh-hd kh-hd-${it.level}${it.hang ? ' kh-hang' : ''}" role="heading"${ref}${run}${size}>${lineHtml(it.tokens)}</p>`;
      }
      const start = it.epStart ? ` id="ep-${it.ep}" data-kh-ep-start="${it.ep}"` : '';
      return `<p class="kh-ln${it.hang ? ' kh-hang' : ''}"${start} data-kh-src="${it.src}"${run}>${lineHtml(it.tokens)}</p>`;
    });
    // 左右中央：頁の行数の残りの半分を、頁の右（行の並びの頭）に空ける。行の数は最後の字のある行まで
    let style = '';
    if (lines.center) {
      let n = lines.length;
      while (n > 0 && lines[n - 1].kind === 'blank') n--;
      const shift = ((plan.linesPerPage - n) / 2) * plan.pitch;
      if (shift > 0) style = ` style="padding-block-start: ${Math.round(shift * 1000) / 1000}mm"`;
    }
    // 本の最後の頁（lastPage）：柱を出さない頁の型（layout.js の body-<部>-last）
    const lastCls = lastPage && pi === last ? ' kh-pg-last' : '';
    return `<div class="kh-pg${lines.center ? ' kh-center' : ''}${lastCls}"${style}>\n${ls.join('\n')}\n</div>`;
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

/** 話の間の形の印（紙面の HTML の class）。紙の CSS（themes/print.css）が、ブラウザ任せの組みでの話の間をこれで決める */
export function breakClass(book) {
  return { 'run-in': 'run-in', page: 'break-page', recto: 'break-recto', verso: 'break-verso' }[episodeBreakOf(book)];
}

/**
 * 測った紙面と比べるための、道具が決めた行と頁（頁は編の本文の中の 0 始まり、行は 1 始まり）。
 * blankPages: 改丁・改見開き・手で入れた白頁、centerPages: 左右中央の頁（どちらも頁の番号の並び）、
 * figurePages: 絵の頁（{ page, file, src }。page は頁の番号、file は注記のファイル名、src は原稿の「話id:行」）
 */
export function planSummary(plan) {
  const lines = [];
  const blankPages = [];
  const centerPages = [];
  const figurePages = [];
  plan.pages.forEach((page, pi) => {
    if (page.blank) blankPages.push(pi);
    if (page.center) centerPages.push(pi);
    if (page.figure) figurePages.push({ page: pi, file: page.figure.file, src: page.src });
    page.forEach((it, li) => {
      if (it.kind === 'text') lines.push({ page: pi, line: li + 1, src: it.src, ep: it.ep, text: it.tokens.map((t) => t.text).join(''), hang: it.hang });
      else if (it.kind === 'sep') lines.push({ page: pi, line: li + 1, src: 'sep', text: it.text });
      else if (it.kind === 'heading') lines.push({ page: pi, line: li + 1, src: 'heading', text: it.tokens.map((t) => t.text).join('') });
    });
  });
  return { pageCount: plan.pages.length, blankPages, centerPages, figurePages, lines };
}
