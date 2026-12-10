// 組版の画面（studio）のサーバー。127.0.0.1 だけで待ち受ける。
// トップ（/）は本の一覧。本を選ぶと、その本の見開き（/b/<本>/）か巻物（/b/<本>/maki）が開く。
// 見開きは Vivliostyle の CoreViewer をそのまま置き、一編ずつ組む。段落を直すと原稿の「写し」に書き、HTML を作り直す。
// 本は、初めて開いた時に写しを用意して HTML を作る（開いていない本には何もしない）。
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ROOT, now, sec, loadBook, generate, hrefFor, lineModeText, partCoverShown, partStartOf } from '../build.js';
import { loadManuscripts } from '../manuscript.js';
import { copyDirOf, ensureCopy, replaceLines, readLines, readBody as readEpisodeBody, replaceBody } from '../source.js';
import { rubyPadClass } from '../layout.js';
import { episodeTitleShown } from '../fixed.js';
import { countChars } from '../linebreak.js';
import { readContentsAt, setTitle } from '../contents.js';
import { exportForVault } from '../export.js';
import { listTemplates, createBook, addEpisode, addPart, reorderBook, trashEpisode, restoreEpisode, removePart, trashList, addFrontPage, removeFrontPage } from '../newbook.js';
import { readSettings, applySettings, setPartCover } from '../settings.js';
import { readPictures, setPicture, saveImage, imagePath, MAX_IMAGE_BYTES } from '../pictures.js';
import { startBuild, runState, listOutputs, outputPath } from './runner.js';
import { readBookCss, writeBookCss, OWN_CSS_NAME } from '../yoko/bookcss.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');

/**
 * 鯖の版の歯止め。src/ の下（画面の public/ も含む）のどれかが、鯖を立てた後に変わっていたら、
 * 本の設定・目録・並び・絵の当て先を書く口を断る（画面だけ新しく鯖が古いと、知らない項目を落として書くため。2026-12-08 の事故）。
 * 原稿の本文の保存（/api/episode・/api/para）と頁の始まりの控え（/api/starts）は断らない（打った字を失わせない）
 */
function codeStamp(dir = path.join(ROOT, 'src')) {
  let n = 0;
  let latest = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { const s = codeStamp(f); n += s.n; latest = Math.max(latest, s.latest); continue; }
    if (!/\.(js|mjs|html|css)$/.test(e.name)) continue;
    n++;
    latest = Math.max(latest, fs.statSync(f).mtimeMs);
  }
  return { n, latest };
}
const BOOT_STAMP = codeStamp();
// 本の CSS（/api/css）も、打った字を失わせないよう断らない
const TEXT_WRITES = new Set(['/api/episode', '/api/para', '/api/starts', '/api/css']);
export function codeChangedSinceBoot() {
  const s = codeStamp();
  return s.n !== BOOT_STAMP.n || s.latest !== BOOT_STAMP.latest;
}
export const STALE_MESSAGE = '道具の中身が、鯖を立てた後に変わっています。本の設定を壊さないよう、書き込みを止めました。鯖を立て直してから、画面を開き直してください（原稿の本文の保存は続けられます）';
const require = createRequire(import.meta.url);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

/** base の中にあるファイルだけを返す（../ で外へ出させない） */
function safeJoin(base, rel) {
  const p = path.resolve(base, '.' + path.posix.normalize('/' + decodeURIComponent(rel)));
  if (p !== base && !p.startsWith(base + path.sep)) return null;
  return p;
}

function sendFile(res, file) {
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

/**
 * 組んだ HTML を画面へ渡す時、ルビに読みの写し（data-kh-rt）と、読みが長い時の余白の印（kh-rp-…）を付ける。
 * どちらも WebKit 用の CSS（studio-webkit.css）だけが読む。ファイル（紙・電子の元）は書き換えない
 */
function sendBookHtml(res, file) {
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return sendFile(res, file);
  const html = fs.readFileSync(file, 'utf8').replace(/<ruby>([^<]*)<rt>([^<]*)<\/rt><\/ruby>/g, (m, base, rt) => {
    const cls = rubyPadClass(base.replace(/&[a-z]+;|&#\d+;/g, '_'), rt.replace(/&[a-z]+;|&#\d+;/g, '_'));
    return `<ruby${cls ? ` class="${cls}"` : ''} data-kh-rt="${rt}">${base}<rt>${rt}</rt></ruby>`;
  });
  res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' });
  res.end(html);
}

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** 送られてきた中身をそのまま（絵の送り込み）。limit を超えたら断る */
function readBuffer(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) { reject(new Error('絵が大きすぎます（30MB まで）')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** CoreViewer の CommonJS 版を、ブラウザで window.Vivliostyle として読めるよう包む */
function coreBundle() {
  const file = require.resolve('@vivliostyle/core');
  const code = fs.readFileSync(file, 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '');
  return `(function(){var module={exports:{}};var exports=module.exports;\n${code}\n;window.Vivliostyle=module.exports;})();\n`;
}

/** 本の住所の頭（/b/<本のフォルダ名>）。src/build.js が章扉の絵の住所を書く時も同じ形 */
export const bookBase = (slug) => `/b/${encodeURIComponent(slug)}`;

/** 本棚（本の設定フォルダが並ぶ所）にある本。book.json のある直下のフォルダだけ。中身は開かない（題を読むだけ） */
function listBooks(shelfDir) {
  const out = [];
  for (const d of fs.readdirSync(shelfDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const file = path.join(shelfDir, d.name, 'book.json');
    if (!fs.existsSync(file)) continue;
    try {
      const b = JSON.parse(fs.readFileSync(file, 'utf8'));
      // 書名を直してあれば（目録 contents.json）、そちらを出す
      out.push({ slug: d.name, title: readContentsAt(path.join(shelfDir, d.name)).title ?? b.title ?? d.name, yoko: b.writingMode === 'horizontal-tb' });
    } catch (e) {
      out.push({ slug: d.name, title: d.name, error: `本の設定が読めません: ${e.message}` });
    }
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, 'ja'));
}

/** 一冊ぶんの持ち物と受け答え。初めて開いた時に、写しを用意して HTML を作る */
function openBook(book, { browserLines }) {
  const base = bookBase(book.slug);
  // 1. 写しを用意する（元の原稿フォルダは読むだけ）
  const original = loadManuscripts(book, () => {}, book.source.dir);
  const files = original.parts.flatMap((p) => p.episodes);
  const report = ensureCopy(book, files);
  const copyDir = copyDirOf(book);
  const count = (s) => report.filter((r) => r.status === s).length;
  console.log(`「${book.title}」を開きます。原稿の写し: ${copyDir}`);
  console.log(`  新しく写した ${count('copied')} / そのまま使う ${count('kept')} / 元の側が写した後に変わった ${count('original-changed')} / 元に無い ${count('original-missing')}`);
  for (const r of report.filter((x) => x.status === 'original-changed')) console.log(`  注意: 元の原稿が写した後に変わっています（写しはそのまま）: ${r.name}`);

  // 2. 写しから HTML を作る
  let g = generate(book, { source: 'copy', browserLines });
  let cssStamp = Date.now(); // 本の CSS を直した時刻（画面が古い CSS を引かないよう住所に付ける）
  console.log(`  HTML 生成: ${sec(g.genMs)}s／${lineModeText(g.lineMode)}`);

  const epById = () => new Map(g.parts.flatMap((p) => p.episodes).map((ep) => [ep.id, ep]));
  // 巻物で開ける物：話と、扉と目次の間の頁（注意書きなど。id は front-<番号>）
  const pageById = () => new Map([...epById(), ...(g.front ?? []).map((fp) => [fp.id, fp])]);
  /** 扉と目次の間の頁の一覧で見せる名前（本文の最初の字の並び） */
  const frontLabel = (fp) => {
    const first = String(fp.body ?? '').split(/\r?\n/).map((s) => s.replace(/［＃[^］]*］/g, '').trim()).find(Boolean) ?? '';
    return first ? ([...first].length > 24 ? [...first].slice(0, 24).join('') + '…' : first) : '（まだ空）';
  };
  const assertInCopy = (file) => {
    const p = path.resolve(file);
    if (!p.startsWith(copyDir + path.sep)) throw new Error(`写しの外には書きません: ${p}`);
    return p;
  };
  // 見開きの画面が数えた、各話の始まり（頁・行）と本文の行数。巻物の目安の線に使う（出力フォルダに置く）
  const startsFile = () => path.join(g.outDir, 'episode-starts.json');
  const readStarts = () => { try { return JSON.parse(fs.readFileSync(startsFile(), 'utf8')); } catch { return {}; } };

  const bookInfo = () => {
    const h = hrefFor(g.parts);
    return {
      slug: book.slug,
      title: book.title,
      baseTitle: book.baseTitles.title,
      // 工房で作った本（話と部を足せる）
      native: !!book.native,
      combineMarks: !!book.combineMarks,
      layout: {
        charsPerLine: g.layout.charsPerLine,
        linesPerPage: g.layout.linesPerPage,
        // 行送り ÷ 字の大きさ（巻物の行間に使う）
        lineRatio: g.layout.pitch / g.layout.font,
        // 画面の拡大率を決めるための、塗り足し込みの頁の大きさ（mm）
        pageWidthMm: g.layout.W + 2 * (g.layout.bleed || 0),
        pageHeightMm: g.layout.H + 2 * (g.layout.bleed || 0),
      },
      // 話の区切り方（"run-in" 追い込み / "page" 話ごとに改頁）と、一話あたりの目安（{ pages } か { lines }。無ければ出さない）
      episodeBreak: book.episodeBreak ?? 'page',
      episodeTarget: book.episodeTarget ?? null,
      // 折り返し（'own' 道具が決める／'browser' ブラウザ任せ）。巻物も同じ方で折る
      lines: g.lineMode.mode,
      // 自前の折り返しは、行と頁を道具が決めた本文と、並べるだけの CSS
      styles: g.yoko
        // 本の CSS は最後に重ねる（直すたびに住所を変えて、古い物を引かないよう）
        ? ['/themes/yoko/common.css', '/themes/yoko/print.css', `${base}/gen/studio-layout.css`, ...(g.ownCss ? [`${base}/book/${OWN_CSS_NAME}?v=${cssStamp}`] : [])]
        : ['/themes/common.css', '/themes/print.css', `${base}/gen/studio-layout.css`, ...(g.ownLines ? ['/themes/fixed-lines.css'] : [])],
      // 横書きの本（左綴じ。行数・字数は持たない。画面は数字の欄を出さない）
      yoko: !!g.yoko,
      // 対談の話者の名前（横書きの本の巻物の「話者」ボタン）
      speakers: g.yoko && Array.isArray(book.speakers) ? book.speakers.filter((s) => s && typeof s.name === 'string' && s.name.trim()).map((s) => ({ name: s.name.trim(), side: s.side === 'right' ? 'right' : 'left' })) : [],
      // 前付け：扉 → 扉と目次の間の頁（注意書きなど。本の設定 frontPages）→ 目次
      front: [`${base}/book/front-title.html`, ...(g.front ?? []).map((fp) => `${base}/book/${g.ownLines && fp.fixedHref ? fp.fixedHref : fp.href}`), `${base}/book/front-toc.html`],
      parts: g.parts.map((p) => ({
        id: p.id,
        title: p.title,
        baseTitle: book.baseTitles.parts[String(p.id)] ?? p.title,
        // 部を分けていない本の部は書名そのものなので、名前は書名の側で直す
        canRename: String(p.id) in book.baseTitles.parts,
        cover: (g.yoko ? p.hasCover : partCoverShown(book, p)) ? `${base}/book/${h.part(p)}` : null,
        // 章扉を出すか（一覧のチェック）と、章扉の無い時の始まり方
        coverShown: g.yoko ? !!p.hasCover : partCoverShown(book, p),
        colophon: !!p.colophon,
        start: partStartOf(book, p),
        body: `${base}/book/${g.ownLines ? h.fixed(p) : h.body(p)}`,
        // inBody：題が本文の頭の見出しの注記として書いてある話（あとがき等）。巻物は題の行を重ねて出さない
        episodes: p.episodes.map((ep) => {
          const inBody = (book.showEpisodeTitles ?? true) && String(ep.title ?? '') !== '' && !episodeTitleShown(book, ep);
          // 字数：本文に、題（本文に見出しとして書いてある話は本文の側で数えるので足さない）を足す。縦式の総文字数に揃える
          const chars = countChars(ep.body) + (inBody ? 0 : countChars(ep.title));
          return { id: ep.id, name: ep.name, title: ep.title, baseTitle: ep.baseTitle, inBody, chars };
        }),
      })),
      // 扉と目次の間の頁（注意書きなど）。巻物の一覧から開いて直す
      frontPages: (g.front ?? []).map((fp) => ({ id: fp.id, name: fp.name, label: frontLabel(fp), chars: countChars(fp.body) })),
      // 工房で作った本のゴミ箱（並びから外した話。原稿は本のフォルダの trash/）
      trash: book.native ? trashList(book) : [],
      source: { kind: g.source.kind, changedOriginals: report.filter((r) => r.status === 'original-changed').map((r) => r.name) },
    };
  };

  /** 本の住所の頭（/b/<本>）より後ろの道筋 p を受ける。受けなければ false */
  async function handle(req, res, url, p) {
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return sendFile(res, path.join(PUBLIC, 'index.html'));
    if (req.method === 'GET' && (p === '/maki' || p === '/maki/')) return sendFile(res, path.join(PUBLIC, 'maki.html'));
    if (req.method === 'GET' && p.startsWith('/book/')) {
      const file = safeJoin(g.htmlDir, p.slice('/book/'.length));
      return /\.x?html$/i.test(p) ? sendBookHtml(res, file) : sendFile(res, file);
    }
    if (req.method === 'GET' && p === '/gen/studio-webkit.css') return sendFile(res, path.join(g.outDir, 'studio-webkit.css'));
    if (req.method === 'GET' && p === '/gen/studio-layout.css') return sendFile(res, path.join(g.outDir, 'studio-layout.css'));
    if (req.method === 'GET' && p === '/api/book') return sendJson(res, 200, bookInfo());

    // 本の CSS（横書きの本）：読む（GET）・書いて組み直す（POST { text, expected }）。書く前の中身は .bak に控える
    if (p === '/api/css') {
      if (!g.yoko) return sendJson(res, 400, { error: '本の CSS は、横書きの本だけで使えます' });
      if (req.method === 'GET') return sendJson(res, 200, readBookCss(book));
      if (req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        try {
          const r = writeBookCss(book, String(body.text ?? ''), body.expected == null ? null : String(body.expected));
          if (r.saved) {
            g = generate(book, { source: 'copy', browserLines });
            cssStamp = Date.now();
            console.log(`本の CSS ${book.slug} を書きました（前の中身は .bak）`);
          }
          return sendJson(res, 200, { ok: true, saved: r.saved, styles: bookInfo().styles, warnings: g.warnings.filter((w) => /CSS/.test(w.detail)) });
        } catch (e) {
          if (e.code === 'CONFLICT') return sendJson(res, 409, { error: e.message });
          return sendJson(res, 400, { error: String(e.message ?? e) });
        }
      }
    }

    if (req.method === 'GET' && p === '/api/para') {
      const ep = epById().get(url.searchParams.get('ep'));
      if (!ep) return sendJson(res, 404, { error: '話が見つかりません' });
      const start = Number(url.searchParams.get('start'));
      const end = Number(url.searchParams.get('end') ?? start);
      return sendJson(res, 200, { ep: ep.id, title: ep.title, start, end, text: readLines(ep.path, start, end) });
    }

    // 一話まるごと（巻物の画面）
    if (req.method === 'GET' && p === '/api/episode') {
      const id = url.searchParams.get('ep');
      const ep = pageById().get(id);
      if (!ep) return sendJson(res, 404, { error: '話が見つかりません' });
      const part = g.parts.find((x) => x.episodes.includes(ep));
      const { body, bodyLine } = readEpisodeBody(ep.path);
      return sendJson(res, 200, { ep: ep.id, title: ep.title, partTitle: part?.title ?? '', body, bodyLine, measured: readStarts()[ep.id] ?? null, front: !!ep.front });
    }
    if (req.method === 'POST' && p === '/api/episode') {
      const body = JSON.parse(await readBody(req));
      const ep = pageById().get(body.ep);
      if (!ep) return sendJson(res, 404, { error: '話が見つかりません' });
      const file = assertInCopy(ep.path);
      const t0 = now();
      let r;
      try {
        r = replaceBody(file, String(body.expected), String(body.text));
      } catch (e) {
        if (e.code === 'CONFLICT') return sendJson(res, 409, { error: e.message });
        throw e;
      }
      g = generate(book, { source: 'copy', browserLines });
      console.log(`保存 ${book.slug} ${ep.id} 本文まるごと（${sec(now() - t0)}s）`);
      return sendJson(res, 200, { ok: true, body: r.body });
    }
    // 保管庫へ持って行く形で書き出す（工房で作った本だけ。out の中に書くだけで、保管庫には書かない）
    if (req.method === 'POST' && p === '/api/export') {
      try {
        const r = exportForVault(book, { source: 'copy' });
        console.log('書き出し ' + book.slug + ' → ' + r.dir);
        return sendJson(res, 200, { ok: true, dir: r.dir, count: r.files.length, notes: r.notes });
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message ?? e) });
      }
    }
    // 話・部を足す（工房で作った本だけ）。空の原稿を一つ作り、目録の並びの終わりに入れる
    if (req.method === 'POST' && (p === '/api/episodes' || p === '/api/parts')) {
      const body = JSON.parse((await readBody(req)) || '{}');
      let name;
      try {
        if (p === '/api/parts') {
          const partId = addPart(book);
          name = book.contents.order.find((o) => String(o.part) === partId).episodes[0];
        } else {
          name = addEpisode(book, body.part);
        }
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message ?? e) });
      }
      g = generate(book, { source: 'copy', browserLines });
      const ep = g.parts.flatMap((x) => x.episodes).find((x) => x.name === name);
      console.log('足した ' + book.slug + ' ' + (p === '/api/parts' ? '部と話 ' : '話 ') + name);
      return sendJson(res, 200, { ok: true, ep: ep?.id ?? null, book: bookInfo() });
    }
    // 扉と目次の間に頁（注意書きなど）を足す。原稿は写しの側に空で作り、本の設定の frontPages に足す。足した頁の id を返す
    if (req.method === 'POST' && p === '/api/front-pages') {
      let name;
      try {
        name = addFrontPage(book, copyDir);
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message ?? e) });
      }
      g = generate(book, { source: 'copy', browserLines });
      const fp = (g.front ?? []).find((x) => x.name === name);
      console.log('注意書きの頁を足した ' + book.slug + ' ' + name);
      return sendJson(res, 200, { ok: true, ep: fp?.id ?? null, book: bookInfo() });
    }
    // 部ごとの章扉を出すか・章扉の無い部の始まり方（book.json の partCoverPages・partStart。前の中身は book.json.bak）
    if (req.method === 'POST' && p === '/api/part-cover') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const part = g.parts.find((x) => String(x.id) === String(body.id ?? ''));
      if (!part) return sendJson(res, 404, { error: '部が見つかりません' });
      try {
        setPartCover(book, part.id, { show: body.show, start: body.start });
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message ?? e) });
      }
      g = generate(book, { source: 'copy', browserLines });
      try { fs.unlinkSync(path.join(g.outDir, 'episode-starts.json')); } catch {}
      console.log('章扉の出し方を変えた ' + book.slug + ' ' + part.id);
      return sendJson(res, 200, { ok: true, book: bookInfo() });
    }
    // 扉と目次の間の頁を外す（原稿は本のフォルダの trash/ へ移すだけ）
    if (req.method === 'POST' && p === '/api/remove-front-page') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const fp = (g.front ?? []).find((x) => x.id === String(body.id ?? ''));
      if (!fp) return sendJson(res, 404, { error: '頁が見つかりません' });
      try {
        removeFrontPage(book, copyDir, fp.name);
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message ?? e) });
      }
      g = generate(book, { source: 'copy', browserLines });
      console.log('注意書きの頁を外した ' + book.slug + ' ' + fp.name);
      return sendJson(res, 200, { ok: true, book: bookInfo() });
    }
    // 並べ替え・ゴミ箱へ・戻す・空の部を消す（工房で作った本だけ）。どれも目録を書き換えてから組み直し、本の中身を返す
    if (req.method === 'POST' && ['/api/order', '/api/trash', '/api/restore', '/api/remove-part'].includes(p)) {
      const body = JSON.parse((await readBody(req)) || '{}');
      try {
        if (p === '/api/order') reorderBook(book, body.order);
        else if (p === '/api/trash') trashEpisode(book, String(body.name ?? ''));
        else if (p === '/api/restore') restoreEpisode(book, String(body.name ?? ''));
        else removePart(book, String(body.part ?? ''));
      } catch (e) {
        return sendJson(res, 400, { error: String(e.message ?? e) });
      }
      g = generate(book, { source: 'copy', browserLines });
      // 話の id（部と話の番号）は並びで変わるので、見開きが測った始まりは古くなる。巻物の線が嘘をつかないよう捨てる
      try { fs.rmSync(startsFile(), { force: true }); } catch { /* 無ければそのまま */ }
      console.log(p.slice(5) + ' ' + book.slug + ' ' + (body.name ?? body.part ?? ''));
      return sendJson(res, 200, { ok: true, book: bookInfo() });
    }
    // 題を直す（書名・部の名前・話の題）。原稿にも本の設定にも書かず、目録（contents.json）に控える。空の題は元へ戻す
    if (req.method === 'POST' && p === '/api/title') {
      const body = JSON.parse(await readBody(req));
      const t0 = now();
      let key = null;
      let base = book.baseTitles.title;
      if (body.kind === 'part') {
        const part = g.parts.find((x) => String(x.id) === String(body.id));
        if (!part || !(String(part.id) in book.baseTitles.parts)) return sendJson(res, 404, { error: '部が見つかりません' });
        key = String(part.id);
        base = book.baseTitles.parts[key];
      } else if (body.kind === 'episode') {
        const ep = epById().get(body.id);
        if (!ep) return sendJson(res, 404, { error: '話が見つかりません' });
        key = ep.name;
        base = ep.baseTitle;
      } else if (body.kind !== 'book') {
        return sendJson(res, 400, { error: '題の種類が分かりません' });
      }
      setTitle(book, body.kind, key, body.text, base);
      g = generate(book, { source: 'copy', browserLines });
      const title = body.kind === 'book' ? book.title
        : body.kind === 'part' ? g.parts.find((x) => String(x.id) === key).title
        : epById().get(body.id).title;
      console.log('題 ' + book.slug + ' ' + body.kind + ' ' + (body.id ?? '') + '（' + sec(now() - t0) + 's）');
      return sendJson(res, 200, { ok: true, title, baseTitle: base });
    }
    if (req.method === 'POST' && p === '/api/starts') {
      const body = JSON.parse(await readBody(req));
      const all = { ...readStarts(), ...(body.episodes ?? {}) };
      fs.writeFileSync(startsFile(), JSON.stringify(all, null, 1));
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && p === '/api/para') {
      const body = JSON.parse(await readBody(req));
      const ep = epById().get(body.ep);
      if (!ep) return sendJson(res, 404, { error: '話が見つかりません' });
      const file = assertInCopy(ep.path);
      const t0 = now();
      let range;
      try {
        range = replaceLines(file, Number(body.start), Number(body.end), body.expected, String(body.text));
      } catch (e) {
        if (e.code === 'CONFLICT') return sendJson(res, 409, { error: e.message, current: e.current });
        throw e;
      }
      const t1 = now();
      g = generate(book, { source: 'copy', browserLines });
      const t2 = now();
      console.log(`保存 ${book.slug} ${ep.id} 行 ${range.start}-${range.end}（書き込み ${sec(t1 - t0)}s / HTML ${sec(t2 - t1)}s）`);
      return sendJson(res, 200, { ok: true, ...range, writeMs: t1 - t0, genMs: t2 - t1 });
    }
    return false;
  }

  return { handle };
}

/**
 * @param {string} shelfDir 本棚（本の設定フォルダが並ぶ所。例: books-local）
 */
export async function startStudio(shelfDir, { port = 13300, host = '127.0.0.1', browserLines = false } = {}) {
  const shelf = path.resolve(shelfDir);
  const bundle = coreBundle();
  const opened = new Map(); // 本のフォルダ名 → 開いた本
  const bookOf = (slug) => {
    if (opened.has(slug)) return opened.get(slug);
    // 本棚にある本だけ（住所の字をそのままフォルダの道筋にしない）
    if (!listBooks(shelf).some((b) => b.slug === slug && !b.error)) return null;
    const ctx = openBook(loadBook(path.join(shelf, slug)), { browserLines });
    opened.set(slug, ctx);
    return ctx;
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${host}`);
      const p = url.pathname;
      if (req.method === 'POST' && !TEXT_WRITES.has(p.replace(/^\/b\/[^/]+/, '')) && codeChangedSinceBoot()) {
        console.log('書き込みを断りました（鯖を立てた後に道具の中身が変わっています）: ' + p);
        return sendJson(res, 409, { error: STALE_MESSAGE });
      }
      if (req.method === 'GET' && (p === '/' || p === '/index.html')) return sendFile(res, path.join(PUBLIC, 'top.html'));
      if (req.method === 'GET' && p === '/api/books') return sendJson(res, 200, { books: listBooks(shelf) });
      // 新しい本：テンプレートの一覧と、本棚に本のフォルダを作る口
      if (req.method === 'GET' && p === '/api/templates') {
        return sendJson(res, 200, { templates: listTemplates().map((t) => ({ id: t.id, label: t.label, ready: !!t.ready, note: t.note ?? '' })) });
      }
      if (req.method === 'POST' && p === '/api/books') {
        try {
          const slug = createBook(shelf, JSON.parse((await readBody(req)) || '{}'));
          console.log('新しい本: ' + slug);
          return sendJson(res, 200, { ok: true, slug });
        } catch (e) {
          return sendJson(res, 400, { error: String(e.message ?? e) });
        }
      }
      if (req.method === 'GET' && p === '/favicon.ico') return res.writeHead(204).end();
      if (req.method === 'GET' && p.startsWith('/static/')) return sendFile(res, safeJoin(PUBLIC, p.slice('/static/'.length)));
      // 折り返しの計算（巻物がブラウザで読む。純粋な計算だけのファイル）
      if (req.method === 'GET' && p === '/lib/linebreak.js') return sendFile(res, path.join(ROOT, 'src', 'linebreak.js'));
      if (req.method === 'GET' && p === '/vivliostyle.js') {
        res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'max-age=3600' });
        return res.end(bundle);
      }
      if (req.method === 'GET' && p.startsWith('/themes/')) return sendFile(res, safeJoin(path.join(ROOT, 'themes'), p.slice('/themes/'.length)));

      // 本ごとの住所: /b/<本のフォルダ名>/…
      const m = p.match(/^\/b\/([^/]+)(\/.*)?$/);
      if (m) {
        const slug = decodeURIComponent(m[1]);
        // 頭だけの住所（/b/<本>）は、相対の道筋が狂わないよう / を付けた方へ送る
        if (m[2] == null) { res.writeHead(302, { Location: `${bookBase(slug)}/${url.search}` }); return res.end(); }
        // 設定の画面。本を開かずに本の設定（book.json）だけを読み書きする（数字が判型に入らず開けない本も直せるように）
        if (m[2] === '/settings' || m[2] === '/api/settings') {
          if (!listBooks(shelf).some((b) => b.slug === slug)) {
            if (m[2] === '/settings') { res.writeHead(302, { Location: '/' }); return res.end(); }
            return sendJson(res, 404, { error: `本が見つかりません: ${slug}` });
          }
          const dir = path.join(shelf, slug);
          if (req.method === 'GET' && m[2] === '/settings') return sendFile(res, path.join(PUBLIC, 'settings.html'));
          try {
            if (req.method === 'GET') return sendJson(res, 200, readSettings(dir));
            if (req.method === 'POST') {
              const body = JSON.parse((await readBody(req)) || '{}');
              const r = applySettings(dir, body.values, { dry: !!body.dry });
              if (r.saved) {
                // 次に開く時に、新しい設定で読み直して組み直す
                opened.delete(slug);
                console.log('設定 ' + slug + ' を書きました（前の中身は book.json.bak）');
              }
              return sendJson(res, 200, r);
            }
          } catch (e) {
            return sendJson(res, 400, { error: String(e.message ?? e) });
          }
        }
        // 出来た物（PDF・EPUB）：一覧と組む様子（GET /api/outputs）・組む（POST /api/outputs）・開く（GET /out/<名前>）
        if (m[2] === '/api/outputs' || m[2].startsWith('/out/')) {
          if (!listBooks(shelf).some((b) => b.slug === slug)) return sendJson(res, 404, { error: `本が見つかりません: ${slug}` });
          const dir = path.join(shelf, slug);
          try {
            const outSlug = loadBook(dir).slug;
            const state = () => ({ ...runState(slug), files: listOutputs(outSlug) });
            if (req.method === 'GET' && m[2] === '/api/outputs') return sendJson(res, 200, state());
            if (req.method === 'POST' && m[2] === '/api/outputs') {
              const body = JSON.parse((await readBody(req)) || '{}');
              startBuild(slug, dir, { pdf: body.pdf !== false, epub: body.epub !== false, booklet: !!body.booklet }, (code) => {
                opened.delete(slug); // 組んだ HTML が置き場を共にするので、見開き・巻物は次に開く時に作り直す
                console.log(`画面から組みました ${slug}（${code === 0 ? '出来ました' : '止まりました ' + code}）`);
              });
              console.log(`画面から組み始めました ${slug}`);
              return sendJson(res, 200, state());
            }
            if (req.method === 'GET' && m[2].startsWith('/out/')) {
              const name = decodeURIComponent(m[2].slice('/out/'.length));
              const f = outputPath(outSlug, name);
              if (!f || !fs.existsSync(f)) return sendJson(res, 404, { error: `ありません: ${name}` });
              const epub = name.endsWith('.epub');
              res.writeHead(200, {
                'Content-Type': epub ? 'application/epub+zip' : 'application/pdf',
                // EPUB は受け取って本のアプリで開く形に。PDF はその場で開く
                'Content-Disposition': `${epub ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}`,
                'Content-Length': fs.statSync(f).size,
                'Cache-Control': 'no-store',
              });
              return fs.createReadStream(f).pipe(res);
            }
          } catch (e) {
            return sendJson(res, 400, { error: String(e.message ?? e) });
          }
          return sendJson(res, 405, { error: 'その使い方はできません' });
        }
        // 本の絵（images/）：一覧と当てた絵（GET /api/pictures）・当てる（POST /api/pictures）・足す（POST /api/images?name=）・見る（GET /img/<名前>）
        if (m[2] === '/api/pictures' || m[2] === '/api/images' || m[2].startsWith('/img/')) {
          if (!listBooks(shelf).some((b) => b.slug === slug)) return sendJson(res, 404, { error: `本が見つかりません: ${slug}` });
          const dir = path.join(shelf, slug);
          try {
            if (req.method === 'GET' && m[2].startsWith('/img/')) return sendFile(res, imagePath(dir, decodeURIComponent(m[2].slice('/img/'.length))));
            if (req.method === 'GET' && m[2] === '/api/pictures') return sendJson(res, 200, readPictures(dir));
            if (req.method === 'POST' && m[2] === '/api/images') {
              const saved = saveImage(dir, url.searchParams.get('name') ?? 'image', await readBuffer(req, MAX_IMAGE_BYTES));
              console.log('絵を足しました ' + slug + ' ' + saved.name);
              return sendJson(res, 200, { ok: true, image: saved, pictures: readPictures(dir) });
            }
            if (req.method === 'POST' && m[2] === '/api/pictures') {
              const body = JSON.parse((await readBody(req)) || '{}');
              if (setPicture(dir, body)) {
                opened.delete(slug); // 次に開く時に組み直す
                console.log('絵を当てました ' + slug + ' ' + body.kind + (body.id != null ? ' ' + body.id : '') + ' ' + (body.file || '（外す）'));
              }
              return sendJson(res, 200, { ok: true, pictures: readPictures(dir) });
            }
          } catch (e) {
            return sendJson(res, 400, { error: String(e.message ?? e) });
          }
          return sendJson(res, 405, { error: 'その使い方はできません' });
        }
        let ctx;
        try {
          ctx = bookOf(slug);
        } catch (e) {
          // 本が開けない（設定の数字が判型に入らない等）。画面には理由を出し、サーバーは止めない
          console.error(`「${slug}」が開けません: ${e.message}`);
          if (m[2].startsWith('/api/')) return sendJson(res, 500, { error: String(e.message ?? e) });
          if (req.method === 'GET' && (m[2] === '/' || m[2] === '/maki')) return sendFile(res, path.join(PUBLIC, m[2] === '/' ? 'index.html' : 'maki.html'));
          return res.writeHead(500).end('book error');
        }
        if (!ctx) {
          if (m[2].startsWith('/api/')) return sendJson(res, 404, { error: `本が見つかりません: ${slug}` });
          res.writeHead(302, { Location: '/' });
          return res.end();
        }
        if ((await ctx.handle(req, res, url, m[2])) !== false) return undefined;
      }
      // 昔の住所（本を一冊だけ出していた頃の /maki）はトップへ
      if (req.method === 'GET' && (p === '/maki' || p === '/maki/')) { res.writeHead(302, { Location: '/' }); return res.end(); }
      res.writeHead(404).end('not found');
    } catch (e) {
      console.error(e);
      sendJson(res, 500, { error: String(e.message ?? e) });
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const books = listBooks(shelf);
  console.log(`本棚: ${shelf}（${books.length} 冊）`);
  for (const b of books) console.log(`  ${b.title}${b.error ? `（${b.error}）` : ''}  http://${host}:${port}${bookBase(b.slug)}/`);
  console.log(`組版の画面: http://${host}:${port}/  （止めるのは Ctrl+C）`);
  return server;
}
