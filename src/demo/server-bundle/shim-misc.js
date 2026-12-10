// node:http・node:url・node:module・node:child_process・node:crypto の代わり（見本）。鯖の道で要る分だけ
import { Buffer } from 'buffer';

// ---- http：createServer の受け口を掴むだけ。listen はすぐ済ませる ----
export const captured = { handler: null };
export function createServer(handler) {
  captured.handler = handler;
  return {
    listen(...args) { const cb = args.find((a) => typeof a === 'function'); if (cb) queueMicrotask(cb); return this; },
    once() { return this; },
    on() { return this; },
    close(cb) { cb?.(); return this; },
    address() { return { port: 0, address: '127.0.0.1' }; },
  };
}
export const http = { createServer };

// ---- url ----
export function fileURLToPath(u) {
  const s = String(u?.href ?? u);
  return decodeURIComponent(s.replace(/^file:\/\//, ''));
}
export function pathToFileURL(p) {
  return new URL('file://' + encodeURI(p));
}
const URLx = globalThis.URL;
const URLSearchParamsx = globalThis.URLSearchParams;
export { URLx as URL, URLSearchParamsx as URLSearchParams };
export const url = { fileURLToPath, pathToFileURL, URL: URLx, URLSearchParams: URLSearchParamsx };

// ---- module：createRequire は Vivliostyle の本体の在りかを答えるだけ ----
export function createRequire() {
  const req = (id) => { throw new Error(`見本では require できません: ${id}`); };
  req.resolve = (id) => {
    if (id === '@vivliostyle/core') return '/repo/node_modules/@vivliostyle/core/lib/vivliostyle.js';
    throw new Error(`見本では探せません: ${id}`);
  };
  return req;
}
export const module_ = { createRequire };

// ---- child_process：組んで見る（PDF・EPUB）は見本では書き出さない。ボタンは動くが、少し待って「書き出しません」で終わる ----
export const DEMO_BUILD_MESSAGE = '見本なので、PDF・EPUB は書き出しません（ボタンだけ）';
function emitter() {
  const ls = {};
  return {
    on(ev, f) { (ls[ev] ??= []).push(f); return this; },
    once(ev, f) { return this.on(ev, f); },
    emit(ev, ...a) { for (const f of ls[ev] ?? []) f(...a); },
  };
}
export function spawn() {
  const child = emitter();
  child.stdout = emitter();
  child.stderr = emitter();
  child.kill = () => {};
  setTimeout(() => {
    child.stdout.emit('data', Buffer.from(DEMO_BUILD_MESSAGE + '\n'));
    child.emit('close', 0);
  }, 1200);
  return child;
}
export const child_process = { spawn };

// ---- crypto：sha256 だけ（写しが元から変わったかを見る所） ----
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
function sha256(bytes) {
  const l = bytes.length;
  const n = (((l + 9) >> 6) + 1) << 6;
  const m = new Uint8Array(n);
  m.set(bytes);
  m[l] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(n - 4, (l * 8) >>> 0);
  dv.setUint32(n - 8, Math.floor((l * 8) / 2 ** 32));
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}
export function createHash(algo) {
  if (algo !== 'sha256') throw new Error(`見本では ${algo} は使えません`);
  const chunks = [];
  return {
    update(d) { chunks.push(typeof d === 'string' ? Buffer.from(d, 'utf8') : Buffer.from(d)); return this; },
    digest(enc) {
      const hex = sha256(Buffer.concat(chunks));
      return enc === 'hex' ? hex : Buffer.from(hex, 'hex');
    },
  };
}
export function randomUUID() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
export const crypto = { createHash, randomUUID };
