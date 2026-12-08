// 本の絵：本のフォルダの images/ の一覧・送り込み、表紙・書名の扉・章扉に当てる絵の読み書き。
// 書くのは images/ に足す絵と、本のフォルダの book.json だけ（書く前の中身は book.json.bak に控える）。既にある絵は上書きしない
import fs from 'node:fs';
import path from 'node:path';
import { loadBook, imageSize, IMAGES_DIR, markColophon, partCoverShown } from './build.js';
import { loadManuscripts } from './manuscript.js';
import { DEFAULT_LAYOUT } from './layout.js';
import { resolveSourceDir } from './source.js';
import { yokoPartCoverShown } from './yoko/build.js';

const EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;

const bookFile = (dir) => path.join(dir, 'book.json');
const imagesDir = (dir) => path.join(dir, IMAGES_DIR);

/** images/ の絵（名前・画素の横縦） */
export function listImages(dir) {
  const d = imagesDir(dir);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d)
    .filter((n) => EXTS.includes(path.extname(n).toLowerCase()) && fs.statSync(path.join(d, n)).isFile())
    .sort((a, b) => a.localeCompare(b, 'ja'))
    .map((name) => {
      const fd = fs.openSync(path.join(d, name), 'r');
      const buf = Buffer.alloc(256 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const s = imageSize(buf.subarray(0, n));
      return { name, width: s?.width ?? null, height: s?.height ?? null };
    });
}

/** 絵の名前を images/ に置ける形にする（道筋の記号・注記の記号を外す） */
export function safeImageName(name) {
  const base = path.basename(String(name ?? '')).replace(/[\\/:*?"<>|［］（）、\u0000-\u001f]/g, '_').trim();
  return base || 'image';
}

/**
 * 絵を images/ に足す。名前が既にあれば「名前-2」の形に変える（上書きしない）。絵として読めない物は断る
 * @returns {{ name, width, height }}
 */
export function saveImage(dir, name, buf) {
  if (!buf?.length) throw new Error('絵が空です');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('絵が大きすぎます（30MB まで）');
  const size = imageSize(buf);
  if (!size) throw new Error('絵として読めません（PNG・JPEG・GIF・WebP）');
  let file = safeImageName(name);
  let ext = path.extname(file).toLowerCase();
  if (!EXTS.includes(ext)) {
    ext = buf[0] === 0x89 ? '.png' : buf[0] === 0xff ? '.jpg' : buf.toString('latin1', 0, 3) === 'GIF' ? '.gif' : '.webp';
    file += ext;
  }
  const d = imagesDir(dir);
  fs.mkdirSync(d, { recursive: true });
  const stem = file.slice(0, -path.extname(file).length);
  for (let k = 2; fs.existsSync(path.join(d, file)); k++) file = `${stem}-${k}${path.extname(file)}`;
  fs.writeFileSync(path.join(d, file), buf);
  return { name: file, ...size };
}

/** 本の部（id・名前・奥付か）。部を分けていない本も、読み込んだ形のまま */
function partsOf(dir) {
  const book = loadBook(dir);
  const src = resolveSourceDir(book, 'auto');
  const { parts } = loadManuscripts(book, () => {}, src.dir);
  markColophon(parts);
  // 横書きの本は部の扉の決まりが違う（部が一つの本・名前の無い部には扉を作らない）
  const yoko = book.writingMode === 'horizontal-tb';
  return parts.map((p) => ({ ...p, coverShown: yoko ? yokoPartCoverShown(book, p, parts) : partCoverShown(book, p) }));
}

const fileOf = (p) => (p ? path.basename(String(p)) : null);

/** 表紙・書名の扉・各部の章扉に当ててある絵（images/ の名前。当てていなければ null）と、絵の一覧 */
/**
 * 頁いっぱいの絵（表紙・扉・章扉）を描く時の大きさ。仕上がりに塗り足しを四方に足した mm と、350dpi・600dpi の画素。
 * 頁と縦横比がほぼ同じ絵は頁いっぱいに敷くので、この比で描けば端まで切れずに出る
 */
export function drawSize(layout = {}) {
  const L = { ...DEFAULT_LAYOUT, ...layout };
  const [w, h] = L.trim.map(Number);
  const bleed = Number(L.bleed ?? 0);
  const mm = [w + 2 * bleed, h + 2 * bleed];
  const px = (dpi) => mm.map((v) => Math.round((v / 25.4) * dpi));
  return { trim: [w, h], bleed, mm, px350: px(350), px600: px(600) };
}

export function readPictures(dir) {
  const raw = JSON.parse(fs.readFileSync(bookFile(dir), 'utf8'));
  const cfg = new Map((Array.isArray(raw.parts) ? raw.parts : []).map((p) => [String(p.id), p]));
  return {
    title: raw.title ?? '',
    images: listImages(dir),
    cover: fileOf(raw.coverImage),
    titleImage: fileOf(raw.titleImage),
    backCover: fileOf(raw.backCoverImage),
    board: fileOf(raw.boardImage),
    boardBack: fileOf(raw.boardBackImage),
    drawSize: drawSize(raw.layout),
    parts: partsOf(dir).map((p) => ({
      id: p.id,
      title: p.title,
      colophon: !!p.colophon,
      coverShown: p.coverShown,
      cover: fileOf(cfg.get(String(p.id))?.cover ?? raw.partCovers?.[String(p.id)]),
    })),
  };
}

/**
 * 絵を当てる・外す。kind: cover（カバー表。EPUB の表紙・読む用 PDF）/ board（表紙）/ boardBack（裏表紙）/ back（カバー裏）/ title（書名の扉）/ part（章扉。id は部の id）。file が空なら外す
 * 章扉は、本の設定の部（parts）に書いてある部ならそこの cover に、無ければ partCovers に書く
 */
export function setPicture(dir, { kind, id, file }) {
  const before = fs.readFileSync(bookFile(dir), 'utf8');
  const raw = JSON.parse(before);
  let rel = null;
  if (file) {
    const name = path.basename(String(file));
    if (!fs.existsSync(path.join(imagesDir(dir), name))) throw new Error(`絵がありません: ${name}`);
    rel = `${IMAGES_DIR}/${name}`;
  }
  const put = (obj, key) => { if (rel) obj[key] = rel; else delete obj[key]; };
  if (kind === 'cover') put(raw, 'coverImage');
  else if (kind === 'title') put(raw, 'titleImage');
  else if (kind === 'back') put(raw, 'backCoverImage');
  else if (kind === 'board') put(raw, 'boardImage');
  else if (kind === 'boardBack') put(raw, 'boardBackImage');
  else if (kind === 'part') {
    const pid = String(id ?? '');
    const cfg = (Array.isArray(raw.parts) ? raw.parts : []).find((p) => String(p.id) === pid);
    if (cfg) put(cfg, 'cover');
    else {
      const map = { ...(raw.partCovers ?? {}) };
      put(map, pid);
      if (Object.keys(map).length) raw.partCovers = map; else delete raw.partCovers;
    }
  } else throw new Error('何に当てるのかが分かりません');
  const after = JSON.stringify(raw, null, 2) + '\n';
  if (after === before) return false;
  fs.writeFileSync(bookFile(dir) + '.bak', before);
  fs.writeFileSync(bookFile(dir), after);
  return true;
}

/** images/ の絵の道筋（無ければ null） */
export function imagePath(dir, name) {
  const f = path.join(imagesDir(dir), path.basename(String(name ?? '')));
  return fs.existsSync(f) && fs.statSync(f).isFile() ? f : null;
}
