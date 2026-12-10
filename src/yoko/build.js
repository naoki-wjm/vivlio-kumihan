// 横書きの本の組み方（縦書きとは別の道）。原稿（Markdown）→ HTML・CSS。Vivliostyle の設定と呼び出しは src/build.js と同じ物を使う。
// 縦書きの generate() と同じ形の結果を返すので、CLI・画面の鯖はそのまま扱える（違いは g.yoko が true な事）。
//   一つの原稿 = 一つの章（話）。部は本の設定 parts（工房で作った本は目録の order）。
//   折り返し・頁の切れ目はブラウザ任せ（行数・字数は持たない）。綴じは左。
import fs from 'node:fs';
import path from 'node:path';
import { loadManuscripts, splitFrontmatter } from '../manuscript.js';
import { resolveSourceDir } from '../source.js';
import { computeYokoLayout, yokoPrintCss, yokoEpubCss } from './layout.js';
import { markdownToHtml, leadingH1 } from './markdown.js';
import { yokoTitlePageHtml, yokoTocHtml, yokoPartCoverHtml, yokoChapterHtml, yokoPartBodyHtml } from './render.js';
import { escapeHtml } from '../ruby.js';
import { joinBookCss, OWN_CSS_NAME } from './bookcss.js';

const norm = (s) => String(s ?? '').replace(/[\s　]/g, '');

export const yokoHrefFor = (parts) => {
  const h = {
    part: (p) => `part-${p.id}.html`,
    chapter: (ep) => `ch-${ep.id}.html`,
    // 画面（見開き）用：部の章を一枚にまとめた物（縦書きの名前と揃える。鯖は部ごとに一枚を読む）
    body: (p) => `part-${p.id}-body.html`,
    episode: (ep) => h.chapter(ep),
    single: (ep) => h.chapter(ep),
    fixed: (p) => h.body(p),
    singleFixed: (ep) => h.chapter(ep),
  };
  return h;
};

/** 章の種類：奥付（題が「奥付」）は柱なし・目次に載せない。前付け（本の設定 frontMatter に名前のある原稿）は目次の後・ノンブルだけ */
function chapterKind(book, ep) {
  if (norm(ep.title) === '奥付' || /^colophon$/i.test(ep.name)) return 'colophon';
  return 'chapter';
}

/** 章の始まり（本の設定 chapterStart: "page"＝次の頁から（既定）/ "recto"＝右の頁（奇数頁）から） */
export function chapterStartOf(book) {
  return book.chapterStart === 'recto' ? 'recto' : 'page';
}

/**
 * 原稿を読み、out/<本>/html/ に HTML、out/<本>/ に CSS を書く。src/build.js の generate() から呼ばれる。
 * deps: src/build.js の持ち物（循環 import を避けて渡す）{ ROOT, writeIfChanged, imageSize, IMAGES_DIR, now }
 */
/** 横書きの部の扉を出すか：部が二つ以上で、名前のある部だけ（本の設定 partCoverPages・showPartCovers で消せる）。絵の欄も同じ決まりを使う */
export function yokoPartCoverShown(book, p, parts) {
  const named = String(p.title ?? '').trim() !== '';
  return parts.length > 1 && named && (book.partCoverPages?.[String(p.id)] ?? book.showPartCovers ?? true);
}

export function generateYoko(book, opts, deps) {
  const { ROOT, writeIfChanged, imageSize, IMAGES_DIR, now } = deps;
  const warnings = [];
  const warn = (kind, detail) => warnings.push({ kind, detail });
  const t0 = now();
  const src = resolveSourceDir(book, opts.source ?? 'auto');
  const { parts, orderSource } = loadManuscripts(book, warn, src.dir);
  const outDir = path.join(ROOT, 'out', book.slug);
  const htmlDir = path.join(outDir, 'html');
  const layout = computeYokoLayout(book.layout);
  const hrefOf = yokoHrefFor(parts);
  const cssUp = path.relative(path.relative(ROOT, outDir), '.').replace(/\\/g, '/');
  const studioHref = (s) => `/b/${encodeURIComponent(book.slug)}/book/${s.split('/').map(encodeURIComponent).join('/')}`;
  let written = 0;
  const produced = new Set();
  const w = (name, content) => {
    produced.add(name);
    if (writeIfChanged(path.join(htmlDir, name), content)) written++;
  };
  const copyImage = (file) => {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    const buf = fs.readFileSync(file);
    const s = `images/${path.basename(file)}`;
    w(s, buf);
    return { src: s, href: path.posix.join(cssUp, s), size: imageSize(buf) };
  };
  // 本文の絵：本のフォルダの images/ を丸ごと HTML の横へ写す（原稿は images/<名前> で指す。Obsidian の ![[名前]] もそこへ）
  const imgDir = path.join(book.configDir, IMAGES_DIR);
  if (fs.existsSync(imgDir)) {
    for (const f of fs.readdirSync(imgDir)) {
      const full = path.join(imgDir, f);
      if (fs.statSync(full).isFile()) w(`images/${f}`, fs.readFileSync(full));
    }
  }
  const md = book.markdown ?? {};
  const mdOpts = {
    hardLineBreaks: md.hardLineBreaks ?? true,
    math: md.math ?? true,
    footnote: md.footnote ?? 'gcpm',
    obsidian: md.obsidian ?? true,
    speakerFaces: book.speakerFaces ?? true, // 表情の札（名［笑］）で絵を替えるか
    indentFill: book.paragraph === 'indent-fill', // 字下げの無い地の文の行に全角空白を足す
    speakers: book.speakers ?? null,
    // 話者のアイコン：本のフォルダからの道筋。images/ の外の絵は HTML の横の images/ へ写して指す
    iconHref: (icon) => {
      const s = String(icon).replace(/\\/g, '/');
      if (s.startsWith(`${IMAGES_DIR}/`)) return s;
      const img = copyImage(path.resolve(book.configDir, s));
      if (!img) { warn('figure-missing', `話者のアイコンが見つかりません（${s}）`); return s; }
      return img.src;
    },
  };
  // 章の番号（本の設定 chapterLabel: "第{n}章" など。書かなければ番号を出さない）。前書き・後書きの類は数えない
  const label = typeof book.chapterLabel === 'string' && book.chapterLabel.includes('{n}') ? book.chapterLabel : null;
  const UNNUMBERED = /^(はじめに|まえがき|前書き|序|序章|序文|プロローグ|エピローグ|あとがき|後書き|おわりに|終わりに|付録.*|奥付|献辞|謝辞|参考文献|索引)/;
  let chapterNo = 0;

  // 扉
  let titleImg = null;
  if (book.titleImage) {
    titleImg = copyImage(path.resolve(book.configDir, book.titleImage));
    if (!titleImg) warn('figure-missing', `扉の絵が見つかりません（${book.titleImage}）。字の扉で組みます`);
  }
  w('front-title.html', yokoTitlePageHtml(book, titleImg?.src ?? null));

  // 扉と目次の間の頁（本の設定 frontPages。献辞・注意書きなど）
  const front = [];
  for (const [k, name] of (Array.isArray(book.frontPages) ? book.frontPages : []).entries()) {
    const file = path.join(src.dir, `${String(name).replace(/\.md$/i, '')}.md`);
    if (!fs.existsSync(file)) { warn('missing-file', `扉と目次の間の頁の原稿が見つかりません: ${path.basename(file)}`); continue; }
    const { body, bodyLine } = splitFrontmatter(fs.readFileSync(file, 'utf8'));
    const fp = { id: `front-${k + 1}`, name: String(name).replace(/\.md$/i, ''), path: file, title: '', baseTitle: '', body, bodyLine, front: true };
    fp.href = `${fp.id}.html`;
    const html = markdownToHtml(body, { ...mdOpts, srcId: fp.id, lineOffset: bodyLine });
    w(fp.href, yokoChapterHtml(book, { id: 'front' }, fp, html, { kind: 'front-page' }));
    front.push(fp);
  }

  // 章
  const showTitles = book.showEpisodeTitles ?? true;
  // 部の番号（本の設定 partLabel: "第{n}部"。名前の無い部・扉の無い部は数えない）
  const partLabel = typeof book.partLabel === 'string' && book.partLabel.includes('{n}') ? book.partLabel : null;
  let partNo = 0;
  for (const p of parts) {
    const named = String(p.title ?? '').trim() !== '';
    p.labelHtml = partLabel && named && parts.length > 1 && (book.partCoverPages?.[String(p.id)] ?? book.showPartCovers ?? true)
      ? `<p class="yk-part-label">${escapeHtml(partLabel.replace('{n}', String(++partNo)))}</p>` : '';
    // 部の扉：部が二つ以上の本だけ（本の設定 showPartCovers・partCoverPages で消せる）。絵は部の cover か partCovers
    p.hasCover = yokoPartCoverShown(book, p, parts);
    let coverSrc = null;
    const cover = p.hasCover ? (p.cover ?? book.partCovers?.[p.id] ?? null) : null;
    if (cover) {
      const img = copyImage(path.resolve(book.configDir, cover));
      if (!img) warn('figure-missing', `部「${p.title}」の扉の絵が見つかりません（${cover}）。字の扉で組みます`);
      else { coverSrc = img.src; p.coverHref = img.href; p.coverSrcStudio = studioHref(img.src); p.coverSize = img.size; }
    }
    if (p.hasCover) w(hrefOf.part(p), yokoPartCoverHtml(book, p, coverSrc));
    const chapters = [];
    for (const ep of p.episodes) {
      ep.kind = chapterKind(book, ep);
      ep.colophon = ep.kind === 'colophon';
      const h1 = leadingH1(ep.body);
      // 題：原稿の頭に # の見出しがあれば、それが紙面の題（道具は足さない）。無ければ目録・ファイル名の題を道具が足す
      const addHeading = !h1 && showTitles && !ep.colophon && String(ep.title ?? '') !== '';
      ep.titleInBody = !!h1;
      ep.runningTitle = ep.title;
      const html = markdownToHtml(ep.body, { ...mdOpts, srcId: ep.id, lineOffset: ep.bodyLine });
      // 章の中の見出し（##）：目次の二段目に使う
      // 章の中のいちばん上の段の見出し（## が無く ### で節を書いた原稿なら ###）
      const subLevel = [2, 3, 4].find((n) => new RegExp(`<h${n}[\\s>]`).test(html));
      ep.headings = subLevel
        ? [...html.matchAll(new RegExp(`<h${subLevel} id="([^"]+)"[^>]*>([\\s\\S]*?)<\\/h${subLevel}>`, 'g'))].map((m) => ({ id: m[1], html: m[2].replace(/<(?!\/?(ruby|rt|em|strong|code)\b)[^>]+>/g, '') }))
        : [];
      ep.start = chapterStartOf(book);
      // 番号：本の設定 chapterLabels: { 原稿のファイル名: "プロローグ"（その字を番号の代わりに。数えない）| false（出さない） }。
      // 書いていない章は chapterLabel で数える。題が前書き・後書きの類なら数えない
      const own = book.chapterLabels?.[ep.name];
      const numbered = label && own === undefined && ep.kind === 'chapter' && !UNNUMBERED.test(norm(ep.title));
      ep.label = typeof own === 'string' && own ? own : numbered ? label.replace('{n}', String(++chapterNo)) : null;
      const labelHtml = ep.label ? `<span class="kh-chapter-label">${escapeHtml(ep.label)}</span>` : '';
      // 題の中の改行（目録に \n で書く）は、折れ目の指定として <br> に
      ep.titleHtml = `${labelHtml}${escapeHtml(ep.title).replace(/\n/g, '<br>')}`;
      const headingHtml = addHeading ? ep.titleHtml : null;
      // 原稿に # の題がある章も、番号は題の上に（目次と紙面を揃える）
      let body = h1 && labelHtml ? html.replace(/<h1\b([^>]*)>/, (m) => `${m}${labelHtml}`) : html;
      // 原稿の # の題も、道具が足す題と同じ印（yk-chapter-title）を付ける。本の CSS で章の題を一つの書き方で直せるように
      if (h1 && !ep.colophon) body = body.replace(/<h1\b(?![^>]*\bclass=)/, '<h1 class="yk-chapter-title"');
      // 書き手（アンソロジーの「文・名前」）：本の設定 credits: { 原稿のファイル名: "…" } か、原稿の頭書き credit。
      // 頭書きの writer_name などは内輪の呼び名のことがあるので使わない
      const credit = book.credits?.[ep.name] ?? ep.meta?.credit ?? null;
      ep.credit = typeof credit === 'string' && credit.trim() ? credit.trim() : null;
      if (ep.credit && h1) body = body.replace(/<\/h1>/, `</h1>\n<p class="kh-credit">${escapeHtml(ep.credit)}</p>`);
      w(hrefOf.chapter(ep), yokoChapterHtml(book, p, ep, body, { headingHtml, kind: ep.kind }));
      chapters.push({ ep, html: body, headingHtml });
    }
    // 画面（見開き）用の部の一枚
    w(hrefOf.body(p), yokoPartBodyHtml(book, p, chapters));
  }

  // 目次
  w('front-toc.html', yokoTocHtml(book, parts, hrefOf, { depth: book.tocDepth ?? 1 }));

  w('../print-layout.css', yokoPrintCss(layout, parts, book, { title: titleImg ? { href: titleImg.href, size: titleImg.size } : null }));
  w('../epub-layout.css', yokoEpubCss(layout, book));
  w('../studio-layout.css', yokoPrintCss(layout, parts.map((p) => ({ ...p, coverHref: p.coverSrcStudio ?? null })), book, {
    title: titleImg ? { href: studioHref(titleImg.src), size: titleImg.size } : null,
  }));
  // 画面が WebKit の時に足す CSS（縦書きの手当て。横書きには要らないので空）
  w('../studio-webkit.css', '/* 横書きの本では使わない */\n');
  // 本ごとの CSS（本の設定 css か book.css）：テーマの後ろに重ねる。本文の HTML と同じ所に置き、絵の道筋をそろえる
  const ownCss = joinBookCss(book, warn);
  if (ownCss) w(OWN_CSS_NAME, ownCss);
  else if (fs.existsSync(path.join(htmlDir, OWN_CSS_NAME))) fs.unlinkSync(path.join(htmlDir, OWN_CSS_NAME));
  for (const f of fs.readdirSync(htmlDir)) {
    if (f.endsWith('.html') && !produced.has(f)) fs.unlinkSync(path.join(htmlDir, f));
  }
  const genMs = now() - t0;

  let scope = 'all';
  let entries = [
    { path: 'front-title.html', title: book.title },
    ...front.map((fp) => ({ path: fp.href, title: book.title })),
    { rel: 'contents', path: 'front-toc.html', title: book.tocTitle ?? '目次' },
  ];
  const partEntries = (p) => [
    ...(p.hasCover ? [{ path: hrefOf.part(p), title: p.title }] : []),
    ...p.episodes.map((ep) => ({ path: hrefOf.chapter(ep), title: ep.title || p.title })),
  ];
  if (opts.only) {
    const part = parts.find((p) => p.id === opts.only || String(p.index).padStart(2, '0') === opts.only);
    const ep = parts.flatMap((p) => p.episodes).find((e) => e.id === opts.only);
    if (part) { entries = partEntries(part); scope = `part-${part.id}`; }
    else if (ep) { entries = [{ path: hrefOf.chapter(ep), title: ep.title }]; scope = `ep-${ep.id}`; }
    else throw new Error(`--only に当たる部・章がありません: ${opts.only}`);
  } else {
    for (const p of parts) entries.push(...partEntries(p));
  }
  return {
    yoko: true,
    parts, orderSource, warnings, outDir, htmlDir, layout, entries, scope, genMs, written, source: src, hrefOf,
    lineMode: { mode: 'browser', reason: '横書きの本は、折り返しをブラウザに任せます' },
    ownLines: false, front, figures: [], covers: parts.some((p) => p.hasCover), tocFlow: false,
    ownCss: !!ownCss,
  };
}

/** 横書きの本のテーマ（Vivliostyle の theme に並べる順） */
export function yokoThemes(ROOT, g, format) {
  const t = (n) => path.join(ROOT, 'themes', 'yoko', n);
  const own = g.ownCss ? [path.join(g.htmlDir, OWN_CSS_NAME)] : [];
  return format === 'pdf'
    ? [t('common.css'), t('print.css'), path.join(g.outDir, 'print-layout.css'), ...own]
    : [t('common.css'), t('epub.css'), path.join(g.outDir, 'epub-layout.css'), ...own];
}
