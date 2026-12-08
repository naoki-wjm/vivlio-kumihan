// 組んだ紙の PDF（入稿用）から作る、ほかの出口。
//   読む用 PDF（<本>.read.pdf）：表紙の絵の頁 ＋ 入稿用の全頁 ＋ 裏表紙の絵の頁。どの頁も仕上がりの大きさ（塗り足しを落とす）
//   コピー本用 PDF（<本>.booklet.pdf）：中綴じの面付け。紙は判型の横を二倍にした大きさで、右綴じ（見開きの右に若い頁）
// PDF の読み書きは mupdf（Vivliostyle CLI がもう持っている物）。頁の並びを決める所は純粋な関数にして、テストで確かめる。
import fs from 'node:fs';
import path from 'node:path';

let mupdfMod = null;
async function mupdf() {
  mupdfMod ??= await import('mupdf');
  return mupdfMod;
}

// ---- 並びを決める（純粋な関数） ----

/** n を 4 の倍数へ切り上げる */
export function roundUp4(n) {
  return Math.ceil(n / 4) * 4;
}

/**
 * コピー本の頁の並び（一頁ずつの札）。
 *   { kind: 'page', n }（入稿用の n 頁目。1 から）・{ kind: 'cover' }・{ kind: 'back' }・{ kind: 'blank' }
 * 表紙があれば 1 頁目に置き、その裏（表 2）は白にする（入稿用の頁の奇数・偶数＝柱やノンブルの左右を崩さないため）。
 * 裏表紙があれば最後の頁に置く。4 の倍数に足りない分の白頁は、本文の最後の後ろ（裏表紙の直前）に足す。
 */
export function bookletSequence(pageCount, { cover = false, back = false } = {}) {
  const head = cover ? [{ kind: 'cover' }, { kind: 'blank' }] : [];
  const body = Array.from({ length: pageCount }, (_, i) => ({ kind: 'page', n: i + 1 }));
  const tail = back ? [{ kind: 'back' }] : [];
  const used = head.length + body.length + tail.length;
  const pad = Array.from({ length: roundUp4(used) - used }, () => ({ kind: 'blank' }));
  return [...head, ...body, ...pad, ...tail];
}

/**
 * 中綴じの面付け。total（4 の倍数）頁を、紙一枚ごとの表・裏の [左, 右] に割る（頁は 1 から）。
 * 紙は外側の一枚から順。表は折った時に外を向く面、裏は内を向く面。
 * 右綴じ（rtl）は見開きの右に若い頁が来るので、外側の一枚の表は [1, total]（左半分が 1 頁目＝表紙）。
 * 左綴じは左右が逆で [total, 1]。
 * 裏の左右は、紙を左右に裏返した（短辺とじで両面に刷った）時に見える並び。
 */
export function imposeSaddle(total, { rtl = true } = {}) {
  if (total % 4 !== 0) throw new Error(`面付けの頁数は 4 の倍数です（${total}）`);
  const sheets = [];
  for (let i = 0; i < total / 4; i++) {
    const outerHi = total - 2 * i; // 表の後ろ側
    const outerLo = 1 + 2 * i; // 表の前側
    const innerLo = 2 + 2 * i; // 裏の前側
    const innerHi = total - 1 - 2 * i; // 裏の後ろ側
    sheets.push(rtl
      ? { front: [outerLo, outerHi], back: [innerHi, innerLo] }
      : { front: [outerHi, outerLo], back: [innerLo, innerHi] });
  }
  return sheets;
}

/** 絵を w×h の枠いっぱいに敷く（縦横比を保ち、はみ出す分は切る）時の置き場 */
/**
 * 読む用 PDF の前後に足す頁（絵の道筋。null は白頁）。
 * 前：カバー（表）→ 表紙、後ろ：裏表紙 → カバー（裏）。カバーがあれば表紙・裏表紙の場所は白頁で埋める
 */
export function readingFrame({ cover = null, board = null, boardBack = null, back = null } = {}) {
  const head = cover ? [cover, board] : board ? [board] : [];
  const tail = back ? [boardBack, back] : boardBack ? [boardBack] : [];
  return { head, tail };
}

/** 絵の置き方：頁と縦横比がほぼ同じ（差が 3% 以内）なら頁いっぱいに敷き（はみ出しは切る）、違えば縦横比を保って白地の真ん中に収める */
export function imageFit(iw, ih, w, h) {
  const same = Math.abs(iw / ih - w / h) / (w / h) <= 0.03;
  if (same) return coverFit(iw, ih, w, h);
  const s = Math.min(w / iw, h / ih);
  return { x: (w - iw * s) / 2, y: (h - ih * s) / 2, w: iw * s, h: ih * s };
}

export function coverFit(iw, ih, w, h) {
  const s = Math.max(w / iw, h / ih);
  const dw = iw * s;
  const dh = ih * s;
  return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh };
}

// ---- PDF を作る ----

const n = (v) => Number(v.toFixed(4)).toString();

function boxOf(pageObj, key) {
  const b = pageObj.getInheritable(key);
  if (!b || b.isNull() || !b.isArray()) return null;
  const a = [0, 1, 2, 3].map((i) => b.get(i).asNumber());
  return [Math.min(a[0], a[2]), Math.min(a[1], a[3]), Math.max(a[0], a[2]), Math.max(a[1], a[3])];
}

/** 頁の仕上がりの枠（TrimBox。無ければ MediaBox） */
function trimOf(pageObj) {
  return boxOf(pageObj, 'TrimBox') ?? boxOf(pageObj, 'MediaBox');
}

/** 絵を w×h の頁にする内容の流れと資源 */
function imagePage(M, doc, file, w, h) {
  const img = new M.Image(fs.readFileSync(file));
  const ref = doc.addImage(img);
  const f = imageFit(img.getWidth(), img.getHeight(), w, h);
  const contents = `q 0 0 ${n(w)} ${n(h)} re W n ${n(f.w)} 0 0 ${n(f.h)} ${n(f.x)} ${n(f.y)} cm /Im0 Do Q\n`;
  const resources = doc.addObject({ XObject: { Im0: ref } });
  return { contents, resources };
}

function addImagePage(M, doc, file, w, h) {
  const { contents, resources } = imagePage(M, doc, file, w, h);
  return doc.addPage([0, 0, w, h], 0, resources, contents);
}

/**
 * 読む用 PDF。入稿用の頁は仕上がりの枠で切り、前にカバー（表）＋表紙・後ろに裏表紙＋カバー（裏）を足す（readingFrame）。
 * しおり（目次）とリンクは入稿用のまま残る。
 */
export async function makeReadingPdf({ pdf, out, cover = null, board = null, boardBack = null, back = null }) {
  const M = await mupdf();
  const doc = new M.PDFDocument(fs.readFileSync(pdf));
  const count = doc.countPages();
  if (!count) throw new Error(`頁がありません: ${pdf}`);
  const first = trimOf(doc.findPage(0));
  const w = first[2] - first[0];
  const h = first[3] - first[1];
  for (let i = 0; i < count; i++) {
    const p = doc.findPage(i);
    const t = trimOf(p);
    const arr = doc.newArray();
    for (const v of t) arr.push(v);
    p.put('MediaBox', arr);
    for (const k of ['CropBox', 'BleedBox', 'TrimBox', 'ArtBox']) p.delete(k);
  }
  // 前：カバー（表）・表紙、後ろ：裏表紙・カバー（裏）。カバーがあって表紙・裏表紙が無い時は白頁で埋める
  // （既刊の読む用 PDF と同じ形で、見開きの左右の組み合わせが入稿用とずれない）
  const page = (file) => (file ? addImagePage(M, doc, file, w, h) : doc.addPage([0, 0, w, h], 0, doc.newDictionary(), ''));
  const { head, tail } = readingFrame({ cover, board, boardBack, back });
  for (const f of [...head].reverse()) doc.insertPage(0, page(f));
  for (const f of tail) doc.insertPage(-1, page(f));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, doc.saveToBuffer('garbage,compress').asUint8Array());
  return { out, pages: doc.countPages(), size: [w, h] };
}

/** 頁の内容を Form XObject にする（枠は仕上がり。塗り足しは切れる） */
function pageToForm(doc, pageObj) {
  const t = trimOf(pageObj);
  const res = pageObj.getInheritable('Resources');
  const c = pageObj.get('Contents');
  const dict = { Type: 'XObject', Subtype: 'Form', BBox: t };
  if (!res.isNull()) dict.Resources = res;
  const group = pageObj.get('Group');
  if (!group.isNull()) dict.Group = group;
  let form;
  if (c.isStream()) {
    // 一本の流れは、圧縮されたまま写す
    const filter = c.get('Filter');
    const parms = c.get('DecodeParms');
    if (!filter.isNull()) dict.Filter = filter;
    if (!parms.isNull()) dict.DecodeParms = parms;
    form = doc.addRawStream(c.readRawStream(), dict);
  } else {
    const parts = [];
    if (c.isArray()) for (let i = 0; i < c.length; i++) parts.push(c.get(i).readStream().asString());
    form = doc.addStream(parts.join('\n'), dict);
  }
  return { form, trim: t };
}

/**
 * コピー本用 PDF（中綴じ・右綴じ）。紙は頁の仕上がりの横を二倍にした大きさ。
 * covers が真で表紙・裏表紙の絵があれば外側に入れる（bookletSequence の決め）。
 * 両面・短辺とじで刷る前提で、裏の面は回さずに置く。
 */
export async function makeBookletPdf({ pdf, out, cover = null, back = null, covers = true, rtl = true }) {
  const M = await mupdf();
  const doc = new M.PDFDocument(fs.readFileSync(pdf));
  const count = doc.countPages();
  if (!count) throw new Error(`頁がありません: ${pdf}`);
  const first = trimOf(doc.findPage(0));
  const w = first[2] - first[0];
  const h = first[3] - first[1];
  const useCover = covers && !!cover;
  const useBack = covers && !!back;
  const seq = bookletSequence(count, { cover: useCover, back: useBack });

  // 一頁ずつの Form XObject（白頁は null）
  const forms = new Map();
  const formOf = (item) => {
    const key = item.kind === 'page' ? `p${item.n}` : item.kind;
    if (item.kind === 'blank') return null;
    if (forms.has(key)) return forms.get(key);
    let f;
    if (item.kind === 'page') f = pageToForm(doc, doc.findPage(item.n - 1));
    else {
      const { contents, resources } = imagePage(M, doc, item.kind === 'cover' ? cover : back, w, h);
      f = { form: doc.addStream(contents, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, h], Resources: resources }), trim: [0, 0, w, h] };
    }
    forms.set(key, f);
    return f;
  };

  const side = (pair) => {
    const xo = {};
    let s = '';
    pair.forEach((pageNo, slot) => {
      const f = formOf(seq[pageNo - 1]);
      if (!f) return;
      const name = `P${slot}`;
      xo[name] = f.form;
      // 仕上がりの枠の左下を、半分の枠の左下へ。大きさが一頁目と違う頁は縮めて収める
      const tw = f.trim[2] - f.trim[0];
      const th = f.trim[3] - f.trim[1];
      const sc = Math.min(w / tw, h / th);
      const ox = slot * w + (w - tw * sc) / 2;
      const oy = (h - th * sc) / 2;
      s += `q ${n(sc)} 0 0 ${n(sc)} ${n(ox - f.trim[0] * sc)} ${n(oy - f.trim[1] * sc)} cm /${name} Do Q\n`;
    });
    return doc.addPage([0, 0, 2 * w, h], 0, doc.addObject({ XObject: xo }), s);
  };

  const sheets = imposeSaddle(seq.length, { rtl });
  const made = [];
  for (const sh of sheets) made.push(side(sh.front), side(sh.back));
  for (const pg of made) doc.insertPage(-1, pg);
  // 元の頁を消し、元の頁を指していた物（しおり・論理構造・名前の付いた行き先）も外す
  for (let i = count - 1; i >= 0; i--) doc.deletePage(i);
  const root = doc.getTrailer().get('Root');
  for (const k of ['Outlines', 'StructTreeRoot', 'MarkInfo', 'Dests', 'Names', 'PageLabels', 'OpenAction']) root.delete(k);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, doc.saveToBuffer('garbage,compress').asUint8Array());
  return { out, sheets: sheets.length, pages: seq.length, blanks: seq.filter((x) => x.kind === 'blank').length, sequence: seq };
}

/** 入稿用 PDF の道筋から、読む用・コピー本用の道筋 */
export function outputNames(pdf) {
  const base = pdf.replace(/\.pdf$/i, '');
  return { read: `${base}.read.pdf`, booklet: `${base}.booklet.pdf` };
}
