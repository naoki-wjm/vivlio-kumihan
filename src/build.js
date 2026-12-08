// 組版の下ごしらえ（原稿 → HTML・CSS・Vivliostyle の設定）と、CLI の呼び出し。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadManuscripts, bodyToHtml, splitFrontmatter } from './manuscript.js';
import { computeLayout, printCss, epubCss, screenWebkitCss, runningUses } from './layout.js';
import { titlePageHtml, tocHtml, partCoverHtml, partBodyHtml, frontPageHtml, figurePageHtml } from './render.js';
import { resolveSourceDir } from './source.js';
import { applyContents } from './contents.js';
import { planPart, fixedPartBodyHtml, planSummary, fitProblems } from './fixed.js';
import { generateYoko, yokoThemes } from './yoko/build.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const now = () => performance.now();
export const sec = (ms) => (ms / 1000).toFixed(2);

export function loadBook(arg) {
  let file = path.resolve(arg);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'book.json');
  const book = JSON.parse(fs.readFileSync(file, 'utf8'));
  book.configDir = path.dirname(file);
  book.slug = book.slug ?? path.basename(book.configDir);
  book.language ??= 'ja';
  // 原稿の場所は、本の設定フォルダからの道筋でも書ける（工房で作った本は "manuscript"）
  if (book.source?.dir) book.source.dir = path.resolve(book.configDir, book.source.dir);
  // 書名・部の名前の直し（目録 contents.json）を重ねる。話の題の直しは原稿を読む時に重ねる
  return applyContents(book);
}

/** 中身が変わった時だけ書く（組み直しの差分を小さくするため） */
export function writeIfChanged(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    const cur = fs.readFileSync(file);
    const next = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    if (cur.equals(next)) return false;
  }
  fs.writeFileSync(file, content);
  return true;
}

export function findBrowser(book) {
  if (process.env.KUMIHAN_BROWSER) return process.env.KUMIHAN_BROWSER;
  if (book.browser) return path.resolve(book.configDir, book.browser);
  const base = path.join(ROOT, '.browsers', 'chrome');
  if (!fs.existsSync(base)) return null;
  const dirs = fs.readdirSync(base).sort().reverse();
  for (const d of dirs) {
    for (const exe of ['chrome-win64/chrome.exe', 'chrome-linux64/chrome',
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing']) {
      const p = path.join(base, d, exe);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

export const hrefFor = (parts) => {
  const h = {
    part: (p) => `part-${p.id}.html`,
    body: (p) => `part-${p.id}-body.html`,
    episode: (ep) => `${h.body(parts[ep.partIndex - 1])}#ep-${ep.id}`,
    single: (ep) => `ep-${ep.id}.html`,
    fixed: (p) => `part-${p.id}-fixed.html`,
    singleFixed: (ep) => `ep-${ep.id}-fixed.html`,
  };
  return h;
};

/**
 * 絵の画素の横・縦を、ファイルの頭から読む（PNG・JPEG・GIF・WebP）。読めなければ null
 */
export function imageSize(buf) {
  try {
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (buf.length > 10 && buf.toString('latin1', 0, 4) === 'GIF8') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (buf.length > 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
      const kind = buf.toString('latin1', 12, 16);
      if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) }; }
      if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1];
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        // SOF（DHT・JPG・DAC を除く C0〜CF）に大きさがある
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch { /* 読めない絵は大きさ無しで敷く */ }
  return null;
}

/** 本のフォルダの絵の置き場（本文の中の絵の注記・取り込んだ本の扉と章扉の絵は、ここで注記のファイル名を探す） */
export const IMAGES_DIR = 'images';

/**
 * 原稿を読み、out/<本>/html/ に HTML、out/<本>/ に CSS を書く。
 * opts.source: "auto" | "copy" | "original"（原稿の写しと元のどちらから読むか）
 *
 * 絵（どれも HTML の横の images/ に写し、紙は頁の背景として縦横比を保って塗り足しまで敷く）：
 *   扉の絵: 本の設定 titleImage（本のフォルダからの道筋）。無ければ今まで通り字の扉
 *   章扉の絵: 部の設定 cover、または本の設定 partCovers: { 部のid: 道筋 }（目録で部を持つ本）
 *   本文の中の絵: 原稿の［＃…（ファイル名、横W×縦H）入る］。本のフォルダの images/ に同じ名前の絵を探す
 *   どれも、絵が見つからなければ組むのは止めずに知らせ（figure-missing）を出す。本文の絵の頁は枠とファイル名だけで置く
 * 扉と目次の間の頁: 本の設定 frontPages: [原稿のファイル名（拡張子なし）, …]。原稿の場所から読む。扉の次の頁から（柱・ノンブルなし）
 */
export function generate(book, opts = {}) {
  // 横書きの本は別の道（src/yoko/）。結果の形は同じ
  if (!isVertical(book)) return generateYoko(book, opts, { ROOT, writeIfChanged, imageSize, IMAGES_DIR, now });
  const warnings = [];
  const warn = (kind, detail) => warnings.push({ kind, detail });
  const t0 = now();
  const src = resolveSourceDir(book, opts.source ?? 'auto');
  const { parts, orderSource } = loadManuscripts(book, warn, src.dir);
  markColophon(parts);
  const outDir = path.join(ROOT, 'out', book.slug);
  const htmlDir = path.join(outDir, 'html');
  const layout = computeLayout(book.layout);
  const hrefOf = hrefFor(parts);
  // print-layout.css からの相対。CLI はテーマを「作業フォルダ/＜プロジェクトからの相対パス＞」に写し、
  // entryContext の画像は作業フォルダの直下に写すので、その位置関係で書く
  const cssUp = path.relative(path.relative(ROOT, outDir), '.').replace(/\\/g, '/');
  const studioHref = (s) => `/b/${encodeURIComponent(book.slug)}/book/${s.split('/').map(encodeURIComponent).join('/')}`;

  // 折り返し：縦書きの本は道具が決める（既定）。横書き・--browser-lines はブラウザ任せ（理由を出す）
  const lineMode = lineModeOf(book, opts);
  const own = lineMode.mode === 'own';
  // 歯止め：一頁の行数ぶんの行・一行の字数が判型に入らない時は、崩れた頁を組まずに止まる
  const fit = own ? fitProblems(layout) : [];
  if (fit.length) throw new Error(`自前の折り返しで組めません。本の設定の数字を直してください（今までの組み方で組むなら --browser-lines）：\n  ${fit.join('\n  ')}`);
  let plans = null;
  let written = 0;
  const produced = new Set();
  const w = (name, content) => {
    produced.add(name);
    if (writeIfChanged(path.join(htmlDir, name), content)) written++;
  };

  // 頁いっぱいの絵を HTML の横（images/）へ写す。見つからなければ null（知らせは呼ぶ側）
  const copyImage = (file) => {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    const buf = fs.readFileSync(file);
    const s = `images/${path.basename(file)}`;
    w(s, buf);
    return { src: s, href: path.posix.join(cssUp, s), size: imageSize(buf) };
  };
  // 本文の中の絵の控え（ファイル名ごとに一つ。紙の頁の名前 kh-fig-<番号> を付ける）
  const figures = new Map();
  const figureOf = (fig) => {
    const file = path.basename(fig.file);
    if (!figures.has(file)) {
      const img = copyImage(path.join(book.configDir, IMAGES_DIR, file));
      if (!img) warn('figure-missing', `絵が見つかりません（本のフォルダの ${IMAGES_DIR}/${file}）。絵の頁は枠だけで組みます`);
      figures.set(file, { cls: `kh-fig-${figures.size + 1}`, file, caption: fig.caption, exists: !!img, ...(img ?? {}) });
    }
    return figures.get(file);
  };
  const figureHtml = (fig, srcAt, o) => figurePageHtml(figureOf(fig), srcAt, o);
  const flowFigure = (fig, mark) => figurePageHtml(figureOf(fig), (mark.match(/data-kh-src="([^"]*)"/) ?? [])[1], {});
  const runningEpisode = runningUses(book, 'episode');
  // 章扉を出すか（本の設定 showPartCovers。既定 true）。出さない本は、部の頭の章扉の頁（字の章扉も絵の章扉も）を作らず、
  // 編の本文を偶数頁（見開きの右）から始める（themes/print.css の .kh-part-start）。目次の部の名前は本文の頭を指す
  const covers = partCoversShown(book);
  const coverOf = (p) => partCoverShown(book, p);
  const anyBare = parts.some((p) => !coverOf(p));

  // 扉の絵
  let titleImg = null;
  if (book.titleImage) {
    titleImg = copyImage(path.resolve(book.configDir, book.titleImage));
    if (!titleImg) warn('figure-missing', `扉の絵が見つかりません（${book.titleImage}）。字の扉で組みます`);
  }
  w('front-title.html', titlePageHtml(book, titleImg?.src ?? null));

  // 扉と目次の間の頁（扉の裏の注意書きなど）
  const front = [];
  for (const [k, name] of (Array.isArray(book.frontPages) ? book.frontPages : []).entries()) {
    const file = path.join(src.dir, `${String(name).replace(/\.md$/i, '')}.md`);
    if (!fs.existsSync(file)) { warn('missing-file', `扉と目次の間の頁の原稿が見つかりません: ${path.basename(file)}`); continue; }
    const { body, bodyLine } = splitFrontmatter(fs.readFileSync(file, 'utf8'));
    const fp = { id: `front-${k + 1}`, name: String(name).replace(/\.md$/i, ''), path: file, title: '', baseTitle: '', body, bodyLine, front: true };
    const paragraphs = bodyToHtml(body, { blankLines: book.blankLines, combineMarks: book.combineMarks, srcId: fp.id, lineOffset: bodyLine, figure: flowFigure }, (kd, d) => warn(kd, `${fp.name}: ${d}`));
    fp.href = `${fp.id}.html`;
    w(fp.href, frontPageHtml(book, fp, paragraphs));
    if (own) {
      // 扉（奇数頁）の次から。柱・ノンブルは出さない（部の頁の型を持たない）
      fp.fixedHref = `${fp.id}-fixed.html`;
      const plan = planPart(book, layout, { id: fp.id, title: '', episodes: [fp] }, { partHeading: false });
      w(fp.fixedHref, fixedPartBodyHtml(book, { id: fp.id, title: book.title }, plan, figureHtml, { extraClass: 'kh-front-page' }));
    }
    front.push(fp);
  }

  // 目次の部の名前が指す先：章扉。章扉を出さない本は編の本文の頭（自前の折り返しの紙と画面は道具が割った版、電子は段落の版）
  // 部ごとに決まる（本の設定 partCoverPages が showPartCovers より強い）
  let tocFlow = false;
  w('front-toc.html', tocHtml(book, parts, { ...hrefOf, part: (p) => (coverOf(p) ? hrefOf.part(p) : own ? hrefOf.fixed(p) : hrefOf.body(p)) }));
  if (own && anyBare) {
    w('front-toc-flow.html', tocHtml(book, parts, { ...hrefOf, part: (p) => (coverOf(p) ? hrefOf.part(p) : hrefOf.body(p)) }));
    tocFlow = true;
  }
  // 章扉の無い部の始まり方（本の設定 partStart。既定は見開きの右＝偶数頁）
  const startClassOf = (p) => (coverOf(p) ? '' : { verso: 'kh-part-start', recto: 'kh-part-start-recto', page: 'kh-part-start-page' }[partStartOf(book, p)]);
  // 自前の折り返しの時、編の本文の最初の頁が奇数頁か。次の頁から始める部は、前の編の終わりから数える（前が分からなければ偶数頁とみなす）
  let prevEndOdd = null;
  const lastPart = parts[parts.length - 1];
  for (const p of parts) {
    let coverSrc = null;
    const startClass = startClassOf(p);
    const cover = coverOf(p) ? p.cover ?? book.partCovers?.[p.id] : null;
    if (cover) {
      const img = copyImage(path.resolve(book.configDir, cover));
      if (!img) warn('figure-missing', `部「${p.title}」の章扉の絵が見つかりません（${cover}）。字の章扉で組みます`);
      else {
        coverSrc = img.src;
        p.coverSrc = coverSrc;
        p.coverHref = img.href;
        p.coverSize = img.size;
      }
    }
    if (coverOf(p)) w(hrefOf.part(p), partCoverHtml(book, p, coverSrc));
    const eps = p.episodes.map((ep) => {
      const paragraphs = bodyToHtml(ep.body, {
        blankLines: book.blankLines,
        combineMarks: book.combineMarks,
        srcId: ep.id,
        lineOffset: ep.bodyLine,
        figure: flowFigure,
      }, (k, d) => warn(k, `${ep.name}: ${d}`));
      ep.paragraphs = paragraphs.length;
      return { ep, paragraphs };
    });
    w(hrefOf.body(p), partBodyHtml(book, p, eps, { extraClass: startClass }));
    // 一話だけを組む試し用（--only 話id）。頁の位置は本番と違う
    for (const e of eps) w(hrefOf.single(e.ep), partBodyHtml(book, p, [e]));
    // 自前の折り返し：行と頁を道具が決めた本文。紙と見開きの画面だけが使う（電子は今まで通りの段落）
    if (own) {
      // 編の本文は、奇数頁の章扉の次（偶数頁）から始まる（章扉を出さない本も偶数頁から）。改丁・改見開きの白頁は、それを前提に道具が数える
      const st = coverOf(p) ? 'verso' : partStartOf(book, p);
      const firstPageOdd = st === 'recto' ? true : st === 'page' && prevEndOdd !== null ? !prevEndOdd : false;
      const plan = planPart(book, layout, p, { runningEpisode, firstPageOdd });
      prevEndOdd = (plan.pages.length % 2 === 1) === firstPageOdd;
      // 本の最後の頁（奥付など）は柱を出さない（本の設定 lastPageRunning: "none"）
      const lastPage = p === lastPart && book.lastPageRunning === 'none';
      w(hrefOf.fixed(p), fixedPartBodyHtml(book, p, plan, figureHtml, { extraClass: startClass, lastPage }));
      (plans ??= {})[p.id] = planSummary(plan);
      // 一話だけを組む時（--only 話id）は、その話だけの版も（1 頁目＝奇数頁から始まる）
      for (const e of eps) if (e.ep.id === opts.only) w(hrefOf.singleFixed(e.ep), fixedPartBodyHtml(book, p, planPart(book, layout, { ...p, episodes: [e.ep] }, { partHeading: false, firstPageOdd: true, runningEpisode }), figureHtml));
    }
  }
  if (plans) writeIfChanged(path.join(outDir, 'lines-plan.json'), JSON.stringify(plans));
  const figList = [...figures.values()].filter((f) => f.exists);
  w('../print-layout.css', printCss(layout, parts, book, {
    title: titleImg ? { href: titleImg.href, size: titleImg.size } : null,
    figures: figList.map((f) => ({ cls: f.cls, href: f.href, size: f.size })),
  }));
  w('../epub-layout.css', epubCss(layout, book));
  // 画面（studio）用: 絵の場所をサーバーの道筋（/b/<本のフォルダ名>/book/…）で書いた版
  w('../studio-layout.css', printCss(layout, parts.map((p) => ({ ...p, coverHref: p.coverSrc ? studioHref(p.coverSrc) : null })), book, {
    title: titleImg ? { href: studioHref(titleImg.src), size: titleImg.size } : null,
    figures: figList.map((f) => ({ cls: f.cls, href: studioHref(f.src), size: f.size })),
  }));
  w('../studio-webkit.css', screenWebkitCss());
  // 今回作らなかった HTML（話の削除・改名の名残）を html/ から消す
  for (const f of fs.readdirSync(htmlDir)) {
    if (f.endsWith('.html') && !produced.has(f)) fs.unlinkSync(path.join(htmlDir, f));
  }
  const genMs = now() - t0;

  // 組む範囲（--only）
  let scope = 'all';
  let entries = [
    { path: 'front-title.html', title: book.title },
    ...front.map((fp) => ({ path: fp.href, title: book.title })),
    { rel: 'contents', path: 'front-toc.html', title: book.tocTitle ?? '目次' },
  ];
  const partEntries = (p) => [
    ...(coverOf(p) ? [{ path: hrefOf.part(p), title: p.title }] : []),
    { path: hrefOf.body(p), title: p.title },
  ];
  if (opts.only) {
    const part = parts.find((p) => p.id === opts.only || String(p.index).padStart(2, '0') === opts.only);
    const ep = parts.flatMap((p) => p.episodes).find((e) => e.id === opts.only);
    if (part) { entries = partEntries(part); scope = `part-${part.id}`; }
    else if (ep) { entries = [{ path: hrefOf.single(ep), title: ep.title }]; scope = `ep-${ep.id}`; }
    else throw new Error(`--only に当たる編・話がありません: ${opts.only}`);
  } else {
    for (const p of parts) entries.push(...partEntries(p));
  }

  // front: 扉と目次の間の頁（{ id, name, path, href, fixedHref? }。画面の前付けの並びは 扉 → これ → 目次）
  // figures: 本文の中の絵（{ file, cls, exists, src? }）
  // covers: 章扉を出すか。tocFlow: 電子は目次を front-toc-flow.html に差し替える（章扉を出さない本の、段落の版を指す目次）
  return { parts, orderSource, warnings, outDir, htmlDir, layout, entries, scope, genMs, written, source: src, hrefOf, lineMode, ownLines: own, front, figures: [...figures.values()], covers, tocFlow };
}

/** 部の頭に章扉の頁を出すか（本の設定 showPartCovers。書かなければ出す） */
export function partCoversShown(book) {
  return book.showPartCovers !== false;
}

/**
 * 奥付の部：本の最後の部の名前が「奥付」で、その中の話の題もみな「奥付」の時（空白は見ない）。印 colophon を部と話に付ける。
 * 奥付の部は目次に載せず、章扉・柱・部の名前の行・話の題の行を出さない（ノンブルは出す）。始まりは前の頁の次から
 */
export function markColophon(parts) {
  const norm = (s) => String(s ?? '').replace(/[\s　]/g, '');
  const last = parts[parts.length - 1];
  const yes = !!last && norm(last.title) === '奥付' && last.episodes.length > 0 && last.episodes.every((ep) => norm(ep.title) === '奥付');
  for (const p of parts) {
    p.colophon = yes && p === last;
    for (const ep of p.episodes) ep.colophon = p.colophon;
  }
  return parts;
}

/** その部の頭に章扉を出すか。部ごとの指定（本の設定 partCoverPages: { 部のid: true|false }）が無ければ本の既定。奥付の部は出さない */
export function partCoverShown(book, part) {
  if (part.colophon) return false;
  const v = book.partCoverPages?.[String(part.id)];
  return typeof v === 'boolean' ? v : partCoversShown(book);
}

/** 章扉の無い部の始まり方（本の設定 partStart: { 部のid: "verso"|"recto"|"page" }）。verso＝見開きの右（偶数頁・既定）/ recto＝改丁（奇数頁）/ page＝次の頁 */
export function partStartOf(book, part) {
  if (part.colophon) return 'page';
  const v = book.partStart?.[String(part.id)];
  return ['verso', 'recto', 'page'].includes(v) ? v : 'verso';
}

/**
 * 折り返しをどちらが決めるか。
 *   own: 道具（src/linebreak.js・src/fixed.js）が行と頁を決める。縦書きの本の既定
 *   browser: 今まで通りブラウザ（Vivliostyle）に任せる。横書きの本・--browser-lines の時
 * @returns {{ mode: 'own'|'browser', reason: string, asked?: boolean }} reason は人に見せる理由（own の時は空）。asked は --browser-lines で選んだ時
 */
export function lineModeOf(book, opts = {}) {
  if (opts.browserLines) return { mode: 'browser', reason: '--browser-lines が付いています', asked: true };
  if (!isVertical(book)) return { mode: 'browser', reason: '横書きの本は、折り返しをブラウザに任せます' };
  return { mode: 'own', reason: '' };
}

/** 縦書きの本か。今の工房の紙面（themes/common.css）は縦書きだけで、横書きの本は writingMode に horizontal-tb と書く本 */
export function isVertical(book) {
  return !/^horizontal/i.test(book.writingMode ?? 'vertical-rl');
}

/** 組み方を一行で（どちらで組んだかを、組むたびに見せる） */
export function lineModeText(lineMode) {
  return lineMode.mode === 'own' ? '折り返し: 自前（行と頁を道具が決める）' : `折り返し: ブラウザ任せ（${lineMode.reason}）`;
}

/**
 * 電子の表紙にする絵の道筋。カバー（表）（本の設定 coverImage）、それが無ければ表紙（boardImage）。
 * コピー本はカバーを作らないことが多いので、表紙の絵だけでも電子の表紙になるように。どちらも無ければ null
 */
export function coverFile(book) {
  for (const key of ['coverImage', 'boardImage']) {
    if (!book[key]) continue;
    const f = path.resolve(book.configDir, book[key]);
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  return null;
}

/** 裏表紙の絵の道筋（本の設定 backCoverImage。本のフォルダからの道筋）。無ければ null */
export function backCoverFile(book) {
  return bookImageFile(book, 'backCoverImage');
}

/**
 * 本の設定の絵の道筋（本のフォルダからの道筋。無ければ null）。
 * coverImage＝カバー（表。電子の表紙にも）/ boardImage＝表紙（カバーが無ければ電子の表紙にも）/ boardBackImage＝裏表紙 / backCoverImage＝カバー（裏）
 */
export function bookImageFile(book, key) {
  if (!book[key]) return null;
  const f = path.resolve(book.configDir, book[key]);
  return fs.existsSync(f) && fs.statSync(f).isFile() ? f : null;
}

function copyCover(book, g) {
  const from = coverFile(book);
  const to = path.join(g.htmlDir, 'images', `cover${path.extname(from).toLowerCase()}`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  writeIfChanged(to, fs.readFileSync(from));
  return to;
}

export function writeConfig(book, g, format) {
  const themes = g.yoko ? yokoThemes(ROOT, g, format) : format === 'pdf'
    ? [path.join(ROOT, 'themes', 'common.css'), path.join(ROOT, 'themes', 'print.css'), path.join(g.outDir, 'print-layout.css')]
    : [path.join(ROOT, 'themes', 'common.css'), path.join(ROOT, 'themes', 'epub.css'), path.join(g.outDir, 'epub-layout.css')];
  // 自前の折り返しは紙だけ。本文を道具が割った版に差し替え、並べるだけの CSS を足す
  const fixed = g.ownLines && format === 'pdf';
  if (fixed) themes.push(path.join(ROOT, 'themes', 'fixed-lines.css'));
  const toFixed = new Map([
    ...(g.front ?? []).filter((fp) => fp.fixedHref).map((fp) => [fp.href, fp.fixedHref]),
    ...g.parts.map((p) => [g.hrefOf.body(p), g.hrefOf.fixed(p)]),
    ...g.parts.flatMap((p) => p.episodes).map((ep) => [g.hrefOf.single(ep), g.hrefOf.singleFixed(ep)]),
  ]);
  // 章扉を出さない本の電子は、段落の版を指す目次に
  const swap = fixed ? toFixed : format !== 'pdf' && g.tocFlow ? new Map([['front-toc.html', 'front-toc-flow.html']]) : new Map();
  const entries = g.entries.map((e) => (swap.has(e.path) ? { ...e, path: swap.get(e.path) } : e));
  // --browser-lines で組んだ紙は名前で分ける（既定の紙を上書きしない）
  const asked = format === 'pdf' && !!g.lineMode.asked;
  const suffix = `${g.scope === 'all' ? '' : `.${g.scope}`}${asked ? '.browser-lines' : ''}`;
  const outFile = path.join(g.outDir, `${book.slug}${suffix}.${format}`);
  const config = {
    title: book.title,
    author: book.author,
    language: book.language,
    // 縦書きは右綴じ（右から左へ頁を繰る）、横書きは左綴じ
    readingProgression: g.yoko ? 'ltr' : 'rtl',
    entryContext: g.htmlDir,
    entry: entries,
    theme: themes.map((t) => t.replace(/\\/g, '/')),
    output: [{ path: outFile.replace(/\\/g, '/'), format }],
    // CLI は作業フォルダの「親」に一時フォルダ（.vs-<時刻>）を作るので、PDF と EPUB を同時に組んでも
    // ぶつからないよう、親から分けておく
    workspaceDir: path.join(g.outDir, `.work-${format}${suffix}`, 'ws').replace(/\\/g, '/'),
    temporaryFilePrefix: `.vs-${format}-`,
    // 紙は版面の自動生成 CSS が @page size を持つ。CLI の size はそれに合わせるだけ
    ...(format === 'pdf' ? { size: `${g.layout.W}mm,${g.layout.H}mm` } : {}),
    // 表紙（本の設定 coverImage）は電子の表紙に。紙の表紙（カバー）は入稿が別なので、PDF には入れない
    // 絵は組む HTML の置き場（entryContext）へ写してから渡す（外に置いたままだと EPUB に入らない）
    ...(format !== 'pdf' && coverFile(book) ? { cover: { src: copyCover(book, g).replace(/\\/g, '/'), name: book.title } } : {}),
  };
  const file = path.join(g.outDir, `vivliostyle.${format}${suffix}.config.mjs`);
  writeIfChanged(file, `// 自動生成（vivlio-kumihan）\nexport default ${JSON.stringify(config, null, 2)};\n`);
  return { file, outFile };
}

export function runVivliostyle(configFile, browser, label) {
  return new Promise((resolve, reject) => {
    const cli = path.join(ROOT, 'node_modules', '@vivliostyle', 'cli', 'dist', 'cli.js');
    const args = [cli, 'build', '-c', configFile, '--log-level', 'verbose'];
    if (browser) args.push('--executable-browser', browser);
    const t0 = now();
    const marks = [];
    const child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, FORCE_COLOR: '0' } });
    const onData = (buf) => {
      for (const line of buf.toString().split(/\r?\n/)) {
        const t = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
        if (!t) continue;
        const at = now() - t0;
        marks.push({ at, line: t });
        process.stdout.write(`  [${label} ${sec(at)}s] ${t}\n`);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => {
      const ms = now() - t0;
      if (code === 0) resolve({ ms, marks });
      else reject(new Error(`vivliostyle が終了コード ${code} で止まりました（${label}）`));
    });
  });
}
