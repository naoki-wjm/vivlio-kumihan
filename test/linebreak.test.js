// 自前の折り返し（src/linebreak.js）の決まりを、短い自作の文で押さえる。
// 行は「紙面に出る字」で比べる。[H] は行末の一字がぶら下がっている行、[改] はその行の後ろで改ページ
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { breakParagraph, tokenize, charWidth, HANG } from '../src/linebreak.js';

const lines = (s, n, opts) => breakParagraph(s, n, opts).map((l) => l.text + (l.hang ? '[H]' : '') + (l.pageBreakAfter ? '[改]' : ''));
// トークンの字と印だけ（幅は別に見る）
const toks = (s, opts) => tokenize(s, opts).map(({ width, ...rest }) => rest);

describe('升目きっちり', () => {
  test('全角の字は一升。一行の字数ちょうどで折る', () => {
    assert.deepEqual(lines('あいうえおかきくけこさ', 5), ['あいうえお', 'かきくけこ', 'さ']);
  });
  test('ちょうど入りきる段落は一行', () => {
    assert.deepEqual(lines('あいうえお', 5), ['あいうえお']);
  });
  test('行頭の字下げ（全角空白）も一升に数える', () => {
    assert.deepEqual(lines('　あいうえおか', 5), ['　あいうえ', 'おか']);
  });
  test('字の形を選ぶ見えない字（異体字セレクタ）は升を取らず、前の字に付く', () => {
    const t = tokenize('葛︀飾');
    assert.equal(t.length, 2);
    assert.equal(t[0].text, '葛︀');
    assert.equal(t[0].width, 1);
    assert.deepEqual(lines('葛︀飾あいう', 4).map((l) => [...l.replace(/︀/g, '')].length), [4, 1]);
  });
});

describe('句読点と閉じ括弧の一字ぶら下げ', () => {
  for (const c of ['、', '。', '」', '』', '）']) {
    test(`「${c}」は入りきらない時、行末に一字だけぶら下げる`, () => {
      assert.deepEqual(lines(`あいうえお${c}かき`, 5), [`あいうえお${c}[H]`, 'かき']);
    });
  }
  test('入る時はぶら下げにしない', () => {
    assert.deepEqual(lines('あいうえ。かき', 5), ['あいうえ。', 'かき']);
  });
  test('二つ続き（。」）の二つ目は次の行の頭へ', () => {
    assert.deepEqual(lines('あいうえお。」かき', 5), ['あいうえお。[H]', '」かき']);
  });
  test('「？」「！」はぶら下げない（次の行の頭へ）', () => {
    assert.deepEqual(lines('あいうえお？かき', 5), ['あいうえお', '？かき']);
    assert.deepEqual(lines('あいうえお！かき', 5), ['あいうえお', '！かき']);
  });
  test('ぶら下げの決まりは HANG の字だけ（開き括弧は入らない）', () => {
    assert.ok(HANG.has('、') && HANG.has('」'));
    assert.ok(!HANG.has('「') && !HANG.has('？'));
  });
  test('ぶら下げた行の tokens の最後の字に hung の印', () => {
    const [first] = breakParagraph('あいうえお。か', 5);
    assert.equal(first.tokens.at(-1).hung, true);
    assert.equal(first.hang, true);
  });
});

describe('二つ続きの「！？」（縦中横）', () => {
  test('combineMarks の本は一升にまとめ、半角にする', () => {
    const t = tokenize('あ！？い', { combineMarks: true });
    assert.equal(t.length, 3);
    assert.deepEqual({ text: t[1].text, width: t[1].width, tcy: t[1].tcy }, { text: '!?', width: 1, tcy: true });
    assert.deepEqual(lines('あいうえ！？かき', 5, { combineMarks: true }), ['あいうえ!?', 'かき']);
  });
  test('縦中横の「！？」はぶら下げない', () => {
    assert.deepEqual(lines('あいうえお！？かき', 5, { combineMarks: true }), ['あいうえお', '!?かき']);
  });
  test('三つ続きはまとめない', () => {
    assert.ok(tokenize('あ！？！い', { combineMarks: true }).every((t) => !t.tcy));
  });
  test('combineMarks の無い本は一字ずつ', () => {
    assert.deepEqual(lines('あいうえ！？かき', 5), ['あいうえ！', '？かき']);
  });
});

describe('ルビの熟語は割らずに送る', () => {
  test('縦棒ありの熟語が入りきらなければ次の行へ。その行は短いまま', () => {
    assert.deepEqual(lines('あいう|漢字《かんじ》かき', 4), ['あいう', '漢字かき']);
  });
  test('全角の縦棒・縦棒なし（直前の漢字の連なり）も同じ', () => {
    assert.deepEqual(lines('あいう｜漢字《かんじ》かき', 4), ['あいう', '漢字かき']);
    assert.deepEqual(lines('あいう漢字《かんじ》かき', 4), ['あいう', '漢字かき']);
  });
  test('ルビは升を動かさない（親字の数だけ升を取る。読みが長くても）', () => {
    const [t] = tokenize('|字《ながいよみ》');
    assert.deepEqual(t.ruby, { base: '字', rt: 'ながいよみ' });
    assert.equal(t.width, 1);
    assert.deepEqual(lines('あいうえ|字《ながいよみ》か', 5), ['あいうえ字', 'か']);
  });
  test('縦棒なしのルビは直前の漢字の連なりだけに掛かる', () => {
    const t = tokenize('かな漢字《かんじ》');
    assert.deepEqual(t.map((x) => x.text), ['か', 'な', '漢字']);
    assert.equal(t[2].width, 2);
  });
  test('ルビの付いた熟語はぶら下げない（句読点でもルビなら送る）', () => {
    assert.deepEqual(lines('あいうえお|。《まる》', 5), ['あいうえお', '。']);
  });
  test('読みの無いルビは知らせて字のまま', () => {
    const warns = [];
    const t = tokenize('|漢字《》', { warn: (k) => warns.push(k) });
    assert.deepEqual(warns, ['empty-ruby']);
    assert.deepEqual(t.map((x) => x.text), ['漢', '字']);
  });
});

describe('半角は半升・半角の語は割らずに送る', () => {
  test('charWidth：半角は 0.5、全角は 1', () => {
    assert.equal(charWidth('a'), 0.5);
    assert.equal(charWidth(' '), 0.5);
    assert.equal(charWidth('ａ'), 1);
    assert.equal(charWidth('あ'), 1);
  });
  test('半角の字は二つで一升', () => {
    assert.deepEqual(lines('abcdefghij', 3), ['abcdef', 'ghij']);
  });
  test('半角の語は途中で割らず、語ごと次の行へ', () => {
    assert.deepEqual(lines('あいうえ abc def', 5), ['あいうえ ', 'abc def']);
  });
  test('行まるごとが一語なら、入る所で割る（URL など）', () => {
    assert.deepEqual(lines('あいhttps://ex', 4), ['あい', 'https://', 'ex']);
  });
  test('行末の半角の空白は行に残す（次の行の頭に回さない）', () => {
    const out = lines('あいうえお x', 5);
    assert.equal(out[0], 'あいうえお ');
    assert.equal(out[1], 'x');
  });
  test('半角で升が半端な時、全角一字ぶんの空きが無ければ句読点はぶら下げる', () => {
    // 4.5 升使った行に「。」：一升は入らないので、ぶら下げ
    assert.deepEqual(lines('あいうえa。か', 5), ['あいうえa。[H]', 'か']);
  });
});

describe('Markdown の斜体・太字', () => {
  test('*斜体* **太字** ***両方***。記号は消える', () => {
    assert.deepEqual(toks('あ*い*う'), [{ text: 'あ' }, { text: 'い', italic: true }, { text: 'う' }]);
    assert.deepEqual(toks('あ**い**う'), [{ text: 'あ' }, { text: 'い', bold: true }, { text: 'う' }]);
    assert.deepEqual(toks('あ***い***う'), [{ text: 'あ' }, { text: 'い', bold: true, italic: true }, { text: 'う' }]);
  });
  test('記号は升を取らない', () => {
    assert.deepEqual(lines('あ*いう*えお', 5), ['あいうえお']);
  });
  test('太字の中の斜体（三の決まり）', () => {
    const t = toks('**太い*斜め*太い**');
    assert.ok(t.every((x) => x.bold));
    assert.deepEqual(t.filter((x) => x.italic).map((x) => x.text).join(''), '斜め');
    assert.ok(!t.some((x) => x.text === '*'));
  });
  test('約物に挟まれても組む（*「台詞」*）', () => {
    const t = toks('*「あい」*');
    assert.equal(t.map((x) => x.text).join(''), '「あい」');
    assert.ok(t.every((x) => x.italic));
  });
  test('空白に向いた側の「*」は開け閉めしない（字のまま）', () => {
    assert.equal(toks('あ * い * う').map((x) => x.text).join(''), 'あ * い * う');
    assert.ok(!toks('あ * い * う').some((x) => x.italic));
  });
  test('全角の空白も空白とみなす', () => {
    // 「*い*」は外側が空白でも、内側（い）に向いた側で開け閉めできるので組む
    assert.deepEqual(toks('あ　*い*　う').filter((x) => x.italic).map((x) => x.text), ['い']);
    // 内側が全角の空白だと組まない
    assert.equal(toks('あ*　い　*う').map((x) => x.text).join(''), 'あ*　い　*う');
  });
  test('対にならない「*」は字のまま、升も取る', () => {
    assert.deepEqual(toks('あ*い'), [{ text: 'あ' }, { text: '*' }, { text: 'い' }]);
    assert.equal(tokenize('あ*い')[1].width, 0.5);
  });
  test('四つ以上の並び（区切りの線）は字のまま', () => {
    assert.equal(toks('****').map((x) => x.text).join(''), '****');
  });
  test('_斜体_ は拾わない', () => {
    assert.equal(toks('あ_い_う').map((x) => x.text).join(''), 'あ_い_う');
    assert.ok(!toks('あ_い_う').some((x) => x.italic));
  });
  test('改ページをまたいで組まない', () => {
    const t = tokenize('あ*い［＃改ページ］う*え');
    assert.ok(!t.some((x) => x.italic));
    assert.equal(t.filter((x) => x.text === '*').length, 2);
  });
});

describe('字に付ける注記（傍点・傍線・縦中横・太字・斜体）', () => {
  test('前の字を指す傍点。注記は消え、升を取らない', () => {
    assert.deepEqual(toks('あ猫［＃「猫」に傍点］'), [{ text: 'あ' }, { text: '猫', em: 'sesame' }]);
    assert.deepEqual(lines('あいうえ猫［＃「猫」に傍点］', 5), ['あいうえ猫']);
  });
  test('傍点の形の名前', () => {
    assert.equal(toks('猫［＃「猫」に白ゴマ傍点］')[0].em, 'open-sesame');
    assert.equal(toks('猫［＃「猫」に丸傍点］')[0].em, 'circle');
  });
  test('範囲の形の傍点・傍線', () => {
    assert.deepEqual(toks('［＃傍点］あい［＃傍点終わり］う'), [{ text: 'あ', em: 'sesame' }, { text: 'い', em: 'sesame' }, { text: 'う' }]);
    assert.deepEqual(toks('あ［＃波線］い［＃波線終わり］'), [{ text: 'あ' }, { text: 'い', line: 'wavy' }]);
  });
  test('縦中横の注記：指した字を一升にまとめ、全角の英数字は半角に', () => {
    const t = tokenize('Ｒ１８［＃「１８」は縦中横］');
    assert.equal(t.length, 2);
    assert.deepEqual({ text: t[1].text, width: t[1].width, tcy: t[1].tcy }, { text: '18', width: 1, tcy: true });
    assert.deepEqual(lines('あいうえ１８［＃「１８」は縦中横］か', 5), ['あいうえ18', 'か']);
  });
  test('ルビの付いた字は縦中横にしない（知らせて注記を字のまま）', () => {
    const warns = [];
    const t = tokenize('|十二《じゅうに》［＃「十二」は縦中横］', { warn: (k) => warns.push(k) });
    assert.deepEqual(warns, ['note-target-missing']);
    assert.ok(t[0].ruby);
  });
  test('注記の太字・斜体', () => {
    assert.deepEqual(toks('猫［＃「猫」は太字］'), [{ text: '猫', bold: true }]);
    assert.deepEqual(toks('［＃斜体］猫［＃斜体終わり］'), [{ text: '猫', italic: true }]);
  });
  test('ルビの付いた字にも傍点を付けられる（ルビの親字で照らす）', () => {
    const t = toks('|漢字《かんじ》［＃「漢字」に傍点］');
    assert.equal(t.length, 1);
    assert.equal(t[0].em, 'sesame');
    assert.deepEqual(t[0].ruby, { base: '漢字', rt: 'かんじ' });
  });
  test('指す字が直前に無い注記は、知らせて字のまま組む', () => {
    const warns = [];
    const t = tokenize('あい［＃「うえ」に傍点］', { warn: (k) => warns.push(k) });
    assert.deepEqual(warns, ['note-target-missing']);
    assert.equal(t.map((x) => x.text).join(''), 'あい［＃「うえ」に傍点］');
  });
  test('閉じない範囲・開かない終わりは知らせる', () => {
    const w1 = [];
    tokenize('［＃傍点］あい', { warn: (k) => w1.push(k) });
    assert.deepEqual(w1, ['note-unclosed']);
    const w2 = [];
    tokenize('あい［＃傍点終わり］', { warn: (k) => w2.push(k) });
    assert.deepEqual(w2, ['note-unclosed']);
  });
  test('知らない注記は字として組む（升も取る）', () => {
    assert.equal(lines('あ［＃謎］', 10)[0], 'あ［＃謎］');
  });
  test('keepNotes：印にならない注記は一つのトークンで返す', () => {
    const t = tokenize('あ［＃改ページ］い［＃謎］', { keepNotes: true });
    assert.deepEqual(t.filter((x) => x.note !== undefined).map((x) => x.note), ['改ページ', '謎']);
  });
});

describe('改ページ', () => {
  test('［＃改ページ］でその行を閉じ、後ろで改ページの印', () => {
    assert.deepEqual(lines('あい［＃改ページ］うえ', 5), ['あい[改]', 'うえ']);
  });
  test('［＃改頁］も同じ', () => {
    assert.deepEqual(lines('あい［＃改頁］うえ', 5), ['あい[改]', 'うえ']);
  });
  test('行の終わりちょうどの改ページは、その行に印', () => {
    assert.deepEqual(lines('あいうえお［＃改ページ］か', 5), ['あいうえお[改]', 'か']);
  });
});

describe('続いたダッシュ（決まり 5）', () => {
  const lines = (s, n) => breakParagraph(s, n).map((l) => l.text);
  test('行の境で割らず、一続きで次の行へ送る（その行は短いまま）', () => {
    assert.deepEqual(lines('あいうえおかきく——けこ', 9), ['あいうえおかきく', '——けこ']);
    assert.deepEqual(lines('あいう——えお', 5), ['あいう——', 'えお']);
  });
  test('行まるごとがダッシュなら、入る所で割る', () => {
    assert.deepEqual(lines('——————————', 4), ['————', '————', '——']);
  });
});

describe('字数（縦式の総文字数に揃える）', () => {
  test('空白・改行・注記・ルビの読みと記号・斜体の記号は数えない', async () => {
    const { countChars } = await import('../src/linebreak.js');
    assert.equal(countChars('　あい\nう'), 3);
    assert.equal(countChars('｜漢字《かんじ》と|字《じ》と勿論《もちろん》'), 7);
    assert.equal(countChars('18［＃「18」は縦中横］年［＃改ページ］'), 3);
    assert.equal(countChars('*あい*と**う**'), 4);
    assert.equal(countChars(''), 0);
  });
});
