#!/usr/bin/env node
// vivlio-kumihan の入口。
//   node src/cli.js <本の設定フォルダ or book.json> [--format pdf,epub] [--only <編id|話id>] [--parallel]
//                   [--source auto|copy|original] [--html-only] [--inspect] [--export] [--studio [--port 13300]]
//   node src/cli.js --import <縦式が書き出した一枚.txt> --slug <本のフォルダ名> [--title 書名] [--template tate-a6] [--like <版面を借りる本>] [本棚]
//                   [--browser-lines]（折り返しを今まで通りブラウザに任せる。縦書きの本は、付けなければ道具が行と頁を決める）
//                   [--booklet [--booklet-no-covers]]（コピー本用の面付け PDF も作る）・[--outputs-only]（組まずに、ある PDF から読む用・コピー本用だけ作り直す）
// 例: node src/cli.js books-local/mybook --only 01-03
//     node src/cli.js --studio            （books-local の本を並べたトップが開く。本の設定フォルダを渡しても、その親の本棚を出す）
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, now, sec, loadBook, findBrowser, generate, writeConfig, runVivliostyle, lineModeText, coverFile, bookImageFile } from './build.js';
import { inspectLayout } from './inspect.js';

const USAGE = '使い方: node src/cli.js <本の設定フォルダ> [--format pdf,epub] [--only <編id|話id>] [--parallel] [--source auto|copy|original] [--html-only] [--inspect] [--export] [--studio [--port N]] [--browser-lines] [--booklet [--booklet-no-covers]] [--outputs-only]';

function parseArgs(argv) {
  const opts = { formats: ['pdf', 'epub'], only: null, htmlOnly: false, book: null, parallel: false, source: 'auto', port: 13300 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--format' || a === '-f') opts.formats = argv[++i].split(',');
    else if (a === '--only') opts.only = argv[++i];
    else if (a === '--html-only') opts.htmlOnly = true;
    else if (a === '--parallel') opts.parallel = true;
    else if (a === '--inspect') opts.inspect = true;
    else if (a === '--studio') opts.studio = true;
    else if (a === '--export') opts.export = true;
    else if (a === '--import') opts.import = argv[++i];
    else if (a === '--slug') opts.slug = argv[++i];
    else if (a === '--title') opts.title = argv[++i];
    else if (a === '--template') opts.template = argv[++i];
    else if (a === '--like') opts.like = argv[++i];
    else if (a === '--browser-lines') opts.browserLines = true;
    else if (a === '--booklet') opts.booklet = true;
    else if (a === '--booklet-no-covers') { opts.booklet = true; opts.bookletNoCovers = true; }
    else if (a === '--outputs-only') opts.outputsOnly = true;
    else if (a === '--trial-lines') { /* 昔の印（試しの組み方）。今は既定なので何もしない */ }
    else if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '--inspect-port') opts.inspectPort = Number(argv[++i]); // 組むだけ測る時の preview の口（既定 13190。同時に幾つも測る時に分ける）
    else if (a === '--source') opts.source = argv[++i];
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (!opts.book) opts.book = a;
    else throw new Error(`知らない引数です: ${a}`);
  }
  if (!['auto', 'copy', 'original'].includes(opts.source)) throw new Error('--source は auto / copy / original のどれかです');
  return opts;
}

function printSummary(g) {
  console.log(`原稿: ${g.source.kind === 'copy' ? '写し' : '元'}（${g.source.dir}）／並び順: ${g.orderSource}`);
  for (const p of g.parts) console.log(`  ${p.id}（${p.title}）: ${p.episodes.length} 話`);
  for (const w of g.layout.warnings) console.log(`警告: ${w}`);
  const L = g.layout;
  const f = (n) => n.toFixed(2);
  if (g.yoko) {
    console.log(`版面（横書き・左綴じ）: 文字${f(L.font)}mm 行送り${f(L.pitch)}mm 版面${f(L.bodyWidth)}×${f(L.bodyHeight)}mm（目安 ${L.charsPerLine}字×${L.linesPerPage}行）`);
    console.log(`      天${f(L.top)} 地${f(L.bottom)} ノド${f(L.inner)} 小口${f(L.outer)}mm`);
  } else {
    console.log(`版面: ${L.charsPerLine}字×${L.linesPerPage}行 文字${f(L.font)}mm 行送り${f(L.pitch)}mm 行長${f(L.lineLength)}mm 版面幅${f(L.glyphBlockWidth)}mm`);
    console.log(`      天${f(L.top)} 地${f(L.bottom)} ノド${f(L.inner)} 小口${f(L.outer)}mm（@page の左右余白は ノド${f(L.pageInner)} 小口${f(L.pageOuter)}mm）`);
  }
  if (g.warnings.length) {
    const byKind = Object.groupBy(g.warnings, (w) => w.kind);
    for (const [k, list] of Object.entries(byKind)) {
      console.log(`原稿の注意 ${k}: ${list.length} 件`);
      for (const x of list.slice(0, 5)) console.log(`    ${x.detail}`);
    }
  }
  console.log(`HTML 生成: ${sec(g.genMs)}s（書き換え ${g.written} 件）→ ${g.htmlDir}`);
  console.log(lineModeText(g.lineMode));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.book && !opts.studio && !opts.import)) {
    console.log(USAGE);
    // 引数が一つも無い時（npm run build だけ）は、使い方を出して普通に終わる
    // （コミット前に npm run build を確かめる見張りが、本の無い呼び出しを「壊れている」と読まないよう）
    process.exit(opts.help || process.argv.length <= 2 ? 0 : 1);
  }

  if (opts.import) {
    // 縦式（iOS の縦書きアプリ）が書き出した一冊一枚のテキストを、工房の本として本棚に取り込む。版面の数字は --like の本から借りられる
    if (!opts.slug) throw new Error('--slug <本のフォルダ名> を付けてください');
    const shelf = opts.book ? path.resolve(opts.book) : path.join(ROOT, 'books-local');
    const over = {};
    if (opts.like) {
      const b = JSON.parse(fs.readFileSync(path.join(path.resolve(opts.like), 'book.json'), 'utf8'));
      for (const k of ['author', 'layout', 'headings', 'combineMarks', 'fontFamily', 'runningSeparator']) if (b[k] !== undefined) over[k] = b[k];
    }
    const { importTateshiki } = await import('./tateshiki.js');
    const { dir, report } = importTateshiki(path.resolve(opts.import), shelf, { slug: opts.slug, title: opts.title, template: opts.template, book: over });
    console.log('取り込みました: ' + dir);
    console.log('  書名: ' + report.title + '／話の間: ' + report.episodeBreak + '／題の形: ' + JSON.stringify(report.episodeHeading));
    for (const p of report.parts) console.log('  部「' + p.title + '」 ' + p.episodes.length + ' 話');
    console.log('  外した物 ' + report.removed.length + ' 件・知らせ ' + report.notes.length + ' 件（控えは本のフォルダの tateshiki-import.json）');
    for (const n of report.notes) console.log('  知らせ: ' + n);
    return;
  }

  if (opts.studio) {
    // 画面は本棚（本の設定フォルダが並ぶ所）を丸ごと出す。本の設定フォルダを渡された時は、その親が本棚。何も渡されなければ books-local
    const given = opts.book ? path.resolve(opts.book) : path.join(ROOT, 'books-local');
    const isBook = /\.json$/i.test(given) || fs.existsSync(path.join(given, 'book.json'));
    const shelf = isBook ? path.dirname(/\.json$/i.test(given) ? path.dirname(given) : given) : given;
    if (!fs.existsSync(shelf) || !fs.statSync(shelf).isDirectory()) throw new Error(`本棚のフォルダがありません: ${shelf}`);
    const { startStudio } = await import('./studio/server.js');
    await startStudio(shelf, { port: opts.port, browserLines: !!opts.browserLines });
    return;
  }
  const book = loadBook(opts.book);

  if (opts.export) {
    // 工房で作った本を、保管庫へ持って行く形で書き出す（保管庫には書かない。出来たフォルダを人が見て写す）
    const { exportForVault } = await import('./export.js');
    const r = exportForVault(book, { source: opts.source });
    console.log('保管庫向けに書き出しました: ' + r.dir);
    console.log('  目次ノートの下書き 1 枚・話 ' + r.files.length + ' 枚（公開の印は付けていません）');
    for (const n of r.notes) console.log('  注意: ' + n);
    return;
  }

  if (opts.outputsOnly) {
    // 組まずに、もう出来ている入稿用 PDF から読む用・コピー本用だけ作り直す
    const suffix = opts.browserLines ? '.browser-lines' : '';
    const pdf = path.join(ROOT, 'out', book.slug, `${book.slug}${suffix}.pdf`);
    if (!fs.existsSync(pdf)) throw new Error(`入稿用の PDF がありません（先に組んでください）: ${pdf}`);
    await makeOutputs(book, pdf, opts);
    return;
  }

  const g = generate(book, opts);
  printSummary(g);
  if (opts.htmlOnly) return;

  const browser = findBrowser(book);
  if (!browser) console.log('注意: プロジェクト内のブラウザが見つかりません（npm run browser）。Vivliostyle 既定の取得に任せます');

  if (opts.inspect) {
    if (!browser) throw new Error('--inspect にはブラウザの場所が要ります（.browsers/ か KUMIHAN_BROWSER）');
    const { file } = writeConfig(book, g, 'pdf');
    const t0 = now();
    const res = await inspectLayout({ root: ROOT, configFile: file, browser, ...(opts.inspectPort ? { port: opts.inspectPort } : {}) });
    const totalMs = now() - t0;
    const L = g.layout;
    console.log(`組むだけ: 頁数 ${res.pageCount} / サーバー起動 ${sec(res.serverMs)}s / 組版 ${sec(res.layoutMs)}s / 合計 ${sec(totalMs + g.genMs)}s（HTML 生成込み）`);
    const ref = book.reference?.episodeStarts ?? {};
    const eps = g.parts.flatMap((p) => p.episodes);
    const rows = [];
    for (const ep of eps) {
      const s = res.starts.find((x) => x.id === ep.id);
      if (!s) continue;
      const pageNo = s.pageIndex + 1; // 頁番号＝通し番号（先頭の頁が 1）
      const want = ref[String(ep.serial)];
      let diff = '';
      if (want) {
        const [wp, wl] = want.split('-').map(Number);
        const delta = (pageNo - 1) * L.linesPerPage + s.line - ((wp - 1) * L.linesPerPage + wl);
        diff = delta === 0 ? '一致' : `${delta > 0 ? '+' : ''}${delta} 行`;
      }
      rows.push({ serial: ep.serial, id: ep.id, title: ep.title, page: pageNo, line: s.line, lineRaw: s.lineRaw, want: want ?? '', diff });
    }
    for (const r of rows) console.log(`  ${String(r.serial).padStart(2)} ${r.id} p${r.page}-${r.line}${r.want ? `（既刊 p${r.want}）${r.diff}` : ''}  ${r.title}`);
    const ends = [];
    for (const p of g.parts) {
      const lastEp = p.episodes.at(-1);
      const s = res.starts.find((x) => x.id === lastEp?.id);
      if (!s) continue;
      // 最後の話の始まりから、続いている頁のうち本文の載った最後の頁
      const after = res.lastLines.filter((x) => x.pageIndex >= s.pageIndex);
      let last = after[0];
      for (const x of after) { if (x.pageIndex === last.pageIndex + 1) last = x; else if (x.pageIndex > last.pageIndex + 1) break; }
      ends.push({ part: p.title, page: last.pageIndex + 1, line: last.line });
      console.log(`  ${p.title} の終わり: p${last.pageIndex + 1} の ${last.line} 行目`);
    }
    fs.writeFileSync(path.join(g.outDir, `inspect.${g.scope}.json`), JSON.stringify({ ...res, rows, ends, totalSec: Number(sec(totalMs + g.genMs)) }, null, 2));
    return;
  }

  const jobs = opts.formats.map((f) => ({ f, ...writeConfig(book, g, f) }));
  const t0 = now();
  const results = [];
  if (opts.parallel) {
    results.push(...await Promise.all(jobs.map(async (j) => ({ ...j, ...(await runVivliostyle(j.file, browser, j.f)) }))));
  } else {
    for (const j of jobs) results.push({ ...j, ...(await runVivliostyle(j.file, browser, j.f)) });
  }
  const timing = { scope: g.scope, source: g.source.kind, lines: g.lineMode.mode, htmlSec: Number(sec(g.genMs)), totalSec: Number(sec(now() - t0 + g.genMs)), formats: {} };
  for (const r of results) {
    timing.formats[r.f] = { sec: Number(sec(r.ms)), output: r.outFile, marks: r.marks.map((m) => [Number(sec(m.at)), m.line.slice(0, 120)]) };
    console.log(`${r.f}: ${sec(r.ms)}s → ${r.outFile}`);
  }
  console.log(`合計: ${timing.totalSec}s`);
  fs.writeFileSync(path.join(g.outDir, `timing.${g.scope}.json`), JSON.stringify(timing, null, 2));
  // 一冊まるごとの紙を組んだ時だけ、読む用（とコピー本用）を作る
  const pdfDone = results.find((r) => r.f === 'pdf');
  if (pdfDone && g.scope === 'all' && fs.existsSync(pdfDone.outFile)) await makeOutputs(book, pdfDone.outFile, opts);
}

/** 入稿用 PDF から、読む用 PDF（表紙・裏表紙の絵があれば）と、--booklet の時はコピー本用 PDF を作る */
async function makeOutputs(book, pdf, opts) {
  const { makeReadingPdf, makeBookletPdf, outputNames } = await import('./outputs.js');
  const names = outputNames(pdf);
  const img = {};
  for (const [k, key, label] of [['cover', 'coverImage', 'カバー（表）'], ['board', 'boardImage', '表紙'], ['boardBack', 'boardBackImage', '裏表紙'], ['back', 'backCoverImage', 'カバー（裏）']]) {
    img[k] = bookImageFile(book, key);
    if (book[key] && !img[k]) console.log(`注意: ${label}の絵が見つかりません（${key}: ${book[key]}）`);
  }
  const has = (k) => (img[k] ? 'あり' : 'なし');
  if (img.cover || img.board || img.boardBack || img.back) {
    const t0 = now();
    const r = await makeReadingPdf({ pdf, out: names.read, ...img });
    console.log(`読む用: ${sec(now() - t0)}s → ${r.out}（${r.pages} 頁。カバー表${has('cover')}・表紙${has('board')}・裏表紙${has('boardBack')}・カバー裏${has('back')}）`);
  } else {
    console.log('読む用: カバー・表紙・裏表紙の絵が無い本なので作りません');
  }
  if (opts.booklet) {
    const t0 = now();
    // コピー本の外側の一枚は、表紙・裏表紙（白黒の表紙）があればそれ、無ければカバー
    const r = await makeBookletPdf({ pdf, out: names.booklet, cover: img.board ?? img.cover, back: img.boardBack ?? img.back, covers: !opts.bookletNoCovers, rtl: book.writingMode !== 'horizontal-tb' }); // 横書きの本は左綴じで面付け
    console.log(`コピー本用: ${sec(now() - t0)}s → ${r.out}（紙 ${r.sheets} 枚・${r.pages} 頁のうち白頁 ${r.blanks}。両面・短辺とじで刷り、重ねて二つに折って真ん中を留める）`);
  }
}

main().catch((e) => {
  console.error(e.stack ?? e.message ?? e);
  process.exit(1);
});
