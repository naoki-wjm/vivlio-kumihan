// 章扉を出さない本（本の設定 showPartCovers: false）：決まりと、紙面の HTML の印・目次の指す先
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { partCoversShown, partCoverShown, partStartOf, markColophon, hrefFor } from '../src/build.js';
import { partHeadingShown } from '../src/fixed.js';
import { partBodyHtml, tocHtml } from '../src/render.js';

describe('章扉を出すか（showPartCovers）', () => {
  test('書かなければ出す。false の時だけ出さない', () => {
    assert.equal(partCoversShown({}), true);
    assert.equal(partCoversShown({ showPartCovers: true }), true);
    assert.equal(partCoversShown({ showPartCovers: false }), false);
  });
  test('編の頭の印（kh-part-start）は渡した時だけ', () => {
    const book = { language: 'ja', showEpisodeTitles: false };
    const part = { id: 'p1', title: '編' };
    assert.doesNotMatch(partBodyHtml(book, part, []), /kh-part-start/);
    assert.match(partBodyHtml(book, part, [], { extraClass: 'kh-part-start' }), /<div class="kh-body part-p1 break-page kh-part-start">/);
  });
  test('目次の部の名前は、章扉が無ければ本文の頭を指せる', () => {
    const parts = [{ id: 'p1', index: 1, title: '編', episodes: [{ id: '01-01', title: '話', partIndex: 1 }] }];
    const h = hrefFor(parts);
    assert.match(tocHtml({ language: 'ja' }, parts, h), /<a href="part-p1\.html">編<\/a>/);
    assert.match(tocHtml({ language: 'ja' }, parts, { ...h, part: h.fixed }), /<a href="part-p1-fixed\.html">編<\/a>/);
  });
});

describe('部ごとの章扉（partCoverPages）と始まり方（partStart）', () => {
  test('部ごとの指定が本の既定より強い', () => {
    const book = { showPartCovers: false, partCoverPages: { a: true } };
    assert.equal(partCoverShown(book, { id: 'a' }), true);
    assert.equal(partCoverShown(book, { id: 'b' }), false);
    assert.equal(partCoverShown({ partCoverPages: { 2: false } }, { id: 2 }), false);
    assert.equal(partCoverShown({}, { id: 'x' }), true);
  });
  test('始まり方は verso が既定で、知らない値も verso', () => {
    assert.equal(partStartOf({}, { id: 'a' }), 'verso');
    assert.equal(partStartOf({ partStart: { a: 'page' } }, { id: 'a' }), 'page');
    assert.equal(partStartOf({ partStart: { a: 'recto' } }, { id: 'a' }), 'recto');
    assert.equal(partStartOf({ partStart: { a: 'odd' } }, { id: 'a' }), 'verso');
  });
});

describe('編の名前の行と、本文の頭の見出しの注記', () => {
  test('同じ字なら編の名前の行を置かない（全角の空白は見ない）', () => {
    const body = '　　　後書［＃「後書」は中見出し］\n本文';
    assert.equal(partHeadingShown({ title: '後書' }, { body }), false);
    assert.equal(partHeadingShown({ title: '第一部' }, { body }), true);
    assert.equal(partHeadingShown({ title: '後書' }, { body: '本文だけ' }), true);
  });
});

describe('奥付の部（markColophon）', () => {
  const P = (title, eps, id = title) => ({ id, title, episodes: eps.map((t) => ({ title: t })) });
  test('最後の部で、部も話も「奥付」の時だけ', () => {
    const ps = markColophon([P('本編', ['一']), P('奥　付', ['奥付', ' 奥付 '])]);
    assert.equal(ps[1].colophon, true);
    assert.equal(ps[1].episodes[1].colophon, true);
    assert.equal(ps[0].colophon, false);
    assert.equal(markColophon([P('奥付', ['奥付']), P('本編', ['一'])])[0].colophon, false);
    assert.equal(markColophon([P('本編', ['一']), P('奥付', ['奥付', 'あとがき'])])[1].colophon, false);
  });
  test('奥付の部は章扉なし・次の頁から・題も編の名前の行も出さず、目次に載らない', () => {
    const [, c] = markColophon([P('本編', ['一'], 'a'), P('奥付', ['奥付'], 'z')]);
    assert.equal(partCoverShown({ partCoverPages: { z: true } }, c), false);
    assert.equal(partStartOf({}, c), 'page');
    assert.equal(partHeadingShown(c, c.episodes[0]), false);
    const parts = [P('本編', [], 'a'), c];
    assert.doesNotMatch(tocHtml({ language: 'ja' }, parts, hrefFor(parts)), /奥付/);
  });
});
