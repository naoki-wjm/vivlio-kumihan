// node:fs の代わり（見本）。仮の本棚（vfs.js）の上で、鯖と src/ が使う分だけの同期の口。
import { Buffer } from 'buffer';
import * as vfs from './vfs.js';

const toBuf = (d) => (typeof d === 'string' ? Buffer.from(d, 'utf8') : d);
const encOf = (o) => (typeof o === 'string' ? o : o?.encoding ?? null);

// Vivliostyle の本体（鯖が /vivliostyle.js で渡す物）は見本の殻が直に読むので、無ければ空の札で答える
const PLACEHOLDERS = { '/repo/node_modules/@vivliostyle/core/lib/vivliostyle.js': '/* 見本では殻が vivliostyle.js を直に読む */' };

export function existsSync(p) {
  return vfs.isFile(p) || vfs.isDir(p) || vfs.normalize(p) in PLACEHOLDERS;
}
function stat(p, op) {
  const f = vfs.get(p);
  if (f) {
    const size = typeof f.data === 'string' ? Buffer.byteLength(f.data, 'utf8') : f.data.length;
    return { isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false, size, mtimeMs: f.mtimeMs, mtime: new Date(f.mtimeMs) };
  }
  if (vfs.isDir(p)) return { isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false, size: 0, mtimeMs: vfs.now(), mtime: new Date(vfs.now()) };
  throw vfs.enoent(op, p);
}
export function statSync(p, opts) {
  try {
    return stat(p, 'stat');
  } catch (e) {
    if (opts?.throwIfNoEntry === false) return undefined;
    throw e;
  }
}
export const lstatSync = statSync;
export function readFileSync(p, opts) {
  const enc = encOf(opts);
  const f = vfs.get(p);
  if (!f) {
    const ph = PLACEHOLDERS[vfs.normalize(p)];
    if (ph != null) return enc ? ph : Buffer.from(ph);
    throw vfs.enoent('open', p);
  }
  if (enc) return typeof f.data === 'string' ? f.data : f.data.toString(enc);
  return Buffer.from(toBuf(f.data));
}
export function writeFileSync(p, data, opts) {
  const enc = encOf(opts);
  if (typeof data === 'string') vfs.put(p, enc && enc !== 'utf8' && enc !== 'utf-8' ? Buffer.from(data, enc) : data);
  else vfs.put(p, Buffer.from(data));
}
export function appendFileSync(p, data) {
  const cur = vfs.get(p);
  writeFileSync(p, (cur ? (typeof cur.data === 'string' ? cur.data : cur.data.toString('utf8')) : '') + String(data));
}
export function readdirSync(p, opts) {
  if (!vfs.isDir(p)) throw vfs.enoent('scandir', p);
  const ents = [...vfs.list(p)].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (opts?.withFileTypes) {
    return ents.map(([name, kind]) => ({ name, isFile: () => kind === 'file', isDirectory: () => kind === 'dir', isSymbolicLink: () => false }));
  }
  return ents.map(([name]) => name);
}
export function mkdirSync(p) {
  vfs.mkdir(p);
}
export function copyFileSync(a, b) {
  const f = vfs.get(a);
  if (!f) throw vfs.enoent('copyfile', a);
  vfs.put(b, typeof f.data === 'string' ? f.data : Buffer.from(f.data));
}
export function renameSync(a, b) {
  vfs.rename(a, b);
}
export function rmSync(p, opts) {
  if (!vfs.remove(p) && !opts?.force) throw vfs.enoent('rm', p);
}
export function unlinkSync(p) {
  if (!vfs.isFile(p)) throw vfs.enoent('unlink', p);
  vfs.remove(p);
}
// openSync・readSync・closeSync：絵の頭を読む所だけ
const fds = new Map();
let nextFd = 100;
export function openSync(p) {
  const f = vfs.get(p);
  if (!f) throw vfs.enoent('open', p);
  const fd = nextFd++;
  fds.set(fd, toBuf(f.data));
  return fd;
}
export function readSync(fd, buf, offset, length, position) {
  const src = fds.get(fd);
  if (!src) throw new Error('EBADF');
  const start = position ?? 0;
  const n = Math.max(0, Math.min(length, src.length - start));
  src.copy(buf, offset, start, start + n);
  return n;
}
export function closeSync(fd) {
  fds.delete(fd);
}
// createReadStream(file).pipe(res)：一度に渡す
export function createReadStream(p) {
  return {
    pipe(res) {
      try {
        res.end(readFileSync(p));
      } catch (e) {
        res.writeHead?.(404);
        res.end('not found');
      }
      return res;
    },
    on() { return this; },
  };
}
export function watch() {
  return { close() {}, on() { return this; } };
}
export const promises = {
  readFile: async (p, o) => readFileSync(p, o),
  writeFile: async (p, d, o) => writeFileSync(p, d, o),
  readdir: async (p, o) => readdirSync(p, o),
  stat: async (p) => statSync(p),
  mkdir: async (p) => mkdirSync(p),
  rm: async (p, o) => rmSync(p, o),
  unlink: async (p) => unlinkSync(p),
  rename: async (a, b) => renameSync(a, b),
  copyFile: async (a, b) => copyFileSync(a, b),
};
export const constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };
export function accessSync(p) {
  if (!existsSync(p)) throw vfs.enoent('access', p);
}

export default {
  existsSync, statSync, lstatSync, readFileSync, writeFileSync, appendFileSync, readdirSync, mkdirSync, copyFileSync,
  renameSync, rmSync, unlinkSync, openSync, readSync, closeSync, createReadStream, watch, promises, constants, accessSync,
};
