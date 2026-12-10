// node:path の代わり（見本）。posix だけ。今の所（cwd）は /repo
const CWD = '/repo';

function normalizeParts(p, absolute) {
  const out = [];
  for (const s of p.split('/')) {
    if (!s || s === '.') continue;
    if (s === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (!absolute) out.push('..');
    } else out.push(s);
  }
  return out;
}
const fix = (p) => String(p).replace(/\\/g, '/');
export const sep = '/';
export const delimiter = ':';
export function isAbsolute(p) {
  return fix(p).startsWith('/');
}
export function normalize(p0) {
  const p = fix(p0);
  if (p === '') return '.';
  const abs = p.startsWith('/');
  const trail = p.endsWith('/');
  const body = normalizeParts(p, abs).join('/');
  const r = (abs ? '/' : '') + body;
  return (r || (abs ? '/' : '.')) + (trail && body ? '/' : '');
}
export function join(...xs) {
  const p = xs.filter((x) => x !== '').map(fix).join('/');
  return p ? normalize(p) : '.';
}
export function resolve(...xs) {
  let p = '';
  for (let i = xs.length - 1; i >= 0 && !p.startsWith('/'); i--) {
    const x = fix(xs[i]);
    if (!x) continue;
    p = p ? `${x}/${p}` : x;
  }
  if (!p.startsWith('/')) p = `${CWD}/${p}`;
  const r = '/' + normalizeParts(p, true).join('/');
  return r;
}
export function dirname(p0) {
  const p = fix(p0).replace(/\/+$/, '');
  if (!p) return '/';
  const i = p.lastIndexOf('/');
  if (i < 0) return '.';
  if (i === 0) return '/';
  return p.slice(0, i);
}
export function basename(p0, ext) {
  const p = fix(p0).replace(/\/+$/, '');
  let b = p.slice(p.lastIndexOf('/') + 1);
  if (ext && b.endsWith(ext) && b !== ext) b = b.slice(0, -ext.length);
  return b;
}
export function extname(p0) {
  const b = basename(p0);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i);
}
export function relative(from0, to0) {
  const a = resolve(from0).split('/').filter(Boolean);
  const b = resolve(to0).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}
export function parse(p) {
  const base = basename(p);
  const ext = extname(p);
  const dir = dirname(p);
  return { root: isAbsolute(p) ? '/' : '', dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
}
export function format(o) {
  const dir = o.dir ?? o.root ?? '';
  const base = o.base ?? `${o.name ?? ''}${o.ext ?? ''}`;
  return dir ? (dir.endsWith('/') ? dir + base : `${dir}/${base}`) : base;
}
export function toNamespacedPath(p) {
  return p;
}
const path = { sep, delimiter, isAbsolute, normalize, join, resolve, dirname, basename, extname, relative, parse, format, toNamespacedPath };
path.posix = path;
path.win32 = path;
export const posix = path;
export const win32 = path;
export default path;
