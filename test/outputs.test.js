// 読む用 PDF とコピー本用 PDF（中綴じの面付け）の確かめ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as mupdf from 'mupdf';
import { imposeSaddle, bookletSequence, roundUp4, coverFit, imageFit, readingFrame, makeReadingPdf, makeBookletPdf, outputNames } from '../src/outputs.js';

test('右綴じの面付け：8 頁なら外側の一枚の表は [1, 8]（左半分に 1 頁）、真ん中の一枚の裏は [5, 4]', () => {
  assert.deepEqual(imposeSaddle(8), [
    { front: [1, 8], back: [7, 2] },
    { front: [3, 6], back: [5, 4] },
  ]);
});

test('左綴じは左右が逆', () => {
  assert.deepEqual(imposeSaddle(8, { rtl: false }), [
    { front: [8, 1], back: [2, 7] },
    { front: [6, 3], back: [4, 5] },
  ]);
});

test('面付けはどの頁も一度ずつ、表の二つと裏の二つは紙の同じ半分の表裏', () => {
  for (const total of [4, 8, 12, 116]) {
    const sheets = imposeSaddle(total);
    const all = sheets.flatMap((s) => [...s.front, ...s.back]).sort((a, b) => a - b);
    assert.deepEqual(all, Array.from({ length: total }, (_, i) => i + 1));
    for (const s of sheets) {
      // 短辺とじで左右に裏返すと、表の左の裏は裏の右。奇数頁の裏はその次の頁
      for (const [f, b] of [[s.front[0], s.back[1]], [s.front[1], s.back[0]]]) {
        assert.equal(Math.min(f, b) % 2, 1);
        assert.equal(Math.abs(f - b), 1);
      }
    }
  }
  assert.throws(() => imposeSaddle(6));
});

test('並び：表紙の裏は白、足りない白頁は本文の後ろ（裏表紙の前）', () => {
  const kinds = (seq) => seq.map((x) => (x.kind === 'page' ? x.n : x.kind));
  assert.deepEqual(kinds(bookletSequence(5, { cover: true, back: true })), ['cover', 'blank', 1, 2, 3, 4, 5, 'back']);
  assert.deepEqual(kinds(bookletSequence(6, { cover: true, back: true })), ['cover', 'blank', 1, 2, 3, 4, 5, 6, 'blank', 'blank', 'blank', 'back']);
  assert.deepEqual(kinds(bookletSequence(6)), [1, 2, 3, 4, 5, 6, 'blank', 'blank']);
  assert.deepEqual(kinds(bookletSequence(3, { back: true })), [1, 2, 3, 'back']);
  assert.equal(roundUp4(9), 12);
});

test('絵は縦横比を保って枠いっぱい（はみ出す分は切る）', () => {
  const f = coverFit(200, 100, 100, 100); // 横長の絵を正方形の枠へ
  assert.deepEqual(f, { x: -50, y: 0, w: 200, h: 100 });
});

// 小さな PDF を作る：塗り足し 5pt の 100×150 の頁を n 枚。内容の流れに「% page N」の印
function samplePdf(dir, count) {
  const doc = new mupdf.PDFDocument();
  for (let i = 1; i <= count; i++) {
    const pg = doc.addPage([0, 0, 110, 160], 0, {}, `% page ${i}\n0 0 0 rg 10 10 20 20 re f\n`);
    pg.put('TrimBox', [5, 5, 105, 155]);
    doc.insertPage(-1, pg);
  }
  const file = path.join(dir, 'sample.pdf');
  fs.writeFileSync(file, doc.saveToBuffer('').asUint8Array());
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 40, 20], false);
  pix.clear(200);
  const img = path.join(dir, 'cover.png');
  fs.writeFileSync(img, pix.asPNG());
  return { file, img };
}

const markOf = (doc, xobj) => {
  const s = xobj.readStream().asString();
  const m = s.match(/% page (\d+)/);
  if (m) return Number(m[1]);
  return /\/Im0 Do/.test(s) ? 'image' : '?';
};

test('読む用 PDF の前後：カバー（表）・表紙／裏表紙・カバー（裏）。カバーだけなら表紙の場所は白頁', () => {
  assert.deepEqual(readingFrame({ cover: 'C', board: 'B', boardBack: 'b', back: 'c' }), { head: ['C', 'B'], tail: ['b', 'c'] });
  assert.deepEqual(readingFrame({ cover: 'C', back: 'c' }), { head: ['C', null], tail: [null, 'c'] });
  assert.deepEqual(readingFrame({ board: 'B', boardBack: 'b' }), { head: ['B'], tail: ['b'] });
  assert.deepEqual(readingFrame({}), { head: [], tail: [] });
});

test('絵の置き方：縦横比がほぼ同じなら敷く、違えば白地の真ん中に収める', () => {
  assert.deepEqual(imageFit(1000, 1500, 100, 150), { x: 0, y: 0, w: 100, h: 150 });
  const f = imageFit(200, 100, 100, 150); // 横長の挿し絵
  assert.deepEqual([f.w, f.h, f.x, f.y], [100, 50, 0, 50]);
});

test('読む用 PDF：表紙・見返し・本文・見返し・裏表紙。どの頁も仕上がりの大きさ', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kh-out-'));
  const { file, img } = samplePdf(dir, 6);
  const names = outputNames(file);
  const r = await makeReadingPdf({ pdf: file, out: names.read, cover: img, back: img });
  assert.equal(r.pages, 10);
  const doc = new mupdf.PDFDocument(fs.readFileSync(names.read));
  assert.equal(doc.countPages(), 10);
  for (let i = 0; i < 10; i++) {
    const b = doc.loadPage(i).getBounds();
    assert.deepEqual([b[2] - b[0], b[3] - b[1]], [100, 150]);
  }
  // 見返しの白頁は中身の流れを持たないことがある
  const text = (i) => { const c = doc.findPage(i).get('Contents'); return c.isStream() ? c.readStream().asString() : ''; };
  assert.match(text(0), /\/Im0 Do/);
  assert.equal(text(1).trim(), '');
  assert.match(text(2), /% page 1/);
  assert.equal(text(8).trim(), '');
  assert.match(text(9), /\/Im0 Do/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('コピー本用 PDF：紙は横が二倍、右綴じで外側の表の左が表紙・右が裏表紙', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kh-out-'));
  const { file, img } = samplePdf(dir, 6);
  const out = outputNames(file).booklet;
  const r = await makeBookletPdf({ pdf: file, out, cover: img, back: img });
  // 表紙・白・本文 6・白 3・裏表紙 ＝ 12 頁 ＝ 紙 3 枚
  assert.equal(r.pages, 12);
  assert.equal(r.sheets, 3);
  const doc = new mupdf.PDFDocument(fs.readFileSync(out));
  assert.equal(doc.countPages(), 6);
  const b = doc.loadPage(0).getBounds();
  assert.deepEqual([b[2] - b[0], b[3] - b[1]], [200, 150]);
  const sideOf = (i) => {
    const xo = doc.findPage(i).get('Resources').get('XObject');
    const left = xo.get('P0');
    const right = xo.get('P1');
    return [left.isNull() ? 'blank' : markOf(doc, left), right.isNull() ? 'blank' : markOf(doc, right)];
  };
  assert.deepEqual(sideOf(0), ['image', 'image']); // 外側の表：[1＝表紙, 12＝裏表紙]
  assert.deepEqual(sideOf(1), ['blank', 'blank']); // 外側の裏：[11＝白, 2＝表紙の裏の白]
  assert.deepEqual(sideOf(2), [1, 'blank']); // 二枚目の表：[3＝本文1, 10＝白]
  assert.deepEqual(sideOf(5), [5, 4]); // 真ん中の裏：[7＝本文5, 6＝本文4]（見開きの右に若い頁）
  fs.rmSync(dir, { recursive: true, force: true });
});

test('コピー本用 PDF：表紙を入れない形は本文だけを面付け', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kh-out-'));
  const { file, img } = samplePdf(dir, 8);
  const out = outputNames(file).booklet;
  const r = await makeBookletPdf({ pdf: file, out, cover: img, back: img, covers: false });
  assert.equal(r.pages, 8);
  const doc = new mupdf.PDFDocument(fs.readFileSync(out));
  const xo = (i) => doc.findPage(i).get('Resources').get('XObject');
  assert.deepEqual([markOf(doc, xo(0).get('P0')), markOf(doc, xo(0).get('P1'))], [1, 8]);
  assert.deepEqual([markOf(doc, xo(3).get('P0')), markOf(doc, xo(3).get('P1'))], [5, 4]);
  fs.rmSync(dir, { recursive: true, force: true });
});
