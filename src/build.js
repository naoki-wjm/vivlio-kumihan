// 組版の下ごしらえ（原稿 → HTML・CSS・Vivliostyle の設定）と、CLI の呼び出し。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadManuscripts, bodyToHtml } from './manuscript.js';
import { computeLayout, printCss, epubCss, screenWebkitCss } from './layout.js';
import { titlePageHtml, tocHtml, partCoverHtml, partBodyHtml } from './render.js';
import { resolveSourceDir } from './source.js';
import { applyContents } from './contents.js';
import { planPart, fixedPartBodyHtml, planSummary, fitProblems } from './fixed.js';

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
 * 原稿を読み、out/<本>/html/ に HTML、out/<本>/ に CSS を書く。
 * opts.source: "auto" | "copy" | "original"（原稿の写しと元のどちらから読むか）
 */
export function generate(book, opts = {}) {
  const warnings = [];
  const warn = (kind, detail) => warnings.push({ kind, detail });
  const t0 = now();
  const src = resolveSourceDir(book, opts.source ?? 'auto');
  const { parts, orderSource } = loadManuscripts(book, warn, src.dir);
  const outDir = path.join(ROOT, 'out', book.slug);
  const htmlDir = path.join(outDir, 'html');
  const layout = computeLayout(book.layout);
  const hrefOf = hrefFor(parts);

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

  w('front-title.html', titlePageHtml(book));
  w('front-toc.html', tocHtml(book, parts, hrefOf));
  for (const p of parts) {
    let coverSrc = null;
    if (p.cover) {
      const s = path.resolve(book.configDir, p.cover);
      coverSrc = `images/${path.basename(s)}`;
      w(coverSrc, fs.readFileSync(s));
      p.coverSrc = coverSrc;
      // print-layout.css からの相対。CLI はテーマを「作業フォルダ/＜プロジェクトからの相対パス＞」に写し、
      // entryContext の画像は作業フォルダの直下に写すので、その位置関係で書く
      const cssRel = path.relative(ROOT, outDir);
      p.coverHref = path.posix.join(path.relative(cssRel, '.').replace(/\\/g, '/'), coverSrc);
    }
    w(hrefOf.part(p), partCoverHtml(book, p, coverSrc));
    const eps = p.episodes.map((ep) => {
      const paragraphs = bodyToHtml(ep.body, {
        blankLines: book.blankLines,
        combineMarks: book.combineMarks,
        srcId: ep.id,
        lineOffset: ep.bodyLine,
      }, (k, d) => warn(k, `${ep.name}: ${d}`));
      ep.paragraphs = paragraphs.length;
      return { ep, paragraphs };
    });
    w(hrefOf.body(p), partBodyHtml(book, p, eps));
    // 一話だけを組む試し用（--only 話id）。頁の位置は本番と違う
    for (const e of eps) w(hrefOf.single(e.ep), partBodyHtml(book, p, [e]));
    // 自前の折り返し：行と頁を道具が決めた本文。紙と見開きの画面だけが使う（電子は今まで通りの段落）
    if (own) {
      // 編の本文は、奇数頁の章扉の次（偶数頁）から始まる。改丁・改見開きの白頁は、それを前提に道具が数える
      const plan = planPart(book, layout, p);
      w(hrefOf.fixed(p), fixedPartBodyHtml(book, p, plan));
      (plans ??= {})[p.id] = planSummary(plan);
      // 一話だけを組む時（--only 話id）は、その話だけの版も（1 頁目＝奇数頁から始まる）
      for (const e of eps) if (e.ep.id === opts.only) w(hrefOf.singleFixed(e.ep), fixedPartBodyHtml(book, p, planPart(book, layout, { ...p, episodes: [e.ep] }, { partHeading: false, firstPageOdd: true })));
    }
  }
  if (plans) writeIfChanged(path.join(outDir, 'lines-plan.json'), JSON.stringify(plans));
  w('../print-layout.css', printCss(layout, parts, book));
  w('../epub-layout.css', epubCss(layout, book));
  // 画面（studio）用: 絵の場所をサーバーの道筋（/b/<本のフォルダ名>/book/…）で書いた版
  w('../studio-layout.css', printCss(layout, parts.map((p) => ({ ...p, coverHref: p.coverSrc ? `/b/${encodeURIComponent(book.slug)}/book/${p.coverSrc}` : null })), book));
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
    { rel: 'contents', path: 'front-toc.html', title: book.tocTitle ?? '目次' },
  ];
  const partEntries = (p) => [
    { path: hrefOf.part(p), title: p.title },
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

  return { parts, orderSource, warnings, outDir, htmlDir, layout, entries, scope, genMs, written, source: src, hrefOf, lineMode, ownLines: own };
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

export function writeConfig(book, g, format) {
  const themes = format === 'pdf'
    ? [path.join(ROOT, 'themes', 'common.css'), path.join(ROOT, 'themes', 'print.css'), path.join(g.outDir, 'print-layout.css')]
    : [path.join(ROOT, 'themes', 'common.css'), path.join(ROOT, 'themes', 'epub.css'), path.join(g.outDir, 'epub-layout.css')];
  // 自前の折り返しは紙だけ。本文を道具が割った版に差し替え、並べるだけの CSS を足す
  const fixed = g.ownLines && format === 'pdf';
  if (fixed) themes.push(path.join(ROOT, 'themes', 'fixed-lines.css'));
  const toFixed = new Map([
    ...g.parts.map((p) => [g.hrefOf.body(p), g.hrefOf.fixed(p)]),
    ...g.parts.flatMap((p) => p.episodes).map((ep) => [g.hrefOf.single(ep), g.hrefOf.singleFixed(ep)]),
  ]);
  const entries = fixed ? g.entries.map((e) => (toFixed.has(e.path) ? { ...e, path: toFixed.get(e.path) } : e)) : g.entries;
  // --browser-lines で組んだ紙は名前で分ける（既定の紙を上書きしない）
  const asked = format === 'pdf' && !!g.lineMode.asked;
  const suffix = `${g.scope === 'all' ? '' : `.${g.scope}`}${asked ? '.browser-lines' : ''}`;
  const outFile = path.join(g.outDir, `${book.slug}${suffix}.${format}`);
  const config = {
    title: book.title,
    author: book.author,
    language: book.language,
    readingProgression: 'rtl',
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
