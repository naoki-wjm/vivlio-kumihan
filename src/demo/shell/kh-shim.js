// 見本（アーティファクト）の中の窓で、画面の頁（トップ・見開き・巻物・設定）より先に読む部品。
// 鯖の口（/api/…・/gen/…・/img/… など）への fetch を横取りし、外の窓で動く鯖（kh-server.js）に答えさせる。
// 頁の行き来（__kh.go）は外の窓に頼む（中の窓を開き直す）。src/demo/pack.js が画面の JS を __kh を使う形に書き換えてある。
(() => {
  const host = window.parent && window.parent.__khHost;
  if (!host) {
    document.addEventListener('DOMContentLoaded', () => { document.body.textContent = 'この頁は見本の外の窓（index.html）から開いてください。'; });
    return;
  }
  // 置き場の自分のファイルは /_f/<版>/ の下。それ以外の同じ住所は鯖の口
  const OWN = location.pathname.replace(/[^/]*$/, '');
  const isServer = (u) => u.origin === location.origin && !u.pathname.startsWith(OWN);
  const base = () => location.origin + host.path;
  window.__kh = {
    pathname: host.path,
    search: host.search,
    go: (url) => host.go(new URL(String(url), base()).href),
  };

  // iPhone のキーボード：中の窓の visual viewport は縮まないので、外の窓の visual viewport から
  // 「中の窓のうち見えている範囲」を出して巻物に渡す（pack.js が maki.js の window.visualViewport を __kh.vv に替える）
  const pvv = window.parent.visualViewport;
  const frameEl = window.frameElement;
  if (pvv && frameEl) {
    const ev = new EventTarget();
    const span = () => {
      const r = frameEl.getBoundingClientRect();
      const top = Math.max(r.top, pvv.offsetTop);
      const bottom = Math.min(r.bottom, pvv.offsetTop + pvv.height);
      return { top: top - r.top, height: Math.max(0, bottom - top) };
    };
    window.__kh.vv = {
      get scale() { return pvv.scale; },
      get width() { return pvv.width; },
      get height() { return span().height; },
      get offsetTop() { return span().top; },
      get offsetLeft() { return 0; },
      get pageTop() { return span().top; },
      addEventListener: (t, f, o) => ev.addEventListener(t, f, o),
      removeEventListener: (t, f, o) => ev.removeEventListener(t, f, o),
    };
    const fire = (t) => () => ev.dispatchEvent(new Event(t));
    pvv.addEventListener('resize', fire('resize'));
    pvv.addEventListener('scroll', fire('scroll'));
    window.parent.addEventListener('scroll', fire('scroll'));
  }

  const IMG = /\.(png|jpe?g|gif|webp|svg)(\?|#|$)/i;
  const dataCache = new Map();
  function toB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const asBytes = (b) => (typeof b === 'string' ? new TextEncoder().encode(b) : new Uint8Array(b));
  // 鯖の口の絵を data: に（同じ絵は一度だけ）
  function dataUrl(u) {
    const key = u.pathname + u.search;
    if (!dataCache.has(key)) {
      dataCache.set(key, ask('GET', key, {}, null).then((r) => {
        if (r.status !== 200) return null;
        const type = (r.headers['Content-Type'] || r.headers['content-type'] || 'image/png').split(';')[0];
        return `data:${type};base64,${toB64(asBytes(r.body))}`;
      }));
    }
    return dataCache.get(key);
  }
  // 鯖に頼む。302 は追いかける
  async function ask(method, url, headers, body) {
    let r = await host.handle({ method, url, headers, body });
    for (let i = 0; i < 5 && r.status >= 300 && r.status < 400 && r.headers && (r.headers.Location || r.headers.location); i++) {
      const to = new URL(r.headers.Location || r.headers.location, location.origin + url);
      url = to.pathname + to.search;
      method = 'GET';
      body = null;
      r = await host.handle({ method, url, headers, body });
    }
    r.headers = r.headers || {};
    return r;
  }
  // 鯖から来た HTML・CSS の中の絵の住所を data: に（Vivliostyle が組む頁・CSS の背景の絵）
  async function inlineImages(text, from) {
    const found = new Map();
    const re = /(src|href)=("|')([^"']+)\2|url\(\s*("|')?([^"')]+)\4\s*\)/g;
    for (const m of text.matchAll(re)) {
      const raw = m[3] ?? m[5];
      if (!raw || raw.startsWith('data:') || !IMG.test(raw)) continue;
      let u;
      try { u = new URL(raw.replace(/&amp;/g, '&'), from); } catch { continue; }
      if (isServer(u) && !found.has(raw)) found.set(raw, dataUrl(u));
    }
    if (!found.size) return text;
    const done = new Map();
    for (const [raw, p] of found) done.set(raw, await p);
    return text.replace(re, (all, attr, q, v1, q2, v2) => {
      const raw = v1 ?? v2;
      const d = done.get(raw);
      if (!d) return all;
      return attr ? `${attr}=${q}${d}${q}` : `url("${d}")`;
    });
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const req = typeof input === 'object' && input && 'url' in input ? input : null;
    const u = new URL(req ? req.url : String(input), base());
    if (!isServer(u)) return realFetch(input, init);
    const method = String(init.method || (req && req.method) || 'GET').toUpperCase();
    let body = init.body ?? null;
    if (body == null && req && method !== 'GET' && method !== 'HEAD') body = new Uint8Array(await req.arrayBuffer());
    if (body instanceof Blob) body = new Uint8Array(await body.arrayBuffer());
    else if (body instanceof ArrayBuffer) body = new Uint8Array(body);
    else if (ArrayBuffer.isView(body)) body = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    else if (body instanceof URLSearchParams) body = body.toString();
    const headers = {};
    new Headers(init.headers || (req && req.headers) || {}).forEach((v, k) => { headers[k] = v; });
    const r = await ask(method, u.pathname + u.search, headers, body);
    const type = r.headers['Content-Type'] || r.headers['content-type'] || '';
    let out = r.body;
    if (/text\/(html|css)|xhtml/.test(type) && out != null) {
      const text = typeof out === 'string' ? out : new TextDecoder().decode(out);
      out = await inlineImages(text, location.origin + u.pathname);
    } else if (out != null && typeof out !== 'string') out = new Uint8Array(out);
    const res = new Response(r.status === 204 || r.status === 304 ? null : out, { status: r.status, headers: r.headers });
    Object.defineProperty(res, 'url', { value: location.origin + u.pathname + u.search });
    return res;
  };

  // 頁の中の <img>（話者のアイコン・挿絵の見本・設定の画面の絵）も data: に
  function fixImg(img) {
    const raw = img.getAttribute('src');
    if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return;
    let u;
    try { u = new URL(raw, base()); } catch { return; }
    if (!isServer(u)) return;
    dataUrl(u).then((d) => { if (d && img.getAttribute('src') === raw) img.src = d; });
  }
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'attributes') { if (m.target.tagName === 'IMG') fixImg(m.target); continue; }
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'IMG') fixImg(n);
        else n.querySelectorAll?.('img').forEach(fixImg);
      }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });

  // 鯖の住所へのリンク（「トップ」など）は外の窓に頼む。画面の側の捌き（保存してから移る等）が先に動くよう、泡の終わりの window で受け、
  // 画面の側が preventDefault した時は何もしない
  window.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || a.target === '_blank') return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
    let u;
    try { u = new URL(href, base()); } catch { return; }
    if (!isServer(u)) return;
    e.preventDefault();
    window.__kh.go(u.href);
  });
})();
