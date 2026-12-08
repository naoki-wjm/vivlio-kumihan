// 横書きの本（src/yoko/）：原稿の記法・対談の吹き出し・目次・版面・設定の画面の値・本の CSS
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { markdownToHtml, fillIndent } from '../src/yoko/markdown.js';
import { yokoTocHtml, yokoTitlePageHtml, yokoPartCoverHtml } from '../src/yoko/render.js';
import { computeYokoLayout, yokoEpubCss, yokoPrintCss } from '../src/yoko/layout.js';
import { yokoMerge, yokoValuesOf } from '../src/yoko/settings.js';
import { bookCssFiles, editableCssPath, writeBookCss, readBookCss } from '../src/yoko/bookcss.js';
import { imposeSaddle } from '../src/outputs.js';
import { coverFile } from '../src/build.js';

const SP = [
  { name: 'わたし', icon: 'images/me.png', side: 'right', faces: { 笑: 'images/me-smile.png' } },
  { name: 'あいて' },
  { name: 'ゲスト' },
];
const html = (md, opts = {}) => markdownToHtml(md, { speakers: SP, ...opts });
/** 吹き出しを数え、それぞれの中の字を返す */
const bubbles = (h) => [...h.matchAll(/<div class="kh-speaker[^"]*"[^>]*data-kh-speaker="([^"]+)"[^>]*>([\s\S]*?)<\/div><\/div>/g)].map((m) => ({ who: m[1], body: m[2].replace(/<[^>]+>/g, '') }));

describe('原稿の記法', () => {
  test('青空文庫式ルビ・改ページ・地付き', () => {
    const h = markdownToHtml('｜漢字《かんじ》と書く。\n\n［＃改ページ］\n\n［＃地付き］わたし');
    assert.match(h, /<ruby>漢字<rt>かんじ<\/rt><\/ruby>/);
    assert.match(h, /class="kh-page-break"/);
    assert.match(h, /class="kh-chitsuki">わたし/);
  });
  test('昔の手書きの型（callout・page-break）を道具の型に付け替える', () => {
    const h = markdownToHtml('<aside class="callout callout-note"><p>囲み</p></aside>\n\n<div class="page-break"></div>\n\n本文');
    assert.match(h, /class="callout callout-note kh-callout kh-callout-note"/);
    assert.match(h, /class="page-break kh-page-break"/);
  });
  test('行頭の全角空白の段落に印（道具が字下げを重ねない）', () => {
    const h = markdownToHtml('　字下げ済み\n\n字下げなし');
    assert.match(h, /<p class="kh-lead-sp"[^>]*><span class="kh-sp">　<\/span>字下げ済み/);
    assert.doesNotMatch(h, /kh-lead-sp[^>]*>字下げなし/);
  });
  test('字下げを足す形：字下げの無い地の文の行にだけ全角空白を足し、行の数は変えない', () => {
    const src = '地の文。\n「会話」\n　もう下がっている。\n\n# 見出し\nわたし「話者」';
    const out = fillIndent(src, [{ name: 'わたし' }]);
    assert.equal(out, '　地の文。\n「会話」\n　もう下がっている。\n\n# 見出し\nわたし「話者」');
    assert.equal(out.split('\n').length, src.split('\n').length);
  });
  test('15 行までのコードの塊だけ、頁で割らない印', () => {
    const short = markdownToHtml('```\na\nb\n```');
    const long = markdownToHtml('```\n' + Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n') + '\n```');
    assert.match(short, /kh-pre-short/);
    assert.doesNotMatch(long, /kh-pre-short/);
  });
  test('段落に原稿の行の印（0 始まり・頭書きの行を足す）', () => {
    const h = markdownToHtml('一行目\n\n三行目', { srcId: '01-02', lineOffset: 4 });
    assert.match(h, /data-kh-src="01-02:4"/);
    assert.match(h, /data-kh-src="01-02:6"/);
  });
});

describe('対談の吹き出し', () => {
  test('太字の名前・鍵括弧・心の声・こそこそ声', () => {
    const h = html('**わたし**　こんにちは。\n\nあいて「どうも」\n\nあいて（心の声）\n\nあいて「（小声）」');
    const b = bubbles(h);
    assert.deepEqual(b.map((x) => x.who), ['わたし', 'あいて', 'あいて', 'あいて']);
    assert.match(h, /kh-side-right/);
    assert.match(h, /kh-thought/);
    assert.match(h, /kh-whisper/);
  });
  test('名前だけの行の吹き出しは、--- をまたいで次の話者まで続く', () => {
    const h = html('**ゲスト**\n\n一つ目。\n\n---\n\n二つ目。\n\n**わたし**　次。');
    const b = bubbles(h);
    assert.equal(b[0].who, 'ゲスト');
    assert.match(b[0].body, /一つ目。[\s\S]*二つ目。/);
    assert.match(h, /<div class="kh-speech">[\s\S]*<hr>[\s\S]*二つ目/);
  });
  test('［＃話者ここまで］で名前だけの行の吹き出しを閉じる', () => {
    const h = html('**ゲスト**\n\n中。\n\n［＃話者ここまで］\n\n地の文。');
    assert.match(h, /<\/div><\/div>\n?<p[^>]*>地の文。/);
    assert.doesNotMatch(h, /kh-speaker-end/);
  });
  test('鍵括弧が閉じるまで、段落をまたいで同じ吹き出し', () => {
    const h = html('わたし「一段落目\n\n二段落目」\n\n地の文。');
    const b = bubbles(h);
    assert.equal(b.length, 1);
    assert.match(b[0].body, /一段落目[\s\S]*二段落目」/);
    assert.match(h, /<\/div><\/div>\n?<p[^>]*>地の文。/);
  });
  test('表情の札で絵を替え、札は紙に出さない。無い表情・表情を付けない本はふだんの絵', () => {
    assert.match(html('わたし［笑］「はい」'), /src="images\/me-smile.png"/);
    assert.doesNotMatch(html('わたし［笑］「はい」'), /［笑］/);
    assert.match(html('**わたし［笑］**　はい'), /src="images\/me-smile.png"/);
    assert.match(html('わたし［泣］「はい」'), /src="images\/me.png"/);
    assert.match(html('わたし［笑］「はい」', { speakerFaces: false }), /src="images\/me.png"/);
  });
  test('中身が三つまでの吹き出しにだけ kh-short', () => {
    assert.match(html('あいて「短い」'), /kh-short/);
    assert.doesNotMatch(html('**ゲスト**\n\n一\n\n二\n\n三\n\n四'), /kh-short/);
  });
});

describe('目次・扉', () => {
  const hrefOf = { chapter: (ep) => `ch-${ep.id}.html`, part: (p) => `part-${p.id}.html` };
  const ep = (id, title) => ({ id, title, titleHtml: title });
  test('名前の無い部は部の行を作らず、章だけ並べる（空の span を残さない）', () => {
    const parts = [
      { id: 'intro', title: '', episodes: [ep('00-01', 'プロローグ')] },
      { id: 'a', title: '第一部', hasCover: true, episodes: [ep('01-01', '一')] },
    ];
    const h = yokoTocHtml({ language: 'ja' }, parts, hrefOf);
    assert.doesNotMatch(h, /<span><\/span>/);
    assert.match(h, /プロローグ/);
    assert.match(h, /<li class="yk-toc-part"><a href="part-a.html">第一部<\/a>/);
  });
  test('書名・部の名前の改行は折れ目（<br>）、部の番号は扉に', () => {
    assert.match(yokoTitlePageHtml({ language: 'ja', title: '一行目\n二行目' }), /一行目<br>二行目/);
    assert.match(yokoPartCoverHtml({ language: 'ja' }, { id: 'a', title: '部', labelHtml: '<p class="yk-part-label">第1部</p>' }), /yk-part-label">第1部/);
  });
});

describe('版面', () => {
  test('既定は A5・10pt・行送り 1.7。行数・字数は目安だけ', () => {
    const L = computeYokoLayout({});
    assert.equal(L.W, 148);
    assert.ok(Math.abs(L.lineRatio - 1.7) < 1e-9);
    assert.equal(L.warnings.length, 0);
    assert.ok(L.charsPerLine > 20 && L.linesPerPage > 20);
  });
  test('版面が狭すぎる時は知らせる', () => {
    assert.ok(computeYokoLayout({ marginInner: 70, marginOuter: 70 }).warnings.length > 0);
  });
  test('電子だけの段落の形', () => {
    const L = computeYokoLayout({});
    assert.match(yokoEpubCss(L, { epubParagraph: 'spaced' }), /html body p \{ margin: 0\.6em 0; \}/);
    assert.doesNotMatch(yokoEpubCss(L, {}), /html body p/);
  });
  test('紙の CSS：左綴じの左右の余白と、柱・ノンブルの置き場所', () => {
    const css = yokoPrintCss(computeYokoLayout({}), [{ id: 'main', title: '本' }], { title: '本' });
    assert.match(css, /@page :right/);
    assert.match(css, /@page :left/);
  });
});

describe('設定の画面の値', () => {
  const raw = { writingMode: 'horizontal-tb', speakers: [{ name: 'わたし', icon: 'images/me.png', faces: { 笑: 'x.png' } }] };
  test('字の大きさ・余白を書き、話者の名前を変えても表情の絵は引き継ぐ', () => {
    const v = yokoValuesOf(raw);
    const next = yokoMerge(raw, { ...v, fontSize: 9.5, marginOuter: 14, speakers: [{ ...v.speakers[0], orig: 'わたし', name: 'ぼく', color: '#eeeeee' }] });
    assert.equal(next.layout.fontSize, '9.5pt');
    assert.equal(next.layout.marginOuter, 14);
    assert.deepEqual(next.speakers, [{ name: 'ぼく', icon: 'images/me.png', faces: { 笑: 'x.png' }, color: '#eeeeee' }]);
  });
  test('既定のままの値は書かない', () => {
    const next = yokoMerge(raw, yokoValuesOf(raw));
    assert.equal(next.folio, undefined);
    assert.equal(next.runningHead, undefined);
    assert.equal(next.textAlign, undefined);
  });
  test('断る値：色の番号でない差し色・{n} の無い章の番号・本の外の絵・重なる名前', () => {
    assert.throws(() => yokoMerge(raw, { accentColor: 'red;' }), /色の番号/);
    assert.throws(() => yokoMerge(raw, { chapterLabel: '第章' }), /\{n\}/);
    assert.throws(() => yokoMerge(raw, { speakers: [{ name: 'a', icon: '../x.png' }] }), /本のフォルダの中/);
    assert.throws(() => yokoMerge(raw, { speakers: [{ name: 'a' }, { name: 'a' }] }), /重なって/);
  });
});

describe('本の CSS', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kh-yoko-css-'));
  const book = { configDir: dir };
  test('無ければ空、書くと book.css を作り、二度目は .bak に控える', () => {
    assert.deepEqual(bookCssFiles(book), []);
    assert.equal(readBookCss(book).exists, false);
    assert.equal(writeBookCss(book, 'a{}').saved, true);
    assert.deepEqual(bookCssFiles(book), [path.join(dir, 'book.css')]);
    writeBookCss(book, 'b{}', 'a{}');
    assert.equal(fs.readFileSync(path.join(dir, 'book.css.bak'), 'utf8'), 'a{}');
  });
  test('他所で直されていたら断る・本のフォルダの外には書かない', () => {
    assert.throws(() => writeBookCss(book, 'c{}', 'x{}'), /他所で直されています/);
    assert.throws(() => editableCssPath({ configDir: dir, css: '../out.css' }), /本のフォルダの中/);
  });
});

test('コピー本の面付け：左綴じは外側の表の右が 1 頁目', () => {
  assert.deepEqual(imposeSaddle(8, { rtl: false })[0], { front: [8, 1], back: [2, 7] });
  assert.deepEqual(imposeSaddle(8, { rtl: true })[0], { front: [1, 8], back: [7, 2] });
});

describe('電子の表紙', () => {
  test('カバー（表）があればそれ、無ければ表紙、どちらも無ければ無し', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kh-cover-'));
    fs.mkdirSync(path.join(dir, 'images'));
    for (const n of ['c.png', 'b.png']) fs.writeFileSync(path.join(dir, 'images', n), 'x');
    const book = (o) => ({ configDir: dir, ...o });
    assert.equal(path.basename(coverFile(book({ coverImage: 'images/c.png', boardImage: 'images/b.png' }))), 'c.png');
    assert.equal(path.basename(coverFile(book({ boardImage: 'images/b.png' }))), 'b.png');
    assert.equal(path.basename(coverFile(book({ coverImage: 'images/none.png', boardImage: 'images/b.png' }))), 'b.png');
    assert.equal(coverFile(book({})), null);
  });
});
