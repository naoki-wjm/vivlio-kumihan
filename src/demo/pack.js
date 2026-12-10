// 見本（アーティファクト）の置き場の形に詰める：
//   node src/demo/pack.js [--server out/demo/kh-server.js] [--shelf out/demo/shelf.json] [--out out/demo/site]
// 画面の頁（トップ・見開き・巻物・設定）と JS・CSS を、置き場の自分のファイル（相対の道筋）として書き出し、
// 頁の行き来と住所の読み方を、外の窓（shell/index.html）に頼む形（kh-shim.js の __kh）に書き換える。
// 本文は shelf.json（src/demo/snapshot.js が作る）にだけ入る。ここでは本文を扱わない。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUBLIC = path.join(ROOT, 'src', 'studio', 'public');
const SHELL = path.join(ROOT, 'src', 'demo', 'shell');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? path.resolve(args[i + 1]) : path.join(ROOT, def);
};
const SERVER = opt('server', 'out/demo/kh-server.js');
const SHELF = opt('shelf', 'out/demo/shelf.json');
const OUT = opt('out', 'out/demo/site');

// 画面の頁：鯖の住所 → 置き場のファイル名（shell/index.html の PAGES と揃える）
const PAGES = { 'top.html': 'top.html', 'index.html': 'spread.html', 'maki.html': 'maki.html', 'settings.html': 'settings.html' };

/** 画面の JS の書き換え。直す所が見つからなければ止める（画面の JS が変わった時に気付けるように） */
function rewriteJs(name, text) {
  let t = text;
  const must = (re, to, label) => {
    if (!re.test(t)) throw new Error(`${name}: 書き換える所（${label}）が見つかりません`);
    t = t.replace(re, to);
  };
  // 巻物：話を閉じた時に住所の # を消す
  if (name === 'maki.js') must(/history\.replaceState\(null, '', location\.pathname\)/g, "history.replaceState(null, '', location.href.split('#')[0])", '住所の # を消す');
  // 巻物：キーボードで縮む「見えている範囲」は外の窓から借りる（kh-shim.js の __kh.vv）
  if (name === 'maki.js') must(/window\.visualViewport/g, '(__kh.vv || window.visualViewport)', 'visual viewport');
  // 頁の行き来は外の窓へ
  t = t.replace(/location\.href = ([^;\n]+);/g, '__kh.go($1);');
  // 本の住所の読み方（/b/<本>/…）
  t = t.replace(/location\.pathname/g, '__kh.pathname');
  t = t.replace(/location\.search/g, '__kh.search');
  // 折り返しの計算（巻物）：置き場では static/ の隣の lib/
  t = t.replace(/(['"])\/lib\/linebreak\.js\1/g, '$1../lib/linebreak.js$1');
  const left = t.match(/.{0,40}(location\.(pathname|search|assign|replace|reload)|location\.href\s*=[^=]|location\s*=[^=]).{0,40}/);
  if (left) throw new Error(`${name}: 書き換えていない住所の読み方・行き来が残っています：${left[0]}`);
  return t;
}

/** 画面の頁の書き換え：kh-shim.js を最初に読み、/static/ などを相対に */
function rewriteHtml(name, text) {
  let t = text
    .replace(/(href|src)="\/static\//g, '$1="static/')
    .replace(/src="\/vivliostyle\.js"/g, 'src="vivliostyle.js"')
    .replace(/import\('\/static\/maki-lines\.js'\)/g, "import('./static/maki-lines.js')")
    .replace(/location\.search/g, '__kh.search');
  if (/(href|src)="\/(static|lib|vivliostyle)/.test(t)) throw new Error(`${name}: 相対にしていない読み込みが残っています`);
  if (!/<meta charset="utf-8">/i.test(t)) throw new Error(`${name}: <meta charset> が見つかりません`);
  // 設定の画面の「一冊まるごと組む」：見本では灰色にして、押しても何も起きないように
  if (name === 'settings.html') {
    if (!/id="out-go"/.test(t)) throw new Error('settings.html: 「一冊まるごと組む」のボタンが見つかりません');
    const lid = `<style>#out-go{opacity:.45;cursor:not-allowed;filter:grayscale(1)}</style>
<script>
for (const k of ['click', 'keydown', 'pointerdown']) window.addEventListener(k, (e) => {
  if (e.target.closest && e.target.closest('#out-go') && (k !== 'keydown' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
document.addEventListener('DOMContentLoaded', () => { const b = document.getElementById('out-go'); if (b) { b.title = '見本では組みません（PDF・EPUB は書き出しません）'; b.setAttribute('aria-disabled', 'true'); } });
</script>`;
    t = t.replace(/<\/head>/i, `${lid}\n</head>`);
  }
  return t.replace(/(<meta charset="utf-8">)/i, '$1\n<script src="static/kh-shim.js"></script>');
}

function main() {
  for (const f of [SERVER, SHELF]) if (!fs.existsSync(f)) throw new Error(`まだありません：${path.relative(ROOT, f)}`);
  fs.mkdirSync(path.join(OUT, 'static'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'lib'), { recursive: true });
  for (const f of fs.readdirSync(PUBLIC)) {
    const src = fs.readFileSync(path.join(PUBLIC, f), 'utf8');
    if (f.endsWith('.html')) {
      if (!PAGES[f]) continue;
      fs.writeFileSync(path.join(OUT, PAGES[f]), rewriteHtml(f, src));
    } else if (f.endsWith('.js')) {
      fs.writeFileSync(path.join(OUT, 'static', f), rewriteJs(f, src));
    } else {
      fs.writeFileSync(path.join(OUT, 'static', f), src);
    }
  }
  fs.copyFileSync(path.join(SHELL, 'kh-shim.js'), path.join(OUT, 'static', 'kh-shim.js'));
  fs.copyFileSync(path.join(SHELL, 'index.html'), path.join(OUT, 'index.html'));
  fs.copyFileSync(path.join(ROOT, 'src', 'linebreak.js'), path.join(OUT, 'lib', 'linebreak.js'));
  // Vivliostyle の本体（鯖の /vivliostyle.js と同じ包み方）
  const require = createRequire(path.join(ROOT, 'package.json'));
  const core = fs.readFileSync(require.resolve('@vivliostyle/core'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '');
  fs.writeFileSync(path.join(OUT, 'vivliostyle.js'), `(function(){var module={exports:{}};var exports=module.exports;\n${core}\n;window.Vivliostyle=module.exports;})();\n`);
  fs.copyFileSync(SERVER, path.join(OUT, 'kh-server.js'));
  fs.copyFileSync(SHELF, path.join(OUT, 'shelf.json'));
  let total = 0;
  const list = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { const s = fs.statSync(p).size; total += s; list.push([path.relative(OUT, p).replace(/\\/g, '/'), s]); }
    }
  };
  walk(OUT);
  for (const [p, s] of list.sort()) console.log(`${String(Math.round(s / 1024)).padStart(7)} KB  ${p}`);
  console.log(`計 ${(total / 1048576).toFixed(1)} MB → ${path.relative(ROOT, OUT)}`);
}

main();
