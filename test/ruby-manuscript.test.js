// 電子とブラウザ任せの紙の HTML（src/ruby.js）と、原稿の読み取り（src/manuscript.js）。
// 字の読み取りは src/linebreak.js と同じなので、ここでは HTML の形と行の番号だけを押さえる
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { convertInline, parseFigureNote, escapeHtml, PAGE_BREAK } from '../src/ruby.js';
import { splitFrontmatter, bodyToHtml } from '../src/manuscript.js';

describe('convertInline', () => {
  test('ルビの三つの形（全角の縦棒・半角の縦棒・縦棒なし）', () => {
    assert.equal(convertInline('｜一《いち》と|二《に》と三《さん》'),
      '<ruby>一<rt>いち</rt></ruby>と<ruby>二<rt>に</rt></ruby>と<ruby>三<rt>さん</rt></ruby>');
  });
  test('二つ続きの「！？」は combineMarks の本だけ縦中横', () => {
    assert.equal(convertInline('あ！？い', undefined, { combineMarks: true }), 'あ<span class="tcy">!?</span>い');
    assert.equal(convertInline('あ！？い'), 'あ！？い');
  });
  test('太字・斜体・傍点の包み', () => {
    assert.equal(convertInline('あ**い**と*う*'), 'あ<strong>い</strong>と<em>う</em>');
    assert.equal(convertInline('猫［＃「猫」に傍点］'), '<span class="kh-bt kh-bt-sesame">猫</span>');
    assert.equal(convertInline('***あ***'), '<strong><em>あ</em></strong>');
  });
  test('改ページ類は切れ目の印、左右中央は外す', () => {
    for (const n of ['改ページ', '改頁', '改丁', '改見開き']) assert.equal(convertInline(`あ［＃${n}］い`), `あ${PAGE_BREAK}い`);
    assert.equal(convertInline('［＃ページの左右中央］あ'), 'あ');
  });
  test('書き損じの記号・知らない注記は知らせる', () => {
    const w = [];
    convertInline('あ《い》', (k) => w.push(k));
    convertInline('あ［＃謎］', (k) => w.push(k));
    assert.deepEqual(w, ['stray-ruby-bracket', 'unknown-note']);
  });
  test('ルビの付いた見出しの注記も見出しの大きさに（注記の「…」はルビを外した字で照らし、ルビは残す）', () => {
    assert.equal(convertInline('|見出《みだし》［＃「見出」は中見出し］'), '<span class="kh-note-hd kh-hd-medium"><ruby>見出<rt>みだし</rt></ruby></span>');
  });
  test('HTML の字は逃がす', () => {
    assert.equal(convertInline('<a>&"'), '&lt;a&gt;&amp;&quot;');
    assert.equal(escapeHtml('<"&>'), '&lt;&quot;&amp;&gt;');
  });
});

describe('絵の注記', () => {
  test('ファイル名と大きさ', () => {
    assert.deepEqual(parseFigureNote('［＃挿絵（a.png、横10×縦20）入る］'), { caption: '挿絵', file: 'a.png', width: 10, height: 20, note: '［＃挿絵（a.png、横10×縦20）入る］' });
    assert.deepEqual(parseFigureNote('［＃絵（b.JPG）入る］'), { caption: '絵', file: 'b.JPG', note: '［＃絵（b.JPG）入る］' });
  });
  test('絵の拡張子でなければ絵の注記ではない', () => {
    assert.equal(parseFigureNote('［＃絵（a.txt）入る］'), null);
  });
});

describe('原稿の読み取り', () => {
  test('フロントマターを外し、本文の 1 行目がファイルの何行目か（0 始まり）を返す。BOM と CRLF も外す', () => {
    const f = splitFrontmatter('﻿---\r\ntags:\r\n  - 本文\r\ntitle: "x"\r\n---\r\nあ\r\nい');
    assert.deepEqual(f, { meta: { tags: ['本文'], title: 'x' }, body: 'あ\nい', bodyLine: 5 });
  });
  test('フロントマターの無い原稿はそのまま', () => {
    assert.deepEqual(splitFrontmatter('あ\nい'), { meta: {}, body: 'あ\nい', bodyLine: 0 });
  });
  test('段落に「話id:行」の印。改ページで割った断片にも同じ印', () => {
    assert.deepEqual(bodyToHtml('\nあ\n\nい［＃改ページ］う', { srcId: 'e', lineOffset: 5, blankLines: 'keep' }), [
      '<p data-kh-src="e:6">あ</p>',
      '<p class="blank"></p>',
      '<p data-kh-src="e:8">い</p>',
      '<div class="page-break" data-kh-src="e:8"></div>',
      '<p data-kh-src="e:8">う</p>',
    ]);
  });
  test('空行は既定では空けない', () => {
    assert.deepEqual(bodyToHtml('あ\n\nい'), ['<p>あ</p>', '<p>い</p>']);
  });
});
