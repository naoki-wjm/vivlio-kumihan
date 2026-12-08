// 画面から一冊を組む（PDF・EPUB・読む用・コピー本用）。組むのは CLI（src/cli.js）を子の手続きで呼ぶだけで、
// 鯖は終わるのを待たない。様子（動いているか・最後の数行・終わった時の結果）を本ごとに覚えておき、画面が聞きに来る。
// 出来た物は out/<本>/ の、決まった名前のファイルだけ見せる
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from '../build.js';

const runs = new Map(); // 本のフォルダ名 → { running, startedAt, endedAt, code, log: [] }
const LOG_LINES = 40;

/** out/<本>/ の、画面に見せる出来た物。kind は並び順と呼び名 */
const KINDS = [
  { suffix: '.pdf', kind: 'print', label: '入稿用 PDF' },
  { suffix: '.read.pdf', kind: 'read', label: '読む用 PDF' },
  { suffix: '.booklet.pdf', kind: 'booklet', label: 'コピー本用 PDF' },
  { suffix: '.epub', kind: 'epub', label: '電子書籍（EPUB）' },
];

export function outDirOf(outSlug) {
  return path.join(ROOT, 'out', outSlug);
}

export function listOutputs(outSlug) {
  const dir = outDirOf(outSlug);
  return KINDS.map((k) => {
    const name = outSlug + k.suffix;
    const f = path.join(dir, name);
    if (!fs.existsSync(f)) return null;
    const st = fs.statSync(f);
    return { name, kind: k.kind, label: k.label, size: st.size, mtime: st.mtimeMs };
  }).filter(Boolean);
}

/** 画面から渡された名前が、見せてよい出来た物か（道筋を外へ出さない）。よければファイルの道筋 */
export function outputPath(outSlug, name) {
  if (!KINDS.some((k) => name === outSlug + k.suffix)) return null;
  return path.join(outDirOf(outSlug), name);
}

export function runState(slug) {
  const r = runs.get(slug);
  if (!r) return { running: false };
  return { running: r.running, startedAt: r.startedAt, endedAt: r.endedAt ?? null, code: r.code ?? null, log: r.log.slice(-LOG_LINES) };
}

/**
 * 組み始める。動いている間は二つ目を始めない。
 * opts.pdf・opts.epub：どちらを組むか（読む用 PDF は紙を組むと絵がある本だけ一緒に出る）／opts.booklet：コピー本用も
 * onDone(code)：終わった時（成功は 0）
 */
export function startBuild(slug, bookDir, { pdf = true, epub = true, booklet = false } = {}, onDone = () => {}) {
  const cur = runs.get(slug);
  if (cur?.running) throw new Error('この本は今組んでいます。終わってからもう一度押してください');
  const formats = [pdf && 'pdf', epub && 'epub'].filter(Boolean);
  if (!formats.length) throw new Error('PDF か EPUB のどちらかを選んでください');
  const args = [path.join(ROOT, 'src', 'cli.js'), bookDir, '--format', formats.join(',')];
  if (booklet && pdf) args.push('--booklet');
  const r = { running: true, startedAt: Date.now(), log: [] };
  runs.set(slug, r);
  const child = spawn(process.execPath, args, { cwd: ROOT, windowsHide: true });
  const take = (buf) => {
    for (const line of buf.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      r.log.push(line);
      if (r.log.length > 200) r.log.splice(0, r.log.length - 200);
    }
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  const end = (code) => {
    if (!r.running) return;
    r.running = false;
    r.code = code;
    r.endedAt = Date.now();
    onDone(code);
  };
  child.on('error', (e) => { r.log.push(`組めませんでした: ${e.message}`); end(-1); });
  child.on('close', (code) => end(code ?? -1));
  return runState(slug);
}
