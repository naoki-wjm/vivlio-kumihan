// 原稿の「写し」を扱う。元の原稿フォルダには一切書かない。
//   写しの置き場: 本の設定フォルダ/<source.copyDir>（既定 "manuscript"）
//   写しが既にあれば上書きしない。元の側が写した後に変わっていたら、知らせるだけ。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const MANIFEST = '.kumihan-copy.json';

export function copyDirOf(book) {
  return path.resolve(book.configDir, book.source.copyDir ?? 'manuscript');
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));
  } catch {
    return { files: {} };
  }
}

/**
 * 使う原稿フォルダを決める。
 *   mode: "copy"（写し。無ければ誤り）/ "original"（元）/ "auto"（写しがあれば写し）
 */
export function resolveSourceDir(book, mode = 'auto') {
  const copy = copyDirOf(book);
  const hasCopy = fs.existsSync(copy) && fs.readdirSync(copy).some((f) => f.toLowerCase().endsWith('.md'));
  if (mode === 'original') return { dir: book.source.dir, kind: 'original' };
  if (mode === 'copy' && !hasCopy) throw new Error(`原稿の写しがありません: ${copy}（--studio を一度起動すると作られます）`);
  if (hasCopy) return { dir: copy, kind: 'copy' };
  return { dir: book.source.dir, kind: 'original' };
}

/**
 * 元の原稿のうち、本に使うファイルを写しへ写す（無い物だけ）。
 * @param {{name:string, path:string}[]} files 元の側のファイル
 * @returns {{name:string, status:'copied'|'kept'|'original-changed'|'original-missing'}[]}
 */
export function ensureCopy(book, files) {
  const dir = copyDirOf(book);
  fs.mkdirSync(dir, { recursive: true });
  const manifest = readManifest(dir);
  const report = [];
  for (const f of files) {
    const base = path.basename(f.path);
    const dest = path.join(dir, base);
    if (!fs.existsSync(f.path)) {
      report.push({ name: f.name, status: 'original-missing' });
      continue;
    }
    const orig = fs.readFileSync(f.path);
    if (!fs.existsSync(dest)) {
      fs.writeFileSync(dest, orig, { flag: 'wx' }); // 既にある物は決して上書きしない
      manifest.files[base] = { sha256: sha(orig), copiedAt: new Date().toISOString() };
      report.push({ name: f.name, status: 'copied' });
      continue;
    }
    const rec = manifest.files[base];
    if (rec && rec.sha256 !== sha(orig)) report.push({ name: f.name, status: 'original-changed' });
    else report.push({ name: f.name, status: 'kept' });
  }
  fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(manifest, null, 2));
  return report;
}

/**
 * 写しの原稿の、指定の行（0 始まり、start〜end を含む）を置き換える。
 * 他の行・改行コード・末尾の空白には触らない。expected と今の中身が違えば書かない。
 * @returns {{ start:number, end:number }} 書いた後の行の範囲
 */
export function replaceLines(file, start, end, expected, text) {
  const raw = fs.readFileSync(file, 'utf8');
  // 行と、その行の後ろの改行コードを組で持つ
  const parts = raw.split(/(\r\n|\n)/);
  const lines = [];
  for (let i = 0; i < parts.length; i += 2) lines.push({ text: parts[i], eol: parts[i + 1] ?? '' });
  if (start < 0 || end < start || end >= lines.length) throw new Error(`行の範囲が原稿の外です: ${start}-${end}`);
  const current = lines.slice(start, end + 1).map((l) => l.text).join('\n');
  if (expected != null && current !== expected) {
    const err = new Error('原稿が、開いた時から変わっています（別の所で直された？）');
    err.code = 'CONFLICT';
    err.current = current;
    throw err;
  }
  const crlf = lines.filter((l) => l.eol).length > 0 && lines.filter((l) => l.eol === '\r\n').length * 2 > lines.filter((l) => l.eol).length;
  const eol = crlf ? '\r\n' : '\n';
  const newTexts = text.replace(/\r\n?/g, '\n').split('\n');
  const tailEol = lines[end].eol;
  const replaced = newTexts.map((t, i) => ({ text: t, eol: i === newTexts.length - 1 ? tailEol : eol }));
  lines.splice(start, end - start + 1, ...replaced);
  const out = lines.map((l) => l.text + l.eol).join('');
  // 書き損じで原稿を壊さないよう、一時ファイルに書いてから差し替える
  const tmp = `${file}.kumihan-tmp`;
  fs.writeFileSync(tmp, out, 'utf8');
  fs.renameSync(tmp, file);
  return { start, end: start + newTexts.length - 1 };
}

const FRONT_RE = /^(﻿?---\n[\s\S]*?\n---\n?)/;

/** 写しの原稿を、フロントマター（そのままの字）と本文（改行は \n にそろえる）に分けて読む */
export function readBody(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const norm = raw.replace(/\r\n?/g, '\n');
  const m = norm.match(FRONT_RE);
  const head = m ? m[1] : '';
  return { head, body: norm.slice(head.length), bodyLine: (head.match(/\n/g) ?? []).length, crlf: /\r\n/.test(raw) };
}

/**
 * 写しの原稿の本文をまるごと書き換える。フロントマターには触らない。
 * expected（開いた時の本文）と今の本文が違えば書かない。改行コードは元の原稿に合わせる。
 * 末尾の改行の数は元のままにする（画面の側では末尾の空行を持たないため）。
 */
export function replaceBody(file, expected, text) {
  const { head, body, crlf } = readBody(file);
  if (expected != null && body !== expected) {
    const err = new Error('原稿が、開いた時から変わっています（別の所で直された？）');
    err.code = 'CONFLICT';
    err.current = body;
    throw err;
  }
  const tail = body.match(/\n*$/)[0];
  let out = head + text.replace(/\r\n?/g, '\n').replace(/\n*$/, '') + tail;
  if (crlf) out = out.replace(/\n/g, '\r\n');
  const tmp = `${file}.kumihan-tmp`;
  fs.writeFileSync(tmp, out, 'utf8');
  fs.renameSync(tmp, file);
  return { body: readBody(file).body };
}

/** 写しの行（0 始まり、start〜end）を読む */
export function readLines(file, start, end) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r\n|\n/);
  return lines.slice(start, end + 1).join('\n');
}
