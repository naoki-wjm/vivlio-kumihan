// 見本（アーティファクト）用の「仮の本棚」を一つの JSON に詰める。
// 本棚の本から選んだ話だけを写し（原稿は本のフォルダの写しから、無ければ元の原稿を読むだけ）、
// 本の設定・目録を選んだ話に合わせて刈り、使う絵だけを添える。鯖が実行中に読むリポの物（テーマ・テンプレート・画面）も入れる。
// 出来上がり：{ "files": { "/shelf/<本>/…": { text } | { base64 }, "/repo/…": … } }
//
// 使い方：
//   node src/demo/snapshot.js --out out/demo/shelf.json \
//     --book books-local/<本>:<話>,<話> [--book …] [--write-shelf <本棚のフォルダ>]
//   <話> は原稿のファイル名（拡張子なし）。扉と目次の間の頁（frontPages）は選ばなくても入る。
//   --write-shelf を付けると、詰めた本棚をそのフォルダへ書き戻す（本物の鯖で確かめる用）。
// 書くのは --out と --write-shelf の先だけ。本のフォルダと元の原稿は読むだけ。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEXT_EXT = new Set(['.md', '.json', '.css', '.html', '.js', '.mjs', '.txt', '.svg']);

function args(argv) {
  const o = { books: [], out: null, writeShelf: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') o.out = argv[++i];
    else if (a === '--book') o.books.push(argv[++i]);
    else if (a === '--write-shelf') o.writeShelf = argv[++i];
    else throw new Error(`知らない引数: ${a}`);
  }
  if (!o.out || !o.books.length) throw new Error('使い方: node src/demo/snapshot.js --out <JSON> --book <本のフォルダ>:<話>,<話> [--book …] [--write-shelf <フォルダ>]');
  return o;
}

const files = {};
function put(key, buf) {
  const ext = path.extname(key).toLowerCase();
  files[key] = TEXT_EXT.has(ext) ? { text: buf.toString('utf8') } : { base64: buf.toString('base64') };
}
const putText = (key, s) => { files[key] = { text: s }; };

// フロントマターの tags（「- 名前」の並び）だけを読む
function tagsOf(raw) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!m) return [];
  const t = /^tags:\s*\r?\n((?:\s*-\s*.*\r?\n?)*)/m.exec(m[1]);
  if (!t) return [];
  return t[1].split(/\r?\n/).map((l) => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean);
}
function partMatches(part, name, raw) {
  const m = part.match ?? {};
  if (m.filename && new RegExp(m.filename).test(name)) return true;
  if (m.tag && tagsOf(raw).includes(m.tag)) return true;
  return false;
}
// 原稿の中で使う絵：青空文庫式の絵の注記（…（ファイル名.jpg、…）入る）・Markdown の絵・Obsidian の ![[…]]
function figuresOf(raw) {
  const out = [];
  for (const m of raw.matchAll(/［＃[^］]*?（([^、）]+?\.(?:jpe?g|png|gif|webp|svg))/gi)) out.push(m[1]);
  for (const m of raw.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) if (!/^https?:/.test(m[1])) out.push(decodeURI(m[1]));
  for (const m of raw.matchAll(/!\[\[([^\]|#]+)/g)) out.push(m[1]);
  return out;
}

function packBook(spec) {
  const i = spec.lastIndexOf(':');
  const dir = path.resolve(spec.slice(0, i));
  const picks = spec.slice(i + 1).split(',').map((s) => s.trim()).filter(Boolean);
  const slug = path.basename(dir);
  const book = JSON.parse(fs.readFileSync(path.join(dir, 'book.json'), 'utf8'));
  const srcDir = book.source?.dir ? path.resolve(dir, book.source.dir) : null;
  const key = (rel) => `/shelf/${slug}/${rel.replace(/\\/g, '/')}`;

  // 原稿：写し（本のフォルダの manuscript/）→ 元の原稿（読むだけ）
  const readMs = (name) => {
    for (const d of [path.join(dir, 'manuscript'), srcDir]) {
      if (!d) continue;
      const f = path.join(d, `${name}.md`);
      if (fs.existsSync(f)) return fs.readFileSync(f);
    }
    throw new Error(`${slug}: 原稿が見つかりません（${name}）`);
  };
  const fronts = (book.frontPages ?? []).filter((n) => {
    try { readMs(n); return true; } catch { return false; }
  });
  const raws = new Map();
  for (const n of [...fronts, ...picks]) {
    const buf = readMs(n);
    raws.set(n, buf.toString('utf8'));
    put(key(`manuscript/${n}.md`), buf);
  }

  // 本の設定を刈る
  const b = structuredClone(book);
  b.source = { dir: 'manuscript', order: picks };
  for (const k of ['titleFromFilename', 'requireTags']) if (book.source?.[k] != null) b.source[k] = book.source[k];
  if (book.frontPages) b.frontPages = fronts;
  let keptParts = null;
  if (Array.isArray(book.parts)) {
    b.parts = book.parts.filter((p) => picks.some((n) => partMatches(p, n, raws.get(n))));
    keptParts = new Set(b.parts.map((p) => p.id));
    for (const k of ['partCoverPages', 'partStart', 'partCovers']) {
      if (!b[k]) continue;
      b[k] = Object.fromEntries(Object.entries(b[k]).filter(([id]) => keptParts.has(id)));
    }
  }
  if (b.credits) b.credits = Object.fromEntries(Object.entries(b.credits).filter(([n]) => picks.includes(n) || fronts.includes(n)));
  if (b.chapterLabels) b.chapterLabels = Object.fromEntries(Object.entries(b.chapterLabels).filter(([n]) => picks.includes(n)));
  // 見本で使わない物（答え合わせの表・控えの書き込み・入稿と読む用 PDF だけの絵・組む Chrome の道筋）
  for (const k of ['reference', '_note', 'coverImage', 'backCoverImage', 'boardImage', 'boardBackImage', 'browser']) delete b[k];
  putText(key('book.json'), `${JSON.stringify(b, null, 2)}\n`);

  // 目録を刈る
  const cf = path.join(dir, 'contents.json');
  if (fs.existsSync(cf)) {
    const c = JSON.parse(fs.readFileSync(cf, 'utf8'));
    const names = new Set([...picks, ...fronts]);
    if (c.episodes) c.episodes = Object.fromEntries(Object.entries(c.episodes).filter(([n]) => names.has(n)));
    if (c.parts && keptParts) c.parts = Object.fromEntries(Object.entries(c.parts).filter(([id]) => keptParts.has(id)));
    if (Array.isArray(c.order)) c.order = c.order.map((p) => ({ ...p, episodes: (p.episodes ?? []).filter((n) => names.has(n)) })).filter((p) => p.episodes.length);
    delete c.trash;
    putText(key('contents.json'), `${JSON.stringify(c, null, 2)}\n`);
  }

  // 本ごとの CSS（横書き）
  const cssNames = book.css ? [].concat(book.css) : ['book.css'];
  for (const n of cssNames) {
    const f = path.join(dir, n);
    if (fs.existsSync(f)) put(key(n), fs.readFileSync(f));
  }

  // 使う絵だけ
  const want = new Set();
  const addImg = (p) => { if (p) want.add(p.replace(/\\/g, '/')); };
  addImg(b.titleImage);
  for (const p of b.parts ?? []) addImg(p.cover);
  for (const p of Object.values(b.partCovers ?? {})) addImg(p);
  for (const s of b.speakers ?? []) {
    addImg(s.icon);
    for (const f of Object.values(s.faces ?? {})) addImg(typeof f === 'string' ? f : f?.icon);
  }
  for (const raw of raws.values()) for (const f of figuresOf(raw)) addImg(f.includes('/') ? f : `images/${f}`);
  let imgBytes = 0;
  const missing = [];
  for (const rel of want) {
    const f = path.resolve(dir, rel);
    if (!f.startsWith(dir) || !fs.existsSync(f)) { missing.push(rel); continue; }
    const buf = fs.readFileSync(f);
    imgBytes += buf.length;
    put(key(rel), buf);
  }
  return { slug, picks, fronts, parts: b.parts?.map((p) => p.id) ?? null, images: [...want].filter((r) => !missing.includes(r)), missing, imgBytes };
}

// 鯖が実行中に読むリポの物
function packRepo() {
  const walk = (rel) => {
    const full = path.join(ROOT, rel);
    for (const e of fs.readdirSync(full, { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) walk(r);
      else put(`/repo/${r.replace(/\\/g, '/')}`, fs.readFileSync(path.join(ROOT, r)));
    }
  };
  for (const d of ['themes', 'templates', 'src/studio/public']) walk(d);
  for (const f of ['src/linebreak.js', 'package.json']) put(`/repo/${f}`, fs.readFileSync(path.join(ROOT, f)));
  // Vivliostyle の本体（鯖は require.resolve('@vivliostyle/core') を読んで包む）
  const core = 'node_modules/@vivliostyle/core/lib/vivliostyle.js';
  put(`/repo/${core}`, fs.readFileSync(path.join(ROOT, core)));
}

function writeShelf(dest) {
  for (const [k, v] of Object.entries(files)) {
    if (!k.startsWith('/shelf/')) continue;
    const f = path.join(dest, k.slice('/shelf/'.length));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, v.text != null ? v.text : Buffer.from(v.base64, 'base64'));
  }
}

const o = args(process.argv.slice(2));
const report = o.books.map(packBook);
packRepo();
const json = JSON.stringify({ files });
fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
fs.writeFileSync(o.out, json);
if (o.writeShelf) writeShelf(path.resolve(o.writeShelf));
for (const r of report) {
  console.log(`${r.slug}: 話 ${r.picks.join(', ')}${r.fronts.length ? ` ／ 扉と目次の間 ${r.fronts.join(', ')}` : ''}${r.parts ? ` ／ 部 ${r.parts.join(', ')}` : ''} ／ 絵 ${r.images.length} 枚 ${(r.imgBytes / 1024).toFixed(0)} KB${r.missing.length ? ` ／ 見つからない絵: ${r.missing.join(', ')}` : ''}`);
}
const repoBytes = Object.entries(files).filter(([k]) => k.startsWith('/repo/')).reduce((s, [, v]) => s + (v.text != null ? Buffer.byteLength(v.text) : v.base64.length * 0.75), 0);
console.log(`ファイル ${Object.keys(files).length} 本（リポの物 ${(repoBytes / 1024).toFixed(0)} KB）／ JSON ${(Buffer.byteLength(json) / 1024 / 1024).toFixed(2)} MB → ${o.out}`);
