// 自前の折り返しの頁割り（src/fixed.js）の決まりを、小さな版面（一行 5 字）と自作の短い文で押さえる。
// 頁は「行の並び」の文字列で比べる：
//   本文の行は字（話の一行目には ^）、_ は空き行、S は話の間の区切り記号、
//   H大:/H中:/H小: は見出しの行、[白] は道具が入れた白頁、[手白] は手で入れた白頁、[絵 名前] は絵の頁、[中] は左右中央の頁
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  planPart, fitProblems, episodeTitleShown, episodeBreakOf, headingSpecs, headingScale,
  fixedPartBodyHtml, planSummary, breakClass,
} from '../src/fixed.js';
import { computeLayout } from '../src/layout.js';

const LV = { large: '大', medium: '中', small: '小' };
const text = (it) => it.tokens.map((t) => t.text).join('');
const dump = (plan) => plan.pages.map((pg) => {
  let head = '';
  if (pg.blank) head = pg.hand ? '[手白]' : '[白]';
  else if (pg.figure) head = `[絵 ${pg.figure.file}]`;
  if (pg.center) head += '[中]';
  return head + pg.map((it) => {
    if (it.kind === 'text') return text(it) + (it.epStart ? '^' : '');
    if (it.kind === 'heading') return `H${LV[it.level]}:${text(it)}`;
    if (it.kind === 'sep') return 'S';
    return '_';
  }).join('|');
});
const ep = (id, body, title = '題') => ({ id, title, body, bodyLine: 0 });
const lay = (linesPerPage = 4) => ({ charsPerLine: 5, linesPerPage, pitch: 6 });
const plan = (book, eps, { L = 4, ...opts } = {}) => planPart(book, lay(L), { id: 'p', title: '編名', episodes: eps }, opts);
const pages = (...a) => dump(plan(...a));
const noTitle = { showEpisodeTitles: false };

describe('一頁の行数で割る', () => {
  test('行が一頁の行数を超えたら次の頁', () => {
    assert.deepEqual(pages(noTitle, [ep('01-01', 'あいうえおかきくけこさしすせそたちつてとな')]), ['あいうえお^|かきくけこ|さしすせそ|たちつてと', 'な']);
  });
  test('段落は一行ずつ。原稿の空行は数えない（blankLines の既定）', () => {
    assert.deepEqual(pages(noTitle, [ep('01-01', '\nあ\n\nい\nう')]), ['あ^|い|う']);
  });
  test('blankLines: keep の本は本文と本文の間の空行を残す（話の頭の空行は数えない）', () => {
    assert.deepEqual(pages({ ...noTitle, blankLines: 'keep' }, [ep('01-01', '\nあ\n\nい')]), ['あ^|_|い']);
  });
  test('話の一行目（epStart）は話ごとに一つだけ', () => {
    const p = plan(noTitle, [ep('01-01', 'あいうえおか\nき')]);
    const starts = p.pages.flat().filter((it) => it.epStart);
    assert.equal(starts.length, 1);
    assert.equal(text(starts[0]), 'あいうえお');
  });
  test('行に原稿の「話id:行」が付く（フロントマターの行数を足す）', () => {
    const p = plan(noTitle, [{ id: '01-02', title: '', body: 'あ\n\nい', bodyLine: 3 }]);
    assert.deepEqual(p.pages.flat().map((it) => it.src), ['01-02:3', '01-02:5']);
  });
});

describe('話の間（episodeBreak）', () => {
  test('知らない値は page', () => {
    assert.equal(episodeBreakOf({}), 'page');
    assert.equal(episodeBreakOf({ episodeBreak: 'zzz' }), 'page');
    assert.equal(episodeBreakOf({ episodeBreak: 'run-in' }), 'run-in');
    assert.equal(breakClass({ episodeBreak: 'recto' }), 'break-recto');
  });
  test('追い込み：空き行・区切り記号・空き行を挟む', () => {
    assert.deepEqual(pages({ ...noTitle, episodeBreak: 'run-in', episodeSeparator: '＊' }, [ep('01-01', 'あいう\nかきく'), ep('01-02', 'さしす')]),
      ['あいう^|かきく|_|S', 'さしす^']);
  });
  test('追い込み：頁の頭に来た空き行は捨てる', () => {
    assert.deepEqual(pages({ ...noTitle, episodeBreak: 'run-in' }, [ep('01-01', 'あ\nい\nう\nえ'), ep('01-02', 'さ')]),
      ['あ^|い|う|え', 'S|_|さ^']);
  });
  test('改頁', () => {
    assert.deepEqual(pages({ ...noTitle, episodeBreak: 'page' }, [ep('01-01', 'あ'), ep('01-02', 'い')]), ['あ^', 'い^']);
  });
  test('改丁：次の奇数頁から（編の本文は偶数頁から始まる前提）', () => {
    // 0 頁目＝偶数、1 頁目＝奇数なので白頁は要らない
    assert.deepEqual(pages({ ...noTitle, episodeBreak: 'recto' }, [ep('01-01', 'あ'), ep('01-02', 'い')]), ['あ^', 'い^']);
    // 二頁目から始まる話は、間に白頁
    assert.deepEqual(pages({ ...noTitle, episodeBreak: 'recto' }, [ep('01-01', 'あ\nい\nう\nえ\nお'), ep('01-02', 'か')]),
      ['あ^|い|う|え', 'お', '[白]', 'か^']);
  });
  test('改丁：一話だけを組む時（firstPageOdd）は 0 頁目が奇数', () => {
    assert.deepEqual(pages({ ...noTitle, episodeBreak: 'recto' }, [ep('01-01', 'あ'), ep('01-02', 'い')], { firstPageOdd: true }), ['あ^', '[白]', 'い^']);
  });
  test('見開きの右から（verso）：次の偶数頁から', () => {
    assert.deepEqual(pages({ ...noTitle, episodeBreak: 'verso' }, [ep('01-01', 'あ'), ep('01-02', 'い')]), ['あ^', '[白]', 'い^']);
  });
});

describe('本文の中の注記', () => {
  test('改ページ・改丁・改見開き（行の途中でも、そこで頁を改める）', () => {
    assert.deepEqual(pages(noTitle, [ep('01-01', 'あい［＃改ページ］うえ\nお［＃改丁］か\nき［＃改見開き］く')]),
      ['あい^', 'うえ|お', '[白]', 'か|き', 'く']);
  });
  test('区切りの前の空行は空けない', () => {
    assert.deepEqual(pages({ ...noTitle, blankLines: 'keep' }, [ep('01-01', 'あ\n\n［＃改ページ］い')]), ['あ^', 'い']);
  });
  test('手で入れた白頁：区切りの直後にもう一つ改ページ', () => {
    assert.deepEqual(pages(noTitle, [ep('01-01', 'あ\n［＃改ページ］\n\n［＃改ページ］\nい')]), ['あ^', '[手白]', 'い']);
  });
  test('話の間の改頁の後ろに、原稿の頭の改ページが来た時も白頁', () => {
    assert.deepEqual(pages({ ...noTitle, episodeBreak: 'page' }, [ep('01-01', 'あ'), ep('01-02', '［＃改ページ］\nい')]), ['あ^', '[手白]', 'い^']);
  });
  test('ページの左右中央', () => {
    assert.deepEqual(pages(noTitle, [ep('01-01', 'あ\n［＃改ページ］［＃ページの左右中央］い\nう')]), ['あ^', '[中]い|う']);
  });
  test('見出しの注記：一行を見出しの行に。字下げは行頭の全角空白、前後の空きは原稿の空行のまま', () => {
    assert.deepEqual(pages(noTitle, [ep('01-01', 'あ\n\n　見出［＃「見出」は中見出し］\n\nい')], { L: 8 }),
      ['あ^|_|H中:　見出|_|い']);
  });
  test('見出しの三段', () => {
    for (const [name, level] of [['大', '大'], ['中', '中'], ['小', '小']]) {
      assert.deepEqual(pages(noTitle, [ep('01-01', `あ\n見出［＃「見出」は${name}見出し］`)]), [`あ^|H${level}:見出`]);
    }
  });
  test('見出しの字は倍率で大きいので、入る字数で折る（一行 5 字・中見出し 1.2 倍 → 4 字）', () => {
    assert.deepEqual(pages(noTitle, [ep('01-01', 'あ\nかきくけこ［＃「かきくけこ」は中見出し］')], { L: 8 }), ['あ^|H中:かきくけ|H中:こ']);
  });
  test('見出しと本文の一行目は同じ頁に置く（頁の終わりに見出しだけ残さない）', () => {
    // 送った見出しの前の空き（一行）は、前の頁の残り（二行）に入るので、新しい頁の頭には持ち込まない（縦式で組んだ既刊と同じ）
    assert.deepEqual(pages(noTitle, [ep('01-01', 'あ\nい\nう\nえ\n\n見出［＃「見出」は小見出し］\n\nお')], { L: 6 }),
      ['あ^|い|う|え', 'H小:見出|_|お']);
  });
  test('送った見出しの前の空きは、前の頁の残りに入らなかったぶんだけ新しい頁の頭に残す', () => {
    // 前の空き三行・前の頁の残り一行 → 新しい頁の頭に二行
    assert.deepEqual(pages(noTitle, [ep('01-01', 'あ\nい\nう\nえ\nか\n\n\n\n見出［＃「見出」は小見出し］\n\nお')], { L: 6 }),
      ['あ^|い|う|え|か', '_|_|H小:見出|_|お']);
  });
  test('改ページの直後の見出しの前の空きは、そのまま残す（送ったのではない）', () => {
    assert.deepEqual(pages({ ...noTitle, blankLines: 'keep' }, [ep('01-01', 'あ［＃改ページ］\n\n見出［＃「見出」は小見出し］\n\nお')], { L: 6 }),
      ['あ^', '_|H小:見出|_|お']);
  });
  test('絵の注記：そこで頁を改め、絵を一頁に。直後の空行は空けない', () => {
    const p = plan({ ...noTitle, blankLines: 'keep' }, [ep('01-01', 'あ\n絵［＃挿絵（fig1.png、横10×縦20）入る］\n\nい')]);
    assert.deepEqual(dump(p), ['あ^|絵', '[絵 fig1.png]', 'い']);
    assert.deepEqual(p.pages[1].figure, { caption: '挿絵', file: 'fig1.png', width: 10, height: 20, note: '［＃挿絵（fig1.png、横10×縦20）入る］' });
    assert.equal(p.pages[1].src, '01-01:1');
  });
  test('blankAfterFigure: keep の本は、絵の直後の空行を次の頁の頭に残す', () => {
    const p = plan({ ...noTitle, blankLines: 'keep', blankAfterFigure: 'keep' }, [ep('01-01', 'あ\n絵［＃挿絵（fig1.png、横10×縦20）入る］\n\n\nい')]);
    assert.deepEqual(dump(p), ['あ^|絵', '[絵 fig1.png]', '_|_|い']);
  });

  test('話の頭の絵の注記は、題の行より前', () => {
    assert.deepEqual(pages({}, [ep('01-01', '［＃扉絵（a.jpg）入る］\nあ', '題')]), ['[絵 a.jpg]', 'H小:題|_|あ^']);
  });
});

describe('話の題・編の名前の行', () => {
  test('話の題の既定：小見出し・字下げなし・後ろに一行', () => {
    assert.deepEqual(headingSpecs({}).episode, { level: 'small', indent: 0, before: 0, after: 1 });
    assert.equal(headingSpecs({}).part, null);
    assert.equal(headingSpecs({ showEpisodeTitles: false }).episode, null);
  });
  test('字の倍率の既定は 1.5／1.2／1.0。本の設定 headings で変える', () => {
    assert.deepEqual(['large', 'medium', 'small'].map((l) => headingScale({}, l)), [1.5, 1.2, 1]);
    assert.equal(headingScale({ headings: { small: 1.3 } }, 'small'), 1.3);
    assert.equal(headingScale({ headings: { small: 0 } }, 'small'), 1);
  });
  test('編の名前の行は編の最初の話の前だけ', () => {
    assert.deepEqual(pages({ partHeading: { level: 'medium', indent: 1 }, episodeBreak: 'page' }, [ep('01-01', 'あ', '一'), ep('01-02', 'か', '二')]),
      ['H中:　編名|H小:一|_|あ^', 'H小:二|_|か^']);
  });
  test('一話だけを組む時（partHeading: false）は編の名前の行を置かない', () => {
    assert.deepEqual(pages({ partHeading: {} }, [ep('01-01', 'あ', '一')], { partHeading: false }), ['H小:一|_|あ^']);
  });
  test('編の名前の行は、題の行を出す最初の話の前（題の無い前付けの話の後ろ）', () => {
    assert.deepEqual(pages({ partHeading: {}, episodeBreak: 'page' }, [ep('01-01', 'あ', ''), ep('01-02', 'か', '二')]),
      ['あ^', 'H中:編名|H小:二|_|か^']);
  });
  test('題の見出しと本文の一行目は同じ頁に（追い込みの本で頁の終わりに来た時）', () => {
    assert.deepEqual(pages({ episodeBreak: 'run-in' }, [ep('01-01', 'あ\nい', '一'), ep('01-02', 'か', '二')]),
      ['H小:一|_|あ^|い', 'S|_', 'H小:二|_|か^']);
  });
  test('episodeTitleShown：題が空・題を出さない本・本文の頭が見出しの注記なら出さない', () => {
    assert.equal(episodeTitleShown({}, ep('x', 'あ', '一')), true);
    assert.equal(episodeTitleShown({}, ep('x', 'あ', '')), false);
    assert.equal(episodeTitleShown({ showEpisodeTitles: false }, ep('x', 'あ', '一')), false);
    assert.equal(episodeTitleShown({}, ep('x', '\n［＃改ページ］\n見出［＃「見出」は中見出し］\nあ', '一')), false);
    assert.equal(episodeTitleShown({}, ep('x', 'あ\n見出［＃「見出」は中見出し］', '一')), true);
  });
  test('本文の頭が見出しの注記の話は、題を出さずに原稿の見出しを組む', () => {
    assert.deepEqual(pages({}, [ep('01-01', '見出［＃「見出」は中見出し］\nあ', '一')]), ['H中:見出|あ^']);
  });
  // episodeTitleShown と planPart は、見出しの注記の字をどちらもルビを外して比べる（「題も見出しも出ない」にならない）
  test('ルビの付いた見出しの注記も見出しの行になる（見出しの字にルビは残す）', () => {
    assert.deepEqual(pages({}, [ep('01-01', '|見出《みだし》［＃「見出」は中見出し］\nあ', '一')]), ['H中:見出|あ^']);
    const hd = plan({}, [ep('01-01', '｜見出《みだし》［＃「見出」は中見出し］\nあ', '一')]).pages[0][0];
    assert.equal(hd.kind, 'heading');
    assert.deepEqual(hd.tokens.filter((t) => t.ruby).map((t) => t.ruby), [{ base: '見出', rt: 'みだし' }]);
  });
  test('縦棒なしのルビの見出しの注記も見出しの行になる', () => {
    assert.deepEqual(pages({}, [ep('01-01', '漢字《かんじ》［＃「漢字」は小見出し］\nあ', '一')]), ['H小:漢字|あ^']);
  });
});

describe('判型に入らない数字を止める（fitProblems）', () => {
  const base = { trim: [105, 148], fontSize: '9pt', lineHeight: '18pt', charsPerLine: 37, linesPerPage: 11, marginTop: 12, marginBottom: 18, marginInner: 23 };
  test('入る数字なら知らせは無い', () => {
    assert.deepEqual(fitProblems(computeLayout(base)), []);
  });
  test('一行の字数が行の長さに入らない', () => {
    const p = fitProblems(computeLayout({ ...base, charsPerLine: 45 }));
    assert.equal(p.length, 1);
    assert.match(p[0], /^一行 45 字/);
    assert.match(p[0], /要ります$/);
  });
  test('一頁の行数が版面の幅に入らない', () => {
    const p = fitProblems(computeLayout({ ...base, linesPerPage: 20 }));
    assert.ok(p.some((s) => s.startsWith('版面の幅に 20 行が入りません')));
  });
  test('地がはみ出す', () => {
    const { marginBottom, ...noBottom } = base;
    const p = fitProblems(computeLayout({ ...noBottom, marginTop: 40 }));
    assert.ok(p.some((s) => s.startsWith('版面が判型の下からはみ出します')));
  });
  test('ノドの余白が行間の半分より狭い', () => {
    const p = fitProblems(computeLayout({ ...base, marginInner: 1 }));
    assert.ok(p.some((s) => s.startsWith('ノドの余白が行間の半分')));
  });
});

describe('紙面の HTML と控え', () => {
  const book = { ...noTitle, language: 'ja', title: '書' };
  const html = (body, L = 4) => fixedPartBodyHtml(book, { id: 'p', title: '編名' }, plan(book, [ep('01-01', body)], { L }));
  test('一頁が一つの kh-pg、一行が一つの kh-ln。話の一行目に id と印', () => {
    const h = html('あいうえおか');
    assert.equal(h.match(/<div class="kh-pg"/g).length, 1);
    assert.match(h, /<p class="kh-ln" id="ep-01-01" data-kh-ep-start="01-01" data-kh-src="01-01:0">あいうえお<\/p>/);
  });
  test('ぶら下げた行に kh-hang', () => {
    assert.match(html('あいうえお。か'), /<p class="kh-ln kh-hang" id="ep-01-01"[^>]*>あいうえお。<\/p>/);
  });
  test('ルビの読みは行の後ろにまとめ、升から位置を出す（親字より短い読みは親字いっぱいに配る）', () => {
    const h = html('か|漢字《かんじ》');
    // 親字 2・読み 3：g = (2 − 1.5) / 3。1 升目から始まるので 2 × (1 + g/2 + k × (0.5 + g))
    assert.match(h, />か<span class="kh-rb">漢字<\/span><span class="kh-rt" style="top: 2.1667em">か<\/span><span class="kh-rt" style="top: 3.5em">ん<\/span><span class="kh-rt" style="top: 4.8333em">じ<\/span><\/p>/);
  });
  test('親字より長い読みは真ん中を合わせて前後へはみ出す', () => {
    // 親字 1・読み 3：top = 2 × 0 + 1 − 1.5
    assert.match(html('|字《ながい》'), /<span class="kh-rt" style="top: -0.5em">ながい<\/span>/);
  });
  test('白頁と左右中央', () => {
    const h = html('あ［＃改見開き］［＃ページの左右中央］い');
    assert.match(h, /<div class="kh-pg kh-pg-blank">/);
    // 一頁 4 行のうち 1 行：残り 3 行の半分 × 行送り 6mm
    assert.match(h, /<div class="kh-pg kh-center" style="padding-block-start: 9mm">/);
  });
  test('planSummary：頁と行の控え', () => {
    const s = planSummary(plan(noTitle, [ep('01-01', 'あいうえお。か\n［＃改見開き］い')]));
    assert.equal(s.pageCount, 3);
    assert.deepEqual(s.blankPages, [1]);
    assert.deepEqual(s.lines.map((l) => [l.page, l.line, l.text, l.hang]), [[0, 1, 'あいうえお。', true], [0, 2, 'か', false], [2, 1, 'い', false]]);
  });
});
