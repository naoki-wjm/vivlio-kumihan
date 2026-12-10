// 見本（ブラウザの中）の仮の本棚。道筋は posix の絶対の道筋（/repo/…・/shelf/…）。
// 中身は文字（string）か Buffer で持ち、create した時の中身へ戻せる（reset）。
import { Buffer } from 'buffer';

const files = new Map(); // 道筋 → { data: string | Buffer, mtimeMs }
const dirs = new Set(['/']);
let seed = null;
// 写しの元（create の中身）の時刻は決まった値。reset しても変わらない（鯖の版の歯止めが src/ の時刻を見るため）
const SEED_TIME = 1_700_000_000_000;
let clock = SEED_TIME;
const tick = () => (clock += 1);

export function normalize(p) {
  const parts = [];
  for (const s of String(p).replace(/\\/g, '/').split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') parts.pop();
    else parts.push(s);
  }
  return '/' + parts.join('/');
}
const parentOf = (p) => (p === '/' ? '/' : p.slice(0, p.lastIndexOf('/')) || '/');
function addDirs(p) {
  for (let d = parentOf(p); !dirs.has(d); d = parentOf(d)) dirs.add(d);
}

/** vfs = { files: { 道筋: { text } | { base64 } } } */
export function load(vfs) {
  seed = vfs;
  reset();
}
export function reset() {
  files.clear();
  dirs.clear();
  dirs.add('/');
  for (const [p0, v] of Object.entries(seed?.files ?? {})) {
    const p = normalize(p0);
    const data = v && typeof v.text === 'string' ? v.text : Buffer.from(String(v?.base64 ?? ''), 'base64');
    files.set(p, { data, mtimeMs: SEED_TIME });
    addDirs(p);
  }
}

export const isFile = (p) => files.has(normalize(p));
export const isDir = (p) => dirs.has(normalize(p));
export const get = (p) => files.get(normalize(p));
export function put(p0, data) {
  const p = normalize(p0);
  files.set(p, { data, mtimeMs: tick() });
  addDirs(p);
}
export function mkdir(p0) {
  const p = normalize(p0);
  dirs.add(p);
  addDirs(p);
}
export function remove(p0) {
  const p = normalize(p0);
  if (files.delete(p)) return true;
  if (!dirs.has(p)) return false;
  for (const k of [...files.keys()]) if (k.startsWith(p + '/')) files.delete(k);
  for (const k of [...dirs]) if (k === p || k.startsWith(p + '/')) dirs.delete(k);
  return true;
}
export function rename(a0, b0) {
  const a = normalize(a0);
  const b = normalize(b0);
  if (files.has(a)) {
    const f = files.get(a);
    files.delete(a);
    files.set(b, { data: f.data, mtimeMs: tick() });
    addDirs(b);
    return;
  }
  if (!dirs.has(a)) throw enoent('rename', a);
  for (const k of [...files.keys()]) if (k.startsWith(a + '/')) { const f = files.get(k); files.delete(k); put(b + k.slice(a.length), f.data); }
  for (const k of [...dirs]) if (k === a || k.startsWith(a + '/')) { dirs.delete(k); dirs.add(b + k.slice(a.length)); }
  addDirs(b);
}
/** 直下の名前（ファイルとフォルダ） */
export function list(p0) {
  const p = normalize(p0);
  const pre = p === '/' ? '/' : p + '/';
  const out = new Map();
  for (const k of files.keys()) if (k.startsWith(pre)) { const rest = k.slice(pre.length); if (!rest.includes('/')) out.set(rest, 'file'); }
  for (const k of dirs) if (k !== p && k.startsWith(pre)) { const rest = k.slice(pre.length); if (!rest.includes('/')) out.set(rest, 'dir'); }
  return out;
}
export function enoent(op, p) {
  const e = new Error(`ENOENT: no such file or directory, ${op} '${p}'`);
  e.code = 'ENOENT';
  return e;
}
export const now = () => clock;
