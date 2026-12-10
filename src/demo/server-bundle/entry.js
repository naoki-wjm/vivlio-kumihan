// 見本（アーティファクト）の心臓部：本物の鯖（src/studio/server.js）を、ブラウザの中の仮の本棚の上で動かす。
// 読むと window.KhDemoServer ができる。
//   const srv = await KhDemoServer.create(vfs)   // vfs = { files: { 道筋: { text } | { base64 } } }
//   const res = await srv.handle({ method, url, headers, body })  // → { status, headers, body: string | Uint8Array }
//   await srv.reset()                             // create した時の中身に戻す（トップに戻った時）
// 本は /shelf/<本>/、リポの物は /repo/ の下。組んだ物は鯖が /repo/out/<本>/ に書く（仮の本棚の中だけ）
import './globals.js';
import { Buffer } from 'buffer';
import * as vfs from './vfs.js';
import { captured } from './shim-misc.js';

const TEXTY = /^(text\/|application\/(json|javascript|xml|xhtml\+xml))|image\/svg\+xml/;

function headerOf(h, name) {
  const k = Object.keys(h).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? h[k] : undefined;
}

/** 受け口へ一つ頼む。req・res は鯖が使う分だけの偽物 */
function call(handler, { method = 'GET', url = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve) => {
    const chunks = [];
    let status = 200;
    const hdrs = {};
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const bufs = chunks.map((c) => (typeof c === 'string' ? Buffer.from(c, 'utf8') : Buffer.from(c)));
      const all = Buffer.concat(bufs);
      const type = String(headerOf(hdrs, 'Content-Type') ?? '');
      const out = TEXTY.test(type) || (!type && chunks.every((c) => typeof c === 'string')) ? all.toString('utf8') : new Uint8Array(all);
      resolve({ status, headers: hdrs, body: out });
    };
    const res = {
      statusCode: 200,
      headersSent: false,
      writeHead(code, h) { status = code; this.statusCode = code; Object.assign(hdrs, h ?? {}); this.headersSent = true; return this; },
      setHeader(k, v) { hdrs[k] = v; },
      getHeader(k) { return headerOf(hdrs, k); },
      removeHeader(k) { delete hdrs[k]; },
      write(c) { chunks.push(c); return true; },
      end(c) { if (c != null && typeof c !== 'function') chunks.push(c); finish(); return this; },
      on() { return this; },
      once() { return this; },
      emit() { return false; },
    };
    // 中身（POST）：鯖が data・end を聞き始めてから流す
    const ls = { data: [], end: [], error: [] };
    let scheduled = false;
    const payload = body == null ? null : typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
    const req = {
      method: method.toUpperCase(),
      url,
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
      on(ev, f) {
        (ls[ev] ??= []).push(f);
        if (ev === 'end' && !scheduled) {
          scheduled = true;
          setTimeout(() => {
            if (payload && payload.length) for (const g of ls.data) g(payload);
            for (const g of ls.end) g();
          }, 0);
        }
        return this;
      },
      once(ev, f) { return this.on(ev, f); },
      destroy() {},
    };
    Promise.resolve()
      .then(() => handler(req, res))
      .catch((e) => {
        console.error(e);
        if (!done) { status = 500; hdrs['Content-Type'] = 'application/json; charset=utf-8'; chunks.length = 0; chunks.push(JSON.stringify({ error: String(e?.message ?? e) })); finish(); }
      });
  });
}

let studioModule = null;
async function boot() {
  captured.handler = null;
  studioModule ??= await import('../../studio/server.js');
  await studioModule.startStudio('/shelf', { port: 0, host: '127.0.0.1' });
  if (!captured.handler) throw new Error('鯖の受け口が掴めませんでした');
  return captured.handler;
}

async function create(seed) {
  if (!seed || typeof seed !== 'object' || !seed.files) throw new Error('仮の本棚（{ files: {…} }）を渡してください');
  vfs.load(seed);
  let handler = await boot();
  let pending = null;
  return {
    async handle(r) {
      if (pending) await pending;
      return call(handler, r);
    },
    /** create した時の中身に戻し、鯖を立て直す（開いた本の覚えも捨てる） */
    reset() {
      pending = (async () => {
        vfs.reset();
        handler = await boot();
      })();
      return pending.finally(() => { pending = null; });
    },
  };
}

window.KhDemoServer = { create };
