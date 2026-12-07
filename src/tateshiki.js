// 縦書きアプリ（縦式）が書き出した「一冊が一枚」のテキストを、工房の本の形（工房で作る本と同じ）に取り込む。
//   - 原稿は <本>/manuscript/0001.md … の通し番号の名前。フロントマターは付けない（公開の印 publish も付けない）
//   - 並び順・部の名前・話の題は目録（contents.json）に持つ
//   - 版面の数字は取り込みでは決められないので、呼ぶ側が渡す（テンプレートの book を土台に上書き）
//
// 分け方の決まり：
//   見出し: 「（字下げ）見出しの字［＃「見出しの字」は大見出し／中見出し／小見出し］」の一行
//   区切り: 一行だけの［＃改ページ］［＃改丁］［＃改見開き］
//   扉: 書名の見出しのある頁（道具が扉を出すので、字は外す）
//   書名の扉の絵: 扉の頁にある絵。字の扉が無い本では、目次より前の最初の絵 → 本の設定 titleImage（"images/<注記のファイル名>"）。注記は原稿に残さない
//   目次: 「目次」の見出しのある頁（道具が目次を出すので外す。中身は分け方の照らし合わせにだけ使う）
//   話の頭: 区切りの後ろ（空行・絵の注記・左右中央を挟んでよい）の見出しで、段が「ふつうの題」以上の物と、ふつうの題の形の見出し
//   ふつうの題の形: 話の頭の見出しで、いちばん多い形（段・行頭の全角空白の数・前の空行の数・後ろの空行の数）
//     → 題の字は目録へ、形は本の設定 episodeHeading へ。原稿からは見出しの行を外す
//     → 形の違う見出し（あとがき等）は、題の字を目録に写した上で、原稿の中に注記のまま残す（紙面は原稿の注記で組み、目録の題の行は出さない）
//   部の頭: 見出しのすぐ後ろ（空行・絵の注記を挟んでよい）が、また見出し（話の題）になっている物。または左右中央の頁にその見出しだけがある物
//   書名の見出し（扉・奥付）と、ふつうの題より小さい段の見出し（日記の頁など）は、話を分けず原稿の中に注記のまま残す
//   目次より前の、扉でも目次でもない頁（扉の裏の注意書きなど）は、原稿 front-1.md にまとめ（頁の間は［＃改ページ］）、
//     本の設定 frontPages に載せる（扉と目次の間に組む）。目次より後ろで最初の話より前の頁は、題の無い話（目録の題が空）として最初の部の頭に置く
//   絵の注記（［＃…（….jpg、横W×縦H）入る］）は原稿に注記のまま残す（組む時に、本のフォルダの images/ の同じ名前の絵を一頁に置く）。
//     部の頭（区切りと部の見出しの間）の最初の絵だけは、章扉の絵として本の設定 partCovers: { 部のid: "images/<ファイル名>" } に回し、原稿には残さない
//     話の頭（区切りと話の題の間）の絵は、その話の原稿の頭に置く（紙面では題の行より前に一頁）
//   手で入れた白頁（話の間の［＃改ページ］が、間に空行だけを挟んで二つ以上続く所）は、本の決まりが改ページの時、
//     二つ目からを話の原稿の頭に［＃改ページ］として残す（組む時に白頁になる）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIG_NOTE_RE } from './ruby.js';

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

const BREAK_LINE = /^［＃(改ページ|改頁|改丁|改見開き)］$/u;
const BREAK_KIND = { 改ページ: 'page', 改頁: 'page', 改丁: 'recto', 改見開き: 'verso' };
const BREAK_NOTE = { page: '［＃改ページ］', recto: '［＃改丁］', verso: '［＃改見開き］' };
const CENTER_LINE = /^［＃ページの左右中央］$/u;
const FIG_LINE = /^［＃[^］]*（[^）]*\.(?:jpe?g|png|gif|webp)[^）]*）入る］$/iu;
const FIG_PARSE = FIG_NOTE_RE;
const HEADING_LINE = /^([\s　]*)(.+?)［＃「(.+?)」は(大|中|小)見出し］$/u;
const LEVEL = { 大: 'large', 中: 'medium', 小: 'small' };
const RANK = { small: 1, medium: 2, large: 3 };
const HAN = '\\p{Script=Han}々〆〇ヶヵ';
const RUBY_RE = new RegExp(`[|｜]([^|｜《》\\n]+)《[^》\\n]*》|([${HAN}]+)《[^》\\n]*》`, 'gu');

/** ルビの記法を外した字（見出しの注記の「」の中と比べる） */
const plain = (s) => s.replace(RUBY_RE, (_, a, b) => a ?? b);
const stripQuotes = (s) => s.replace(/^『(.+)』$/u, '$1');

/** 一行の種類 */
function classify(line) {
  const t = line.replace(/[ \t\r]+$/, '');
  if (!t.trim()) return { kind: 'blank' };
  const s = t.trim();
  const b = s.match(BREAK_LINE);
  if (b) return { kind: 'break', to: BREAK_KIND[b[1]] };
  if (CENTER_LINE.test(s)) return { kind: 'center' };
  if (FIG_LINE.test(s)) return { kind: 'fig' };
  const h = t.match(HEADING_LINE);
  if (h && plain(h[2].trim()) === h[3]) {
    return { kind: 'heading', level: LEVEL[h[4]], indent: [...h[1]].filter((c) => c === '　').length, text: h[2].trim() };
  }
  return { kind: 'text' };
}

const mostCommon = (arr, key) => {
  const n = new Map();
  for (const a of arr) n.set(key(a), (n.get(key(a)) ?? 0) + 1);
  let best = null;
  for (const a of arr) if (!best || n.get(key(a)) > n.get(key(best))) best = a;
  return best ? { item: best, count: n.get(key(best)), kinds: n } : null;
};
const formKey = (h) => `${h.level}|${h.indent}|${h.before}|${h.after}`;
const formText = (h) => `${{ large: '大', medium: '中', small: '小' }[h.level]}見出し・字下げ ${h.indent}・前の空行 ${h.before}・後ろの空行 ${h.after}`;

/** 目次の行（「題　　　　五頁」）から題を取り出す */
const tocEntry = (line) => line.replace(/[\s　]*[〇一二三四五六七八九十百千\d０-９]+頁[\s　]*$/u, '').trim();

/**
 * 縦式の一枚を読み、部と話に分ける（ファイルには書かない）。
 * @param {string} raw テキストの中身
 * @param {{ title?: string }} opts title: 書名（無ければ扉か奥付の見出しから読む）
 */
export function parseTateshiki(raw, opts = {}) {
  const lines = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t\r]+$/, ''));
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const info = lines.map(classify);
  const removed = []; // { what, line（1 始まり）, text }
  const notes = []; // 人に見せる知らせ
  const at = (i) => ({ line: i + 1, text: lines[i] });

  // 見出しごとに、前後の空行の数と、前（空行・絵・左右中央を飛ばして）に区切りがあるか
  const heads = [];
  info.forEach((x, i) => {
    if (x.kind !== 'heading') return;
    let before = 0;
    while (i - 1 - before >= 0 && info[i - 1 - before].kind === 'blank') before++;
    let after = 0;
    while (i + 1 + after < info.length && info[i + 1 + after].kind === 'blank') after++;
    // 前の区切り：空行・絵・左右中央・区切りを遡る
    let j = i - 1;
    const breaks = [];
    let center = false;
    while (j >= 0 && ['blank', 'fig', 'center', 'break'].includes(info[j].kind)) {
      if (info[j].kind === 'break') breaks.unshift(info[j].to);
      if (info[j].kind === 'center') center = true;
      j--;
    }
    // 後ろ：空行・絵を飛ばした次の行
    let k = i + 1;
    while (k < info.length && ['blank', 'fig'].includes(info[k].kind)) k++;
    heads.push({
      i, ...x, before, after, breaks, center,
      afterBreak: breaks.length > 0 || j < 0,
      regionStart: j + 1, // 前の中身の次の行（区切り・空行・絵の始まり）
      nextKind: k < info.length ? info[k].kind : 'end',
      next: k,
    });
  });

  // 書名：渡された物 → 扉（最初の頁の大見出し）→ 奥付の『書名』の大見出し
  const title = opts.title
    ?? heads.find((h) => h.level === 'large' && h.regionStart === 0)?.text
    ?? (heads.findLast((h) => h.level === 'large' && /^『.+』$/u.test(h.text)) ? stripQuotes(heads.findLast((h) => h.level === 'large' && /^『.+』$/u.test(h.text)).text) : null);
  if (!title) throw new Error('書名が分かりません（扉にも奥付にも書名の見出しがありません）。title を渡してください');
  const isBookTitle = (h) => plain(stripQuotes(h.text)) === plain(title);
  const isToc = (h) => h.text.replace(/[\s　]/g, '') === '目次';

  // 部の頭：見出しのすぐ後ろがまた見出し（話の題）の物、または左右中央の頁にその見出しだけがある物
  const usable = heads.filter((h) => !isBookTitle(h) && !isToc(h));
  const isPartInline = (h) => h.afterBreak && h.nextKind === 'heading' && !isBookTitle(heads.find((x) => x.i === h.next)) && RANK[h.level] >= RANK[heads.find((x) => x.i === h.next).level];
  const isPartPage = (h) => h.afterBreak && h.center && h.nextKind === 'break';
  const partHeads = usable.filter((h) => isPartInline(h) || isPartPage(h));
  const partSet = new Set(partHeads.map((h) => h.i));

  // ふつうの題の形：話の頭の見出し（区切りの後ろか、部の頭の直後）で、いちばん多い形
  const epCands = usable.filter((h) => !partSet.has(h.i) && (h.afterBreak || heads.some((p) => partSet.has(p.i) && p.next === h.i)));
  const common = mostCommon(epCands.length ? epCands : usable.filter((h) => !partSet.has(h.i)), formKey);
  if (!common) throw new Error('話の見出し（［＃「…」は中見出し］など）が一つもありません。今は見出しの注記で話を分けます');
  const normal = common.item;
  const isNormal = (h) => formKey(h) === formKey(normal);
  const isEpisodeHead = (h) => !partSet.has(h.i) && (isNormal(h) || (h.afterBreak && RANK[h.level] >= RANK[normal.level]) || heads.some((p) => partSet.has(p.i) && p.next === h.i));
  const bounds = usable.filter((h) => partSet.has(h.i) || isEpisodeHead(h));
  if (!bounds.length) throw new Error('話の頭が見つかりません');

  // 前付け（最初の話・部の頭より前）：頁に分け、扉・目次を外す
  const frontEnd = bounds[0].regionStart;
  const pages = [[]];
  for (let i = 0; i < frontEnd; i++) {
    if (info[i].kind === 'break') pages.push([]);
    else pages.at(-1).push(i);
  }
  let tocAt = -1;
  const tocTitles = [];
  const pageKind = pages.map((pg, pi) => {
    const hs = heads.filter((h) => pg.includes(h.i));
    const solid = pg.filter((i) => info[i].kind !== 'blank');
    if (!solid.length) return 'empty';
    if (hs.some(isToc)) {
      tocAt = pi;
      const h = hs.find(isToc);
      for (const i of pg) if (i > h.i && info[i].kind === 'text') tocTitles.push(tocEntry(lines[i]));
      return 'toc';
    }
    if (hs.some(isBookTitle)) return 'title';
    if (solid.every((i) => ['fig', 'center'].includes(info[i].kind))) return 'figure';
    return 'other';
  });
  // 書名の扉の絵：扉の頁にある絵、または（字の扉が無い本で）目次より前の最初の絵。縦式では絵の注記は一頁まるごとの絵
  const figOf = (i) => {
    const m = lines[i].match(FIG_PARSE);
    return m ? { file: m[2].trim(), caption: m[1].trim(), line: i + 1 } : null;
  };
  const figures = []; // 原稿に残した絵の注記 { file, line, where }
  let titleImage = null;
  const hasTitlePage = pageKind.includes('title');
  pages.forEach((pg, pi) => {
    if (titleImage) return;
    const k = pageKind[pi];
    const figs = pg.filter((i) => info[i].kind === 'fig');
    if (!figs.length) return;
    if (k === 'title' || (!hasTitlePage && (tocAt < 0 || pi < tocAt) && k !== 'toc')) {
      titleImage = figOf(figs[0]);
      info[figs[0]] = { kind: 'used' };
    }
  });
  const leading = [];
  const frontPages = []; // 目次より前の、扉でも目次でもない頁（扉と目次の間に置く）
  pages.forEach((pg, pi) => {
    const k = pageKind[pi];
    const solid = pg.filter((i) => !['blank', 'used'].includes(info[i].kind));
    if (k === 'empty' || !solid.length) return;
    if (k === 'title') {
      removed.push({ what: '扉の字（道具が扉を出す）', ...at(solid[0]), lines: solid.map((i) => lines[i]) });
      return;
    }
    if (k === 'toc') { removed.push({ what: '手打ちの目次（道具が目次を出す）', ...at(solid[0]), lines: solid.map((i) => lines[i]) }); return; }
    const to = tocAt >= 0 && pi < tocAt ? frontPages : leading;
    if (to.length) to.push('［＃改ページ］');
    for (const i of pg) {
      if (info[i].kind === 'used') continue;
      if (info[i].kind === 'fig') figures.push({ ...figOf(i), where: to === frontPages ? '扉と目次の間の頁' : '目次の後ろの前付け' });
      to.push(lines[i]);
    }
  });
  const trim = (arr) => {
    let a = 0;
    let b = arr.length;
    while (a < b && !arr[a].trim()) a++;
    while (b > a && !arr[b - 1].trim()) b--;
    return arr.slice(a, b);
  };
  const trimEnd = (arr) => {
    let b = arr.length;
    while (b > 0 && !arr[b - 1].trim()) b--;
    return arr.slice(0, b);
  };

  // 部と話
  const parts = [];
  const newPart = (t, h) => {
    const p = { title: t, head: h ?? null, episodes: [] };
    parts.push(p);
    return p;
  };
  let part = null;
  const leadBody = trim(leading);
  if (leadBody.length) {
    part = newPart(null, null);
    part.episodes.push({ title: '', keepHeading: false, body: leadBody, leading: true, src: null });
  }
  bounds.forEach((h, bi) => {
    // 頭の前の絵：部の頭の最初の絵は章扉の絵、話の頭の絵は原稿の頭に残す（紙面では題の行より前の、一頁まるごとの絵）
    const headFigs = [];
    for (let i = h.regionStart; i < h.i; i++) if (info[i].kind === 'fig') headFigs.push(i);
    if (partSet.has(h.i)) {
      // 最初の部の頭で、前付けの話しかまだ無ければ、その部に名前を付ける（前付けの話は部の頭に置く）
      if (part && part.title === null && part.episodes.every((e) => e.leading)) {
        part.title = h.text;
        part.head = h;
      } else part = newPart(h.text, h);
      if (headFigs.length) part.cover = figOf(headFigs[0]);
      // 二枚目からは、置き場が無いので外す（部の頭に絵が二枚続く形は、まだ見ていない）
      for (const i of headFigs.slice(1)) removed.push({ what: `部「${h.text}」の頭の二枚目の絵（章扉は一枚だけ）`, ...at(i) });
      return;
    }
    if (!part) part = newPart(null, null);
    const end = bi + 1 < bounds.length ? bounds[bi + 1].regionStart : lines.length;
    const keep = !isNormal(h);
    const startAt = keep ? h.i - h.before : h.i + 1;
    const body = [];
    for (let i = startAt; i < end; i++) {
      if (info[i].kind === 'fig') figures.push({ ...figOf(i), where: `話「${h.text}」の中` });
      body.push(lines[i]);
    }
    const prevHeadIsPart = bi > 0 && partSet.has(bounds[bi - 1].i) && bounds[bi - 1].next === h.i;
    // 頭の前の左右中央は、注記のまま残す見出しの時だけ写す
    if (h.center && !prevHeadIsPart) {
      if (keep) body.unshift('［＃ページの左右中央］');
      else notes.push(`話「${h.text}」の題の頁は左右中央でしたが、ふつうの題の形で組むので外しました`);
    }
    // 話の頭の絵（題の前）：原稿の頭に注記のまま置く（紙面では題の行より前に一頁）
    const lead = headFigs.map((i) => {
      figures.push({ ...figOf(i), where: `話「${h.text}」の頭（題の前）` });
      return lines[i];
    });
    part.episodes.push({
      title: h.text,
      keepHeading: keep,
      form: keep ? formText(h) : null,
      // 注記のまま残す見出しは、前の空行（紙面の前の空き）ごと残す
      body: [...lead, ...(keep ? trimEnd(body) : trim(body))],
      breaks: prevHeadIsPart || part.episodes.length === 0 ? null : h.breaks,
      src: h.i + 1,
    });
  });
  // 名前の無い部（部が一つの本）：書名を部の名前に
  parts.forEach((p, pi) => { if (p.title === null) p.title = parts.length === 1 ? title : `第${pi + 1}部`; });

  // 話の間の形：一話目以外の、前の区切りでいちばん多い物
  const kindOf = (b) => (b.length === 0 ? 'run-in' : b.length === 1 ? b[0] : 'hand');
  const between = parts.flatMap((p) => p.episodes.filter((e) => e.breaks));
  const brk = mostCommon(between.filter((e) => kindOf(e.breaks) !== 'hand'), (e) => kindOf(e.breaks));
  const episodeBreak = brk ? kindOf(brk.item.breaks) : 'page';
  let handBlanks = 0;
  for (const e of between) {
    const k = kindOf(e.breaks);
    if (k === episodeBreak) continue;
    if ((k === 'recto' || k === 'verso') && episodeBreak !== 'run-in') {
      // 決まりより強い区切り（改丁・改見開き）は、原稿の頭に注記のまま置く（紙面では題の前に効く）
      e.body.unshift(BREAK_NOTE[k]);
      notes.push(`話「${e.title}」の前は ${BREAK_NOTE[k]}（本の決まりは ${episodeBreak}）。原稿の頭に注記のまま置きました`);
    } else if (k === 'hand' && episodeBreak === 'page' && e.breaks.every((b) => b === 'page')) {
      // 手で入れた白頁：一つ目の区切りは本の決まり（改ページ）が受け持ち、二つ目からを原稿の頭に残す（組むと、その数だけ白頁になる）
      const extra = e.breaks.length - 1;
      e.body.unshift(...Array.from({ length: extra }, () => BREAK_NOTE.page));
      handBlanks += extra;
      notes.push(`話「${e.title}」の前は［＃改ページ］が ${e.breaks.length} つ続いていました（手で入れた白頁 ${extra} 枚）。二つ目からを原稿の頭に残し、白頁として組みます`);
    } else if (k === 'hand') {
      notes.push(`話「${e.title}」の前は区切りが ${e.breaks.length} つ続いていました（${e.breaks.map((b) => BREAK_NOTE[b]).join('')}。手で入れた白頁）。奇数・偶数のどちらに合わせたのかは取り込みでは決められないので、本の決まり（${episodeBreak}）で組みます`);
    } else {
      notes.push(`話「${e.title}」の前は ${k === 'run-in' ? '区切り無し（追い込み）' : BREAK_NOTE[k]} でしたが、本の決まり（${episodeBreak}）で組みます`);
    }
  }

  // 部の名前の行の形（部の頭が見出しの行の本だけ）
  const inlineParts = partHeads.filter(isPartInline).map((h) => ({ ...h, after: h.next - h.i - 1 }));
  const partForm = mostCommon(inlineParts, formKey)?.item ?? null;

  // 目次との照らし合わせ
  const squash = (s) => plain(s).replace(/[\s　]/gu, '');
  const found = new Set([...parts.map((p) => p.title), ...parts.flatMap((p) => p.episodes.map((e) => e.title))].map(squash));
  const tocMissing = tocTitles.filter((t) => t && !found.has(squash(t)));
  if (tocMissing.length) notes.push(`手打ちの目次にあって、部・話の頭に見つからなかった題: ${tocMissing.join('／')}`);

  return {
    title,
    parts,
    episodeHeading: { level: normal.level, indent: normal.indent, before: normal.before, after: normal.after },
    episodeHeadingCount: common.count,
    partHeading: partForm ? { level: partForm.level, indent: partForm.indent, before: partForm.before, after: partForm.after } : null,
    episodeBreak,
    tocTitles,
    titleImage,
    frontPages: trim(frontPages),
    figures,
    handBlanks,
    removed,
    notes,
  };
}

/**
 * 縦式の一枚を、本棚に工房の本として取り込む。
 * @param {string} txtPath 縦式が書き出したテキスト（UTF-8）
 * @param {string} shelfDir 本棚（本のフォルダを作る所）
 * @param {{ slug: string, title?: string, template?: string, book?: object }} opts
 *   slug: 本のフォルダ名（半角の英小文字・数字・ハイフン）。title: 書名（無ければ原稿の扉か奥付から）
 *   template: 土台にするテンプレート（既定 tate-a6）。book: 本の設定の上書き（layout は中の項目ごとに重ねる）
 * @returns {{ dir: string, book: object, contents: object, report: object }}
 * 作るファイル: <本>/book.json・<本>/contents.json・<本>/manuscript/0001.md …・<本>/tateshiki-import.json（取り込みの控え）
 */
export function importTateshiki(txtPath, shelfDir, opts = {}) {
  const slug = String(opts.slug ?? '');
  if (!SLUG_RE.test(slug)) throw new Error('フォルダ名は、半角の英小文字・数字・ハイフンで 40 字まで（頭は英数字）にしてください');
  const tplId = opts.template ?? 'tate-a6';
  const tplFile = path.join(TEMPLATES, `${tplId}.json`);
  if (!fs.existsSync(tplFile)) throw new Error(`テンプレートがありません: ${tplId}`);
  const tpl = JSON.parse(fs.readFileSync(tplFile, 'utf8'));
  if (!tpl.ready || !tpl.book) throw new Error(`このテンプレートは、まだ組めません: ${tpl.label}`);
  const dir = path.join(shelfDir, slug);
  if (fs.existsSync(dir)) throw new Error(`同じフォルダ名の本が、もうあります: ${slug}`);

  const r = parseTateshiki(fs.readFileSync(txtPath, 'utf8'), { title: opts.title });
  const over = opts.book ?? {};
  const book = {
    title: r.title,
    template: tplId,
    ...tpl.book,
    // 縦式の空行は紙面の空き行（そのまま組む）
    blankLines: 'keep',
    episodeBreak: r.episodeBreak,
    showEpisodeTitles: true,
    episodeHeading: r.episodeHeading,
    ...(r.partHeading ? { partHeading: r.partHeading } : {}),
    ...over,
    layout: { ...(tpl.book.layout ?? {}), ...(over.layout ?? {}) },
    source: { dir: 'manuscript' },
  };
  delete book.parts; // 部の並びは目録が持つ

  const order = [];
  const contents = { order, parts: {}, episodes: {} };
  let n = 0;
  const files = [];
  r.parts.forEach((p, pi) => {
    const id = `p${pi + 1}`;
    contents.parts[id] = p.title;
    const eps = [];
    for (const e of p.episodes) {
      const name = String(++n).padStart(4, '0');
      eps.push(name);
      contents.episodes[name] = e.title;
      files.push({ name, body: e.body.join('\n') + '\n' });
    }
    order.push({ part: id, episodes: eps });
  });

  // 絵：本のフォルダの images/ に、注記のファイル名で置く（取り込みでは絵を写さない。どこにあるかは道具には分からない）
  const img = (f) => `images/${path.basename(f.file)}`;
  if (r.titleImage) book.titleImage = img(r.titleImage);
  const covers = Object.fromEntries(r.parts.map((p, pi) => [`p${pi + 1}`, p.cover]).filter(([, c]) => c).map(([id, c]) => [id, img(c)]));
  if (Object.keys(covers).length) book.partCovers = covers;
  // 扉と目次の間の頁（扉の裏の注意書きなど）
  if (r.frontPages.length) {
    book.frontPages = ['front-1'];
    files.push({ name: 'front-1', body: r.frontPages.join('\n') + '\n' });
  }
  const wanted = [...new Set([r.titleImage, ...r.parts.map((p) => p.cover), ...r.figures].filter(Boolean).map((f) => path.basename(f.file)))];
  if (wanted.length) {
    r.notes.push(`絵 ${wanted.length} 枚（扉 ${r.titleImage ? 1 : 0}・章扉 ${Object.keys(covers).length}・本文の中 ${new Set(r.figures.map((f) => f.file)).size}）を、本のフォルダの images/ に注記のファイル名で置いてください: ${wanted.join('、')}（無ければ、扉と章扉は字で、本文の中の絵は枠だけの頁で組みます）`);
  }
  if (r.frontPages.length) r.notes.push('目次より前の頁（扉の裏の注意書きなど）を manuscript/front-1.md に写し、扉と目次の間に組みます（本の設定 frontPages）');

  fs.mkdirSync(path.join(dir, 'manuscript'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(dir, 'manuscript', `${f.name}.md`), f.body, { flag: 'wx' });
  fs.writeFileSync(path.join(dir, 'contents.json'), JSON.stringify(contents, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'book.json'), JSON.stringify(book, null, 2) + '\n');
  let serial = 0;
  const report = {
    source: path.basename(txtPath),
    title: r.title,
    episodeBreak: r.episodeBreak,
    episodeHeading: r.episodeHeading,
    episodeHeadingCount: r.episodeHeadingCount,
    partHeading: r.partHeading,
    parts: r.parts.map((p, pi) => ({
      id: `p${pi + 1}`,
      title: p.title,
      episodes: p.episodes.map((e) => ({
        serial: ++serial,
        file: String(serial).padStart(4, '0'),
        title: e.title,
        ...(e.leading ? { leading: true } : {}),
        ...(e.keepHeading ? { keepHeading: e.form } : {}),
        ...(e.src ? { sourceLine: e.src } : {}),
      })),
    })),
    tocTitles: r.tocTitles,
    // 残した物：扉の絵・章扉の絵・本文の中の絵の注記（どれも本のフォルダの images/ で同じ名前の絵を探す）・扉と目次の間の頁・手で入れた白頁
    kept: {
      titleImage: r.titleImage ? { file: r.titleImage.file, caption: r.titleImage.caption, sourceLine: r.titleImage.line } : null,
      partCovers: r.parts.map((p, pi) => (p.cover ? { part: `p${pi + 1}`, file: p.cover.file, caption: p.cover.caption, sourceLine: p.cover.line } : null)).filter(Boolean),
      figures: r.figures.map((f) => ({ file: f.file, caption: f.caption, sourceLine: f.line, where: f.where })),
      frontPages: r.frontPages.length ? { file: 'front-1', lines: r.frontPages } : null,
      handBlankPages: r.handBlanks,
    },
    removed: r.removed,
    notes: r.notes,
  };
  fs.writeFileSync(path.join(dir, 'tateshiki-import.json'), JSON.stringify(report, null, 2) + '\n');
  return { dir, book, contents, report };
}
