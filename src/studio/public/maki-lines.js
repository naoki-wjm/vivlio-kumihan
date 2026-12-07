// 巻物の折り返し：ブラウザに任せず、見開き・紙と同じ src/linebreak.js で決める。
//   - 段落はブラウザに折らせず（nowrap）、道具が決めた折れ目に「折れ目の印」（中身の無い要素。保存の時は何も書かない）を挟む
//   - 折り直すのは、手を止めた時（既定 600 ミリ秒）だけ。日本語の変換中は折り直さない。打っている間は、その行が下へ伸びるだけ
//   - カーソルは「段落の頭から何字目か」で覚え、折り直した後に同じ所へ戻す
// 本が自前の折り返しで組む時（縦書きで、話の題を出さない本。/api/book の lines が 'own'）だけ働く。
// 住所に ?lines=browser を付けると読まれず、今まで通りブラウザが折る（昔の ?lines=tool は、付けていないのと同じ）。
import { breakTokens, charWidth } from '/lib/linebreak.js';

const IDLE = 600;
const state = window.__maki;
const paper = document.getElementById('paper');

// 本の設定が届くのを待ってから決める（今の工房より前のサーバーは lines を返さないので、その時は昔の ?lines=tool の時だけ）
while (!state.book) await new Promise((r) => setTimeout(r, 30));
const asked = new URLSearchParams(location.search).get('lines');
const on = state.book.lines === 'own' || (state.book.lines === undefined && asked === 'tool');

const style = document.createElement('style');
style.textContent = `
#paper p { white-space: nowrap; text-align: start; }
#paper .kh-brk::after { content: "\\A"; white-space: pre; }
`;
if (on) {
  document.head.append(style);
  document.documentElement.classList.add('kh-lines-tool');
}

const MARK_NOTE = /^［＃(?:「[^」]*」(?:に|は)|)[^「」］]*(?:傍点|傍線|鎖線|破線|波線|太字|斜体|縦中横)(?:終わり)?］$/;
const isBrk = (n) => n.nodeType === 1 && n.classList.contains('kh-brk');

/** 段落の中身を、組みの単位に分ける。字は一つずつ、ルビ・縦中横・注記は塊のまま */
function tokensOf(p) {
  const out = [];
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        for (let k = 0; k < n.data.length; k++) {
          const c = n.data[k];
          if (c === '​') continue;
          out.push({ text: c, width: charWidth(c), node: n, offset: k });
        }
      } else if (n.nodeType === 1) {
        if (isBrk(n) || n.tagName === 'BR' || n.classList.contains('mk')) continue; // 斜体・太字の記号の印は升を取らない
        if (n.tagName === 'RUBY') {
          const base = [...n.childNodes].filter((x) => x.nodeType === 3).map((x) => x.data).join('');
          out.push({ text: base, width: Math.max(1, [...base].length), ruby: true, el: n });
        } else if (n.classList.contains('tcy')) out.push({ text: n.textContent, width: 1, tcy: true, el: n });
        else if (n.classList.contains('note') && MARK_NOTE.test(n.textContent)) continue; // 傍点・傍線・太字などの印の注記は、紙でも升を取らない
        else if (n.dataset.raw != null) out.push({ text: n.textContent, width: Math.max(1, [...n.textContent].length), el: n });
        else walk(n);
      }
    }
  };
  walk(p);
  return out;
}

/** カーソルの位置を「段落の頭から何単位目か」で言う（字は一つ、塊も一つ、折れ目の印は数えない） */
function caretUnits(p) {
  const sel = getSelection();
  if (!sel.rangeCount || !p.contains(sel.anchorNode)) return null;
  const r = sel.getRangeAt(0);
  const pre = document.createRange();
  pre.selectNodeContents(p);
  pre.setEnd(r.startContainer, r.startOffset);
  const frag = pre.cloneContents();
  const tmp = document.createElement('p');
  tmp.append(frag);
  return tokensOf(tmp).length;
}

function placeCaret(p, units) {
  const toks = tokensOf(p);
  const range = document.createRange();
  if (units >= toks.length) {
    const last = toks.at(-1);
    if (!last) return;
    if (last.node) range.setStart(last.node, last.offset + 1);
    else range.setStartAfter(last.el);
  } else {
    const t = toks[units];
    if (t.node) range.setStart(t.node, t.offset);
    else range.setStartBefore(t.el);
  }
  range.collapse(true);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

const mark = () => {
  const s = document.createElement('span');
  s.className = 'kh-brk';
  s.contentEditable = 'false';
  s.dataset.raw = ''; // 保存の時は何も書かない（maki.js の serializeNode）
  return s;
};

let observer = null;
function rebreak(p) {
  if (!p.isConnected) return;
  const units = caretUnits(p);
  for (const b of [...p.querySelectorAll('.kh-brk')]) b.remove();
  for (const s of [...p.querySelectorAll('.sk')]) s.replaceWith(...s.childNodes);
  p.normalize();
  const cpl = state.book.layout.charsPerLine;
  const lines = breakTokens(tokensOf(p), cpl);
  // 後ろの行から挟む（前で割った字の位置がずれないように）
  for (const line of lines.slice(1).reverse()) {
    const t = line.tokens[0];
    if (t.node) {
      const rest = t.offset > 0 ? t.node.splitText(t.offset) : t.node;
      rest.before(mark());
    } else t.el.before(mark());
  }
  if (SKEW) for (const em of p.querySelectorAll('em')) skewRuns(em);
  if (units != null) placeCaret(p, units);
}

// 斜体の向き：WebKit は縦書きの斜体を「縦の線は立てたまま、横の線を右上がり」に描く。Chromium は横書きと同じ向きに倒すので、
// 紙（themes/fixed-lines.css）と同じに、行ごとのひと続きを箱にして傾ける。打っている間に箱の外へ入った字は、次に折り直す時に箱へ入る
const SKEW = on && !(/AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent));
if (SKEW) document.documentElement.classList.add('kh-skew');
function skewRuns(em) {
  let run = [];
  const close = () => {
    if (run.length) {
      const s = document.createElement('span');
      s.className = 'sk';
      run[0].before(s);
      s.append(...run);
    }
    run = [];
  };
  for (const n of [...em.childNodes]) {
    if (isBrk(n)) close();
    else run.push(n);
  }
  close();
}

let timer = null;
const dirtyPs = new Set();
let composing = false;
function flush() {
  if (composing || !state.book) return;
  observer.disconnect();
  // 折り直しでカーソルを置き直すと、WebKit（iPhone）は紙面を頭の側へ送るので、紙面の位置を元へ戻す
  const sc = document.getElementById('scroll');
  const left = sc?.scrollLeft;
  const top = sc?.scrollTop;
  try {
    for (const p of dirtyPs) rebreak(p);
    dirtyPs.clear();
  } finally {
    observe();
  }
  if (sc) { sc.scrollLeft = left; sc.scrollTop = top; }
  state.drawMarks?.();
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(flush, IDLE);
}
function observe() {
  observer.observe(paper, { childList: true, subtree: true, characterData: true });
}
if (on) start();
function start() {
  observer = new MutationObserver((list) => {
    for (const m of list) {
      const n = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (n === paper) { for (const p of paper.children) if (p.tagName === 'P') dirtyPs.add(p); continue; }
      const p = n?.closest?.('p');
      if (p && paper.contains(p)) dirtyPs.add(p);
    }
    // 開いた直後（段落を丸ごと入れ替えた時）はすぐ、打っている時は手を止めてから
    if (list.some((m) => m.target === paper && m.addedNodes.length > 1)) { clearTimeout(timer); flush(); } else schedule();
  });
  paper.addEventListener('compositionstart', () => { composing = true; clearTimeout(timer); });
  paper.addEventListener('compositionend', () => { composing = false; schedule(); });
  observe();
  // 既に開いている話があれば、今の段落を全部折る
  for (const p of paper.children) if (p.tagName === 'P') dirtyPs.add(p);
  flush();
}
