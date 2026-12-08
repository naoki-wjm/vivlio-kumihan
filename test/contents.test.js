// 目録（contents.json）の直しを本に重ねる：部の名前を直した時の柱
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyContents } from '../src/contents.js';

function bookWith(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kh-contents-'));
  if (contents) fs.writeFileSync(path.join(dir, 'contents.json'), JSON.stringify(contents));
  const book = {
    configDir: dir,
    title: '本',
    parts: [
      { id: 'a', title: '一の章', running: '一の章' },
      { id: 'b', title: '二の章', running: '柱だけ別の字' },
      { id: 'c', title: '三の章' },
    ],
  };
  return { dir, book };
}

test('柱の名前が元の部の名前と同じ部は、名前を直すと柱も直る。違う字の柱と、柱を書いていない部はそのまま', () => {
  const { dir, book } = bookWith({ parts: { a: '新しい一の章', b: '新しい二の章', c: '新しい三の章' } });
  applyContents(book);
  assert.deepEqual(book.parts.map((p) => [p.title, p.running]), [
    ['新しい一の章', '新しい一の章'],
    ['新しい二の章', '柱だけ別の字'],
    ['新しい三の章', undefined],
  ]);
  // 直しを空にする（目録から消す）と、元の名前と柱へ戻る。何度重ねてもよい
  fs.writeFileSync(path.join(dir, 'contents.json'), '{}');
  applyContents(book);
  assert.deepEqual(book.parts.map((p) => [p.title, p.running]), [['一の章', '一の章'], ['二の章', '柱だけ別の字'], ['三の章', undefined]]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('目録が無ければ何も変えない', () => {
  const { dir, book } = bookWith(null);
  applyContents(book);
  assert.deepEqual(book.parts.map((p) => [p.title, p.running]), [['一の章', '一の章'], ['二の章', '柱だけ別の字'], ['三の章', undefined]]);
  fs.rmSync(dir, { recursive: true, force: true });
});
