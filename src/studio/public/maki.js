// 巻物：スマホで一話を縦書きのまま打つ画面。Vivliostyle は使わず、ブラウザの縦書きにじかに打つ。
// 一行の字数で折り返し、行は左へ続く。めくらずに横へ流し、一頁の行数ごとにうっすら線を引く。
// 原稿の記法（|漢字《かんじ》・二つ続きの！？・［＃…］）は、紙面では一つの塊として見せ、保存する時に元の字へ戻す。
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  // 本の住所の頭（/b/<本のフォルダ名>）
  const BASE = (location.pathname.match(/^\/b\/[^/]+/) ?? [''])[0];
  // 字数の数え方は鯖と同じ（src/linebreak.js の countChars。縦式の総文字数に揃える）
  let countChars = null;
  import('/lib/linebreak.js').then((m) => { countChars = m.countChars; if (state.ep) drawMarksSoon(); }).catch(() => {});
  const fmtChars = (n) => `${n.toLocaleString('ja-JP')} 字`;
  /** 話の一覧の中の、その話の控え（題・字数）。扉と目次の間の頁も */
  const epInfo = (id) => state.book.parts.flatMap((p) => p.episodes).find((e) => e.id === id) ?? state.book.frontPages?.find((f) => f.id === id);
  const ui = {
    list: $('list'), listBody: $('list-body'), scroll: $('scroll'), sheet: $('sheet'), sheetEl: $('sheet'), yokoEd: $('yoko-ed'), paper: $('paper'), epHead: $('ep-head'), marks: $('marks'),
    title: $('ep-title'), saveState: $('save-state'), pos: $('pos'), total: $('total'),
    toList: $('to-list'), toSpread: $('to-spread'), epNav: $('ep-nav'), epPrev: $('ep-prev'), epNext: $('ep-next'), rubyBtn: $('ruby-btn'), tcyBtn: $('tcy-btn'), btBtn: $('bt-btn'), dashBtn: $('dash-btn'), selBtn: $('sel-btn'), blBtn: $('bl-btn'), boldBtn: $('bold-btn'), italicBtn: $('italic-btn'), zoomIn: $('zoom-in'), zoomOut: $('zoom-out'),
    rubyBox: $('ruby-box'), rubyBase: $('ruby-base'), rubyText: $('ruby-text'), rubyOk: $('ruby-ok'), rubyRemove: $('ruby-remove'), rubyCancel: $('ruby-cancel'), rubyAdjust: $('ruby-adjust'),
    figBtn: $('fig-btn'), figBox: $('fig-box'), figList: $('fig-list'), figFile: $('fig-file'), figMsg: $('fig-msg'),
    figPick: $('fig-pick'), figName: $('fig-name'), figDesc: $('fig-desc'), figOk: $('fig-ok'), figCancel: $('fig-cancel'),
  };
  const SAVE_DELAY = 1200; // 手を止めてから保存までのミリ秒

  const state = {
    book: null,
    ep: null, // { id, title, measured }
    saved: null, // サーバーにある本文（開いた時・保存した時の中身）
    tail: [], // 最後の段落の後ろの空行
    bar: '|', // 新しく付けるルビの縦棒（原稿で多い方）
    composing: false,
    timer: null,
    busy: false,
    pending: false,
    readOnly: false,
    zoom: Number(localStorage.getItem('kumihan.maki.zoom') ?? 1),
    fs: 16,
    pitch: 32,
    lastRange: null, // 最後に選ばれていた範囲（ボタンを押すと選択が消える端末のため）
    rubyTarget: null, // 直している <ruby>
    figAnchor: null, // 挿絵を差し込む段落（この段落の次の行に足す）。欄を開いた時に決める
    figImages: [], // 本の images/ の絵 [{ name, width, height }]
    figChosen: null, // 選んだ絵
    currentP: null,
  };
  window.__maki = state; // 機械で確かめる時の覗き口
  state.drawMarks = () => drawMarks(); // 自前の折り方（maki-lines.js）が折り直した後に呼ぶ

  // ---- 記法 ⇔ 紙面 ----
  const HAN = '\\p{Script=Han}々〆〇ヶヵ';
  const TOKEN_RE = new RegExp(
    `([|｜])([^|｜《》\\n]+)《([^》\\n]+)》|([${HAN}]+)《([^》\\n]+)》|(?<![！？!?])([！？!?]{2})(?![！？!?])|(［＃[^］\\n]*］)`,
    'gu',
  );
  const isAll = (re, s) => s.length > 0 && [...s].every((c) => re.test(c));
  const HAN_ONE = new RegExp(`[${HAN}]`, 'u');

  function makeRuby(base, rt, bar) {
    const r = document.createElement('ruby');
    r.contentEditable = 'false';
    r.dataset.raw = `${bar}${base}《${rt}》`;
    r.dataset.bar = bar;
    r.append(base);
    const t = document.createElement('rt');
    t.textContent = rt;
    r.append(t);
    return r;
  }

  // Markdown の斜体（*…*）・太字（**…**）・両方（***…***）。一行の中で対になっていて、内側の端が空白でない物だけ
  const EMPH_RE = /(?<!\*)(\*{1,3})(?![\s\u3000*])([^*\n]+?)(?<![\s\u3000])\1(?!\*)/g;
  /** 記号の印。小さく薄く見せ、消せば斜体・太字が外れる。保存の時は記号の字に戻る */
  function makeMark(stars) {
    const s = document.createElement('span');
    s.className = 'mk';
    s.contentEditable = 'false';
    s.dataset.raw = stars;
    s.textContent = stars;
    return s;
  }

  /** 原稿の一行を、紙面の段落の中身にする（斜体・太字の中は、ふつうの字と同じに打てる） */
  function renderLine(text) {
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(EMPH_RE)) {
      if (m.index > last) frag.append(renderPlain(text.slice(last, m.index)));
      const n = m[1].length;
      // 両方の時は、太字を外・斜体を内にする（斜体の箱を行ごとに作る都合。maki-lines.js）
      let el = document.createElement(n === 1 ? 'em' : 'strong');
      const outer = el;
      if (n === 3) { const inner = document.createElement('em'); el.append(inner); el = inner; }
      el.append(renderPlain(m[2]));
      frag.append(makeMark(m[1]), outer, makeMark(m[1]));
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.append(renderPlain(text.slice(last)));
    return frag;
  }

  /** 縦中横の字（一升に収める塊。保存の時は元の字） */
  function makeTcy(text) {
    const c = document.createElement('span');
    c.className = 'tcy';
    c.contentEditable = 'false';
    c.dataset.raw = text;
    c.textContent = text.replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    return c;
  }

  // 傍点の形（注記の名前 → CSS の text-emphasis-style。src/linebreak.js の形の名前と同じ並び）
  const BOUTEN = {
    傍点: 'sesame', 白ゴマ傍点: 'open sesame', 丸傍点: 'filled circle', 黒丸傍点: 'filled circle', 白丸傍点: 'open circle',
    二重丸傍点: 'filled double-circle', 蛇の目傍点: 'open double-circle', 黒三角傍点: 'filled triangle', 白三角傍点: 'open triangle', ばつ傍点: '"×"',
  };
  /** 傍点の付いた字（塊。保存の時は元の字で、後ろの注記が点の形を持つ） */
  function makeBouten(text, kind = '傍点') {
    const c = document.createElement('span');
    c.className = 'bt';
    c.contentEditable = 'false';
    c.dataset.raw = text;
    c.textContent = text;
    c.style.textEmphasisStyle = c.style.webkitTextEmphasisStyle = BOUTEN[kind] ?? 'sesame';
    return c;
  }

  // 傍線の形（注記の名前 → text-decoration-style。src/linebreak.js の BOSEN と同じ）
  const BOSEN = { 傍線: 'solid', 二重傍線: 'double', 鎖線: 'dotted', 破線: 'dashed', 波線: 'wavy' };
  /** 傍線の付いた字（塊。保存の時は元の字で、後ろの注記が線の形を持つ） */
  function makeBousen(text, kind = '傍線') {
    const c = document.createElement('span');
    c.className = 'bl';
    c.contentEditable = 'false';
    c.dataset.raw = text;
    c.textContent = text;
    c.style.textDecorationStyle = c.style.webkitTextDecorationStyle = BOSEN[kind] ?? 'solid';
    return c;
  }

  function renderPlain(text) {
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(TOKEN_RE)) {
      if (m.index > last) frag.append(text.slice(last, m.index));
      if (m[1]) frag.append(makeRuby(m[2], m[3], m[1]));
      else if (m[4]) frag.append(makeRuby(m[4], m[5], ''));
      else if (m[6] && state.book.combineMarks) {
        const s = document.createElement('span');
        s.className = 'tcy';
        s.contentEditable = 'false';
        s.dataset.raw = m[6];
        s.textContent = m[6].replace(/！/g, '!').replace(/？/g, '?');
        frag.append(s);
      } else if (m[7]) {
        // 縦中横の注記（…18［＃「18」は縦中横］）：直前の字を紙と同じに一升へ収めて見せる（保存の時は元の字に戻る）
        const tcy = m[7].match(/^［＃「([^」]+)」は縦中横］$/);
        const prev = frag.lastChild;
        if (tcy && prev?.nodeType === Node.TEXT_NODE && prev.data.endsWith(tcy[1])) {
          prev.data = prev.data.slice(0, -tcy[1].length);
          frag.append(makeTcy(tcy[1]));
        }
        // 傍点の注記（…字［＃「字」に傍点］）：直前の字に紙と同じ形の点を付けて見せる（保存の時は元の字）
        const bt = m[7].match(/^［＃「([^」]+)」に(.*傍点)］$/);
        if (bt && BOUTEN[bt[2]] && prev?.nodeType === Node.TEXT_NODE && prev.data.endsWith(bt[1])) {
          prev.data = prev.data.slice(0, -bt[1].length);
          frag.append(makeBouten(bt[1], bt[2]));
        }
        // 傍線の注記（…字［＃「字」に傍線］）：直前の字に紙と同じ形の線を引いて見せる（保存の時は元の字）
        const bl = m[7].match(/^［＃「([^」]+)」に(傍線|二重傍線|鎖線|破線|波線)］$/);
        if (bl && prev?.nodeType === Node.TEXT_NODE && prev.data.endsWith(bl[1])) {
          prev.data = prev.data.slice(0, -bl[1].length);
          frag.append(makeBousen(bl[1], bl[2]));
        }
        const s = document.createElement('span');
        s.className = 'note';
        s.contentEditable = 'false';
        s.dataset.raw = m[7];
        s.textContent = m[7];
        // 絵の注記（［＃説明（ファイル名.jpg、横W×縦H）入る］）は、札にして「絵：説明」だけ見せる。全文は title に（保存の時は元の字）
        const fig = m[7].match(/^［＃(.*?)（([^、）]+\.(?:png|jpe?g|gif|webp|svg))(?:、[^）]*)?）入る］$/i);
        if (fig) {
          s.classList.add('fig');
          s.textContent = `絵：${fig[1] || fig[2]}`;
          s.title = m[7];
        }
        frag.append(s);
      } else frag.append(m[0]);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.append(text.slice(last));
    return frag;
  }

  /** 紙面の段落の中身を、原稿の字に戻す */
  function serializeNode(node, out) {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) out.push(n.data);
      else if (n.nodeType !== Node.ELEMENT_NODE) continue;
      else if (n.dataset?.raw != null) out.push(n.dataset.raw);
      else if (n.tagName === 'BR') { if (n.nextSibling) out.push('\n'); } // 末尾の <br> は空の段落の詰め物
      else serializeNode(n, out);
    }
    return out;
  }
  const lineOf = (p) => serializeNode(p, []).join('').replace(/​/g, '');

  /**
   * 本文 → 紙面。空でない行を一つの段落（<p>）にし、手前の空行は data-pre に覚えておく（紙面には出さない。
   * 見開きの組版でも空行は詰めるため）。
   */
  function renderBody(body) {
    const lines = body.split('\n');
    const frag = document.createDocumentFragment();
    let pre = [];
    for (const line of lines) {
      if (!line.trim()) { pre.push(line); continue; }
      const p = document.createElement('p');
      p.dataset.pre = JSON.stringify(pre);
      p.append(renderLine(line));
      frag.append(p);
      pre = [];
    }
    state.tail = pre;
    return frag;
  }

  function serializeBody() {
    // 横書きの本は、原稿をそのまま打つ欄の字
    if (state.book?.yoko) return ui.yokoEd.value;
    const out = [];
    for (const p of ui.paper.childNodes) {
      if (p.nodeType === Node.TEXT_NODE) { if (p.data) out.push(...state.defaultPre, p.data); continue; }
      if (p.nodeType !== Node.ELEMENT_NODE || p.tagName === 'BR') continue;
      let pre = [];
      try { pre = JSON.parse(p.dataset.pre ?? 'null') ?? null; } catch { pre = null; }
      // 新しくできた段落（Enter で分けた等）は、原稿でいちばん多い段落の間（空行の数）に合わせる
      if (!Array.isArray(pre)) pre = p === ui.paper.firstElementChild ? [] : state.defaultPre;
      out.push(...pre, lineOf(p));
    }
    out.push(...state.tail);
    return out.join('\n');
  }

  // ---- 大きさ・目安の線・頁番号 ----
  /**
   * 字の大きさの元にする高さ。キーボードが出ていない時の紙面の高さで、向き（縦・横）ごとに一番大きく見えた値を覚える。
   * キーボードの出入りで画面の高さの通知が変わっても（Android の Chrome）、小さい方へは決して直さない。
   */
  // 向きは画面の縦横比では決めない（Android ではキーボードで縦長が横長に見えるため）
  const orient = () => {
    const t = screen.orientation?.type;
    if (t) return t.startsWith('landscape') ? 'land' : 'port';
    return Math.abs(window.orientation ?? 0) === 90 ? 'land' : 'port';
  };
  function baseHeight() {
    const key = `kumihan.maki.h.${orient()}`;
    const now = ui.scroll.clientHeight;
    const keep = Number(localStorage.getItem(key) ?? 0);
    // 端末の画面の高さを超える値は、他の端末の覚えなので捨てる
    const max = Math.max(screen.width, screen.height);
    const h = keep > 0 && keep <= max ? Math.max(keep, now) : now;
    if (h !== keep) localStorage.setItem(key, String(h));
    return h;
  }

  function fit() {
    // 横書きの本は、字の大きさを升に合わせない（ふつうの横書きの欄。「小」「大」は欄の字の大きさ）
    if (state.book?.yoko) { ui.yokoEd.style.fontSize = `${Math.round(16 * state.zoom)}px`; return; }
    const L = state.book.layout;
    const h = baseHeight();
    // 一行（字数ぶん）＋上下の余白（約 2.4 字ぶん）が、画面の高さに収まる大きさ
    const base = Math.max(8, Math.floor(h / (L.charsPerLine + 2.4)));
    state.fs = Math.max(8, Math.round(base * state.zoom));
    state.pitch = state.fs * L.lineRatio;
    const root = document.documentElement.style;
    root.setProperty('--fs', `${state.fs}px`);
    root.setProperty('--ratio', String(L.lineRatio));
    root.setProperty('--cpl', String(L.charsPerLine));
    root.setProperty('--page', `${state.pitch * L.linesPerPage}px`);
    root.setProperty('--shift', `${state.pitch * (startLine() - 1)}px`);
    drawMarks();
  }

  /** 話の 1 行目が、頁の何行目に当たるか（追い込みの本で見開きが数えてあれば、その値） */
  const startLine = () => state.ep?.measured?.line ?? 1;
  const startPage = () => state.ep?.measured?.page ?? null;

  /**
   * 紙面の実際の行を、右から順に測る。行の太さが揃っている前提には頼らない
   * （WebKit はルビのある行を太らせるので、「行送り × 行数」で数えると、話の奥へ行くほど線が字の上へずれた）。
   * 行: { l, r（字とルビの読みの左右の端）, cx（字の真ん中）, text（中身のある段落の行か） }
   */
  function measureLines() {
    const out = [];
    const range = document.createRange();
    for (const p of ui.paper.children) {
      if (p.tagName !== 'P') continue;
      const cols = [];
      const rts = [];
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        if (!n.data.replace(/[​\n]/g, '')) continue;
        const inRt = !!n.parentElement.closest('rt');
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) {
          if (!r.width || !r.height) continue;
          if (inRt) { rts.push(r); continue; }
          const cx = (r.left + r.right) / 2;
          let c = cols.find((q) => Math.abs(q.cx - cx) < state.pitch * 0.4);
          if (!c) cols.push((c = { cx, l: r.left, r: r.right }));
          c.l = Math.min(c.l, r.left);
          c.r = Math.max(c.r, r.right);
        }
      }
      if (!cols.length) {
        // 空の段落（字が無い）：段落の箱を一行として数える
        const r = p.getBoundingClientRect();
        if (r.width) cols.push({ cx: (r.left + r.right) / 2, l: r.right - state.pitch / 2 - state.fs / 2, r: r.right - state.pitch / 2 + state.fs / 2 });
      }
      // ルビの読みは、いちばん近い行に含める（行と行の間の空きを正しく測るため）
      for (const r of rts) {
        const cx = (r.left + r.right) / 2;
        let best = null;
        for (const c of cols) if (!best || Math.abs(c.cx - cx) < Math.abs(best.cx - cx)) best = c;
        if (best) { best.l = Math.min(best.l, r.left); best.r = Math.max(best.r, r.right); }
      }
      const text = !!lineOf(p).trim();
      cols.sort((a, b) => b.cx - a.cx);
      for (const c of cols) out.push({ ...c, text });
    }
    return out;
  }
  /** 行 i と行 i+1 の境目（画面の x）。紙面の外（最後の行より先）は行送りで延ばす */
  function boundaryAfter(lines, i) {
    if (!lines.length) return ui.paper.getBoundingClientRect().right - (i + 1) * state.pitch;
    if (i < 0) return lines[0].cx + state.pitch / 2;
    if (i + 1 < lines.length) return (lines[i].l + lines[i + 1].r) / 2;
    const last = lines.length - 1;
    return lines[last].cx - state.pitch / 2 - (i - last) * state.pitch;
  }

  /** 画面の座標 x の行が、話の頭から何行目（0 始まり）か */
  function lineIndexAt(x) {
    const lines = measureLines();
    for (let i = 0; i < lines.length; i++) if (x >= boundaryAfter(lines, i)) return i;
    if (!lines.length) return Math.floor((ui.paper.getBoundingClientRect().right - x) / state.pitch);
    return lines.length - 1 + Math.ceil((boundaryAfter(lines, lines.length - 1) - x) / state.pitch);
  }

  /** 行の通し番号（話の頭から 0 始まり）→ 頁と行 */
  function pageLine(idx) {
    const L = state.book.layout.linesPerPage;
    const abs = idx + startLine() - 1;
    const pg = Math.floor(abs / L);
    const sp = startPage();
    // 本の通し頁が分からない時は、話の中の頁で言う（通し頁と取り違えないように）
    const line = (abs % L) + 1;
    return { text: sp != null ? `p.${sp + pg} の ${line} 行目` : `この話の ${pg + 1} 頁目・${line} 行目` };
  }

  /** 本文の行数：中身のある段落が占める行の合計（空の段落は数えない）。実際の行を数える */
  function countLines(lines = measureLines()) {
    return { text: lines.filter((l) => l.text).length, all: lines.length };
  }

  function asPages(lines) {
    const L = state.book.layout.linesPerPage;
    const p = Math.floor(lines / L);
    const r = lines % L;
    if (!p) return `${r} 行`;
    return r ? `${p} 頁と ${r} 行` : `${p} 頁ちょうど`;
  }

  let marksTimer = null;
  function drawMarksSoon() {
    clearTimeout(marksTimer);
    marksTimer = setTimeout(drawMarks, 250);
  }
  /**
   * 頁の境目ごとに線と頁番号を置く（紙面の外の層。編集の中身には入れない）。
   * 線は実際の行と行の間に引く。行の無い所（話の終わりより先）は行送りで延ばす
   */
  function drawMarks() {
    if (!state.ep) return;
    const L = state.book.layout.linesPerPage;
    const lines = measureLines();
    const { text } = countLines(lines);
    const sheet = ui.sheet.getBoundingClientRect();
    const paper = ui.paper.getBoundingClientRect();
    const frag = document.createDocumentFragment();
    const first = L - startLine() + 1; // 最初の頁に入る行数
    const label = (k) => {
      const sp = startPage();
      return sp != null ? `p.${sp + k}` : `この話の ${k + 1} 頁目`;
    };
    const put = (x, txt) => {
      const s = document.createElement('span');
      s.textContent = txt;
      s.style.left = `${x - sheet.left}px`;
      s.style.top = `${paper.bottom - sheet.top - 1.4 * state.fs}px`;
      frag.append(s);
    };
    const rule = (x) => {
      const d = document.createElement('div');
      d.className = 'kh-pline';
      d.style.cssText = `position:absolute;width:1px;background:rgba(190,70,50,0.35);left:${x - sheet.left - 0.5}px;top:${paper.top - sheet.top}px;height:${paper.height}px;`;
      frag.append(d);
    };
    const centerOf = (i) => (i < lines.length ? lines[i].cx : boundaryAfter(lines, i - 1) - state.pitch / 2);
    put(centerOf(0), `${label(0)}${startLine() > 1 ? ` の ${startLine()} 行目から` : ''}`);
    for (let k = 1, x = first; x < lines.length; k++, x += L) put(centerOf(x), label(k));
    // 線：紙の左の端まで
    for (let x = first; ; x += L) {
      const bx = boundaryAfter(lines, x - 1);
      if (bx < paper.left) break;
      rule(bx);
    }
    ui.marks.replaceChildren(frag);
    ui.paper.style.backgroundImage = 'none'; // CSS の等間隔の線（maki.css）の代わりに、上の線を使う
    // 字数：本文（打っている今の中身）＋題（本文に見出しとして書いてある話・扉と目次の間の頁は足さない）。一覧の数え方と同じ
    let chars = '';
    if (countChars) {
      const info = epInfo(state.ep.id);
      const n = countChars(serializeBody()) + (info && !info.inBody && !info.label ? countChars(info.title) : 0);
      chars = `・${fmtChars(n)}`;
    }
    ui.total.textContent = `この話 ${text} 行（${asPages(text)}）${chars}`;
  }

  // ---- 今どこ ----
  function caretRect() {
    const sel = getSelection();
    if (!sel.rangeCount || !ui.paper.contains(sel.anchorNode)) return null;
    const r = sel.getRangeAt(0).cloneRange();
    r.collapse(true);
    let rect = r.getClientRects()[0];
    if (!rect || (!rect.width && !rect.height)) {
      // 空の段落・段落の頭などで矩形が取れない時は、隣の字か段落の箱で代用する
      const node = r.startContainer;
      if (node.nodeType === Node.TEXT_NODE && node.data.length) {
        const rr = document.createRange();
        const k = Math.min(r.startOffset, node.data.length - 1);
        rr.setStart(node, k); rr.setEnd(node, k + 1);
        rect = rr.getClientRects()[0];
      }
      if (!rect) {
        let el = node.nodeType === Node.ELEMENT_NODE ? (node.childNodes[r.startOffset] ?? node) : node.parentElement;
        if (el.nodeType !== Node.ELEMENT_NODE) el = el.parentElement;
        rect = (el.closest('p') ?? el).getBoundingClientRect();
        rect = { left: rect.right - state.pitch, right: rect.right };
      }
    }
    return rect;
  }
  function showPos() {
    const rect = caretRect();
    if (!rect) return;
    const idx = lineIndexAt((rect.left + rect.right) / 2);
    const pl = pageLine(Math.max(0, idx));
    ui.pos.textContent = pl.text;
  }

  // ---- 保存 ----
  function dirty() {
    if (state.readOnly) return;
    clearTimeout(state.timer);
    if (state.composing) return;
    ui.saveState.textContent = '入力中…';
    state.timer = setTimeout(save, SAVE_DELAY);
  }

  async function save() {
    clearTimeout(state.timer);
    if (!state.ep || state.composing || state.readOnly) return;
    const text = serializeBody();
    if (text === state.saved) { ui.saveState.textContent = '保存済み'; return; }
    if (state.busy) { state.pending = true; return; }
    state.busy = true;
    ui.saveState.textContent = '保存中…';
    try {
      const res = await fetch(`${BASE}/api/episode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ep: state.ep.id, expected: state.saved, text }),
      });
      const j = await res.json();
      if (res.status === 409) {
        state.readOnly = true;
        ui.paper.contentEditable = 'false';
        hideFig();
        ui.figBtn.hidden = true;
        ui.saveState.textContent = '他所で直されています。開き直してください';
        return;
      }
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      state.saved = j.body;
      ui.saveState.textContent = `保存 ${new Date().toLocaleTimeString().slice(0, 5)}`;
    } catch (e) {
      ui.saveState.textContent = `保存できません: ${e.message}`;
    } finally {
      state.busy = false;
      if (state.pending) { state.pending = false; dirty(); }
    }
  }

  // ---- 題（書名・部の名前・話の題）を直す。原稿ではなく、本の目録に控える。空にすると元の題へ戻る ----
  // 題の行は字だけを打たせる（plaintext-only の無いブラウザでは、ふつうの編集にして字だけを読む）
  const PLAIN = (() => {
    const d = document.createElement('div');
    try { d.contentEditable = 'plaintext-only'; } catch { return 'true'; }
    return d.contentEditable === 'plaintext-only' ? 'plaintext-only' : 'true';
  })();
  const cleanTitle = (s) => String(s ?? '').replace(/[\r\n​]+/g, '').trim();

  function showEpisodeTitle(title) {
    ui.title.textContent = `${state.ep.partTitle}　${title}`;
    document.title = `${title} ― ビブリオ組版`;
  }

  /** 題を一つ保存して、決まった題を返す（空で送ると元の題が返る）。失敗は上の帯に出す */
  async function postTitle(kind, id, text) {
    try {
      const res = await fetch(`${BASE}/api/title`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id, text }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      ui.saveState.textContent = `題を保存 ${new Date().toLocaleTimeString().slice(0, 5)}`;
      return j.title;
    } catch (e) {
      ui.saveState.textContent = `題を保存できません: ${e.message}`;
      return null;
    }
  }

  /** 一覧と帯が持っている題（本の中身の覚え）も合わせる */
  function rememberTitle(kind, id, title) {
    if (kind === 'book') { state.book.title = title; return; }
    for (const p of state.book.parts) {
      if (kind === 'part' && String(p.id) === String(id)) p.title = title;
      const e = kind === 'episode' && p.episodes.find((x) => x.id === id);
      if (e) e.title = title;
    }
  }

  let headTimer = null;
  let headComposing = false;
  /** 話の頭の題の行を保存する。settle: 打ち終えた時（欄を出た時）は、決まった題を行にも出す */
  async function saveHead(settle = false) {
    clearTimeout(headTimer);
    if (!state.ep || headComposing) return;
    const id = state.ep.id;
    const text = cleanTitle(ui.epHead.textContent);
    if (text !== state.ep.title) {
      const title = await postTitle('episode', id, text);
      if (title == null || state.ep?.id !== id) return;
      state.ep.title = title;
      rememberTitle('episode', id, title);
      showEpisodeTitle(title);
    }
    if (settle && state.ep?.id === id && cleanTitle(ui.epHead.textContent) !== state.ep.title) ui.epHead.textContent = state.ep.title;
    if (settle) drawMarksSoon();
  }

  // ---- 開く ----
  /** 段落の原稿での行（0 始まり、フロントマター込み。見開きの data-kh-src と同じ数え方）。紙面の今の中身から数える */
  function sourceLineOf(target) {
    let n = state.bodyLine ?? 0;
    for (const p of ui.paper.childNodes) {
      if (p.nodeType === Node.TEXT_NODE) { if (p.data) n += state.defaultPre.length + 1; continue; }
      if (p.nodeType !== Node.ELEMENT_NODE || p.tagName === 'BR') continue;
      let pre = null;
      try { pre = JSON.parse(p.dataset.pre ?? 'null'); } catch { pre = null; }
      if (!Array.isArray(pre)) pre = p === ui.paper.firstElementChild ? [] : state.defaultPre;
      n += pre.length;
      if (p === target) return n;
      n += 1 + (lineOf(p).match(/\n/g) ?? []).length;
    }
    return null;
  }

  /** 原稿の行 → その行を含む段落（ちょうど無ければ、その行より前で一番近い段落） */
  function paragraphAtLine(line) {
    let hit = null;
    for (const p of ui.paper.children) {
      const l = sourceLineOf(p);
      if (l != null && l <= line) hit = p;
    }
    return hit;
  }

  /** 見開きから来た時：その段落が見える所へ送り、少しの間だけ印を付ける */
  function revealParagraph(p) {
    if (!p) return;
    p.scrollIntoView({ block: 'center', inline: 'nearest' });
    p.classList.add('here');
    // Enter で分けた段落にも印が写るので、まとめて外す
    setTimeout(() => { for (const x of ui.paper.querySelectorAll('p.here')) x.classList.remove('here'); }, 2500);
  }

  async function openEpisode(id, line = null) {
    if (state.ep) { await saveHead(true); await save(); }
    const r = await fetch(`${BASE}/api/episode?ep=${encodeURIComponent(id)}`).then((x) => x.json());
    state.ep = { id: r.ep, title: r.title, measured: r.measured };
    state.bodyLine = r.bodyLine;
    state.saved = r.body;
    state.readOnly = false;
    const bars = { '|': (r.body.match(/\|/g) ?? []).length, '｜': (r.body.match(/｜/g) ?? []).length };
    state.bar = bars['｜'] > bars['|'] ? '｜' : '|';
    if (state.book.yoko) {
      // 横書きの本：縦書きの紙面は使わず、原稿（Markdown）をそのまま横書きの欄で打つ。紙面の姿は見開きで
      ui.paper.replaceChildren();
      ui.yokoEd.value = r.body;
      ui.yokoEd.hidden = false;
      ui.sheetEl.hidden = true;
    }
    if (!state.book.yoko) ui.paper.replaceChildren(renderBody(r.body));
    if (!state.book.yoko && !ui.paper.firstElementChild) {
      // 本文が空の話：打ち始められるよう空の段落を一つ置く（保存の時は空行として戻る）
      const p = document.createElement('p');
      p.dataset.pre = JSON.stringify(state.tail.slice(0, -1));
      p.append(document.createElement('br'));
      ui.paper.append(p);
      state.tail = []; // 最後の空行は、この空の段落そのものになる
    }
    // 段落の間の空行の、いちばん多い形
    const freq = new Map();
    for (const p of [...ui.paper.children].slice(1)) freq.set(p.dataset.pre, (freq.get(p.dataset.pre) ?? 0) + 1);
    const top = [...freq].sort((a, b) => b[1] - a[1])[0];
    state.defaultPre = top ? JSON.parse(top[0]) : [''];
    // 記法の行き帰りが合わない原稿は、壊さないよう読むだけにする
    const back = serializeBody();
    if (back !== r.body) {
      state.readOnly = true;
      ui.paper.contentEditable = 'false';
      ui.saveState.textContent = '記法を戻せない所があるため、読むだけで開きました';
      console.warn('roundtrip mismatch', { back, body: r.body });
    } else {
      ui.paper.contentEditable = 'true';
      ui.saveState.textContent = '';
    }
    state.ep.partTitle = r.partTitle;
    state.ep.front = !!r.front;
    if (r.front) {
      // 扉と目次の間の頁（注意書きなど）：題を持たない
      ui.title.textContent = '扉と目次の間の頁';
      document.title = '扉と目次の間の頁 ― ビブリオ組版';
    } else {
      showEpisodeTitle(r.title);
    }
    ui.epHead.textContent = r.title;
    // 題が本文の頭に見出しの注記として書いてある話は、題の行を重ねて出さない（直すのは本文の側）
    ui.epHead.hidden = r.front || !!state.book.parts.flatMap((p) => p.episodes).find((e) => e.id === state.ep.id)?.inBody;
    ui.epHead.contentEditable = PLAIN;
    ui.list.hidden = true;
    ui.scroll.hidden = false;
    document.getElementById('bottom').hidden = false;
    // カーソルと選ぶの段は縦書きの紙面だけ（横書きの本は原稿をそのまま打つ欄）
    $('keys').hidden = !!state.book.yoko;
    showDeco(true);
    setSelecting(false, false);
    ui.rubyBtn.disabled = false;
    ui.tcyBtn.disabled = ui.btBtn.disabled = ui.dashBtn.disabled = false;
    if (state.book.yoko) {
      // 縦書きの紙面の道具（ルビの欄・縦中横・傍点・挿絵の注記）は、横書きの欄では使わない
      ui.rubyBtn.disabled = ui.tcyBtn.disabled = ui.btBtn.disabled = true;
    }
    hideFig();
    ui.figBtn.hidden = state.readOnly || !!state.book.yoko; // 読むだけで開いた話・横書きの本には出さない
    ui.figBtn.disabled = false;
    if (location.hash !== `#ep=${id}`) history.replaceState(null, '', `#ep=${id}`);
    fit();
    ui.scroll.scrollLeft = 0;
    ui.pos.textContent = '－';
    // 見開きは話の編を開くので、扉と目次の間の頁からは行かない（見開きの「扉から通して」で見る）
    ui.toSpread.hidden = !!r.front;
    ui.toList.hidden = false;
    // 前の話・次の話（扉と目次の間の頁 → 各部の話、の並び）
    const seq = pageSequence();
    const at = seq.indexOf(state.ep.id);
    ui.epNav.hidden = at < 0;
    ui.epPrev.disabled = at <= 0;
    ui.epNext.disabled = at < 0 || at >= seq.length - 1;
    if (line != null && state.book.yoko) yokoGoToLine(line);
    else if (line != null) revealParagraph(paragraphAtLine(line));
  }

  /** 横書きの欄：原稿の行（0 始まり・フロントマター込み）へカーソルを置いて見せる */
  function yokoGoToLine(line) {
    const lines = ui.yokoEd.value.split('\n');
    const k = Math.max(0, Math.min(lines.length - 1, line - (state.bodyLine ?? 0)));
    const at = lines.slice(0, k).reduce((n, s) => n + s.length + 1, 0);
    ui.yokoEd.focus({ preventScroll: true });
    ui.yokoEd.setSelectionRange(at, at);
    // 欄の中でその行を真ん中あたりへ
    const lh = parseFloat(getComputedStyle(ui.yokoEd).lineHeight) || 28;
    ui.yokoEd.scrollTop = Math.max(0, k * lh - ui.yokoEd.clientHeight / 3);
  }
  /** 横書きの欄：カーソルの居る行の、原稿の行 */
  const yokoCaretLine = () => (state.bodyLine ?? 0) + (ui.yokoEd.value.slice(0, ui.yokoEd.selectionStart).match(/\n/g) ?? []).length;

  /** 巻物で開ける物の並び：扉と目次の間の頁、続いて各部の話 */
  const pageSequence = () => [
    ...(state.book.frontPages ?? []).map((f) => f.id),
    ...state.book.parts.flatMap((p) => p.episodes.map((e) => e.id)),
  ];
  async function openNeighbor(d) {
    if (!state.ep || state.busy) return;
    const seq = pageSequence();
    const next = seq[seq.indexOf(state.ep.id) + d];
    if (!next) return;
    await openEpisode(next); // 今の話は openEpisode の頭で保存する
    ui.scroll.scrollLeft = 0;
  }

  /** 見開きで見る：今カーソルの居る段落（無ければ画面に見えている最初の段落）の、編と頁へ */
  async function goToSpread() {
    // 一覧からは、話を選ばずに見開きを開く
    if (!state.ep) { location.href = `${BASE}/`; return; }
    await saveHead(true);
    await save();
    if (state.book.yoko) {
      location.href = `${BASE}/#ep=${encodeURIComponent(state.ep.id)}&line=${yokoCaretLine()}`;
      return;
    }
    let p = state.currentP?.isConnected ? state.currentP : null;
    if (!p) {
      const box = ui.scroll.getBoundingClientRect();
      p = [...ui.paper.children].find((x) => x.getBoundingClientRect().left < box.right) ?? null;
    }
    const line = p ? sourceLineOf(p) : null;
    location.href = `${BASE}/#ep=${encodeURIComponent(state.ep.id)}${line != null ? `&line=${line}` : ''}`;
  }

  async function showList() {
    if (state.ep) {
      await saveHead(true);
      await save();
      // 打った中身（注意書きの頁の名前など）を一覧に映すため、本の中身を読み直す
      try {
        const j = await fetch(`${BASE}/api/book`).then((r) => r.json());
        if (!j.error) state.book = j;
      } catch { /* 読めなければ前の中身のまま */ }
    }
    state.ep = null;
    // 一覧の間は「一覧」の代わりに「見開き」（話を選ばずに見開きを開く）
    ui.toSpread.hidden = false;
    ui.toList.hidden = true;
    ui.epNav.hidden = true;
    hideRuby();
    hideFig();
    ui.scroll.hidden = true;
    ui.list.hidden = false;
    // 一覧の間は下の帯（位置・前後の話・ルビ・挿絵・字の大小）を畳む。どれも紙面を開いている時だけ働く
    document.getElementById('bottom').hidden = true;
    $('keys').hidden = true;
    showDeco(false);
    setSelecting(false, false);
    ui.rubyBtn.disabled = true;
    ui.figBtn.disabled = true;
    ui.tcyBtn.disabled = ui.btBtn.disabled = ui.dashBtn.disabled = true;
    ui.title.textContent = state.book.title;
    ui.pos.textContent = '－';
    ui.total.textContent = '';
    history.replaceState(null, '', location.pathname);
    const frag = document.createDocumentFragment();
    // 書名と部の名前は、その場で打ち直せる（欄を出た時・Enter で保存）
    const titleInput = (cls, kind, id, t, label) => {
      const i = document.createElement('input');
      i.type = 'text';
      i.className = `t-edit ${cls}`;
      i.value = t.title;
      i.autocomplete = 'off';
      i.enterKeyHint = 'done';
      i.title = `${label}（空にすると元の「${t.baseTitle}」へ戻る）`;
      i.setAttribute('aria-label', label);
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) i.blur(); });
      i.addEventListener('change', async () => {
        const title = await postTitle(kind, id, cleanTitle(i.value));
        if (title == null) return;
        rememberTitle(kind, id, title);
        i.value = title;
        if (kind === 'book') ui.title.textContent = title;
      });
      return i;
    };
    if (state.reorder) {
      // 並べ替えの間は題を直さない（打っている途中に行が動くと紛らわしい）
      const h = document.createElement('div');
      h.className = 'ro-book';
      h.textContent = state.book.title;
      frag.append(h);
    } else {
      frag.append(titleInput('t-book', 'book', null, state.book, '書名'));
    }
    // 本の設定（判型・行数・字数・話の間など）の画面へ。話の数が多くても探さずに済むよう、書名のすぐ下に置く
    const st = document.createElement('a');
    st.className = 'add to-settings';
    st.href = BASE + '/settings';
    st.textContent = '本の設定';
    frag.append(st);
    // 一冊の字数（扉と目次の間の頁と、各部の話の合計。縦式の総文字数に揃えた数え方）
    const bookChars = (state.book.frontPages ?? []).reduce((a, f) => a + (f.chars ?? 0), 0)
      + state.book.parts.reduce((a, p) => a + p.episodes.reduce((b, e) => b + (e.chars ?? 0), 0), 0);
    const bc = document.createElement('div');
    bc.className = 'book-chars';
    bc.textContent = `一冊 ${fmtChars(bookChars)}（空白・改行・ルビの読み・注記は数えない。話の題は数える）`;
    frag.append(bc);
    if (state.book.native) {
      // 工房で作った本：並べ替えとゴミ箱のモードの出入り
      const rb = document.createElement('button');
      rb.type = 'button';
      rb.className = 'add reorder-toggle' + (state.reorder ? ' on' : '');
      rb.textContent = state.reorder ? '並べ替えを終える' : '並べ替え・ゴミ箱';
      rb.addEventListener('click', () => { state.reorder = !state.reorder; showList(); });
      frag.append(rb);
      if (state.reorder) {
        appendReorder(frag);
        appendTrash(frag, true);
        ui.listBody.replaceChildren(frag);
        return;
      }
    }
    // 扉と目次の間に頁を足す（どの本でも。原稿は写しの側に作る）。並べ替えのボタンの下
    frag.append(addButton('＋ 注意書きの頁を足す（扉と目次の間）', 'front-pages', {}, 'add-front'));
    // 扉と目次の間の頁（注意書きなど）。紙面の並びと同じく、部より前に
    if (state.book.frontPages?.length) {
      const h = document.createElement('h2');
      h.textContent = '扉と目次の間の頁';
      frag.append(h);
      for (const f of state.book.frontPages) {
        const row = document.createElement('div');
        row.className = 'front-row';
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'front-page';
        b.dataset.ep = f.id;
        b.textContent = f.label;
        b.addEventListener('click', () => openEpisode(f.id));
        // 外す：押し間違えないよう二度押し（一度目で「もう一度で外す」に変わり、3 秒で元に戻る）。原稿は trash/ へ移すだけ
        let armed = null;
        const del = smallButton('🗑', 'この頁を外す（もう一度押すと外れる。原稿は本のフォルダの trash へ）', false, () => {
          if (!armed) {
            del.textContent = 'もう一度で外す';
            del.classList.add('armed');
            armed = setTimeout(() => { armed = null; del.textContent = '🗑'; del.classList.remove('armed'); }, 3000);
            return;
          }
          clearTimeout(armed);
          postBook('remove-front-page', { id: f.id });
        }, 'ro-trash');
        row.append(b, del);
        frag.append(row);
      }
    }
    for (const part of state.book.parts) {
      // 部の名前の頭のチェック：章扉の頁を出すか（本の既定は本の設定で）。外した部は始まり方を選べる
      const head = document.createElement('div');
      head.className = 'part-head';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'cover-check';
      cb.checked = part.coverShown !== false;
      cb.title = 'この部の頭に章扉の頁を出す';
      cb.setAttribute('aria-label', cb.title);
      cb.addEventListener('change', () => postBook('part-cover', { id: part.id, show: cb.checked }));
      // 奥付の部（最後の部で、部も話も「奥付」）は章扉を出さない決まりなので、チェックの代わりに印だけ
      if (part.colophon) {
        const tag = document.createElement('span');
        tag.className = 'colophon-tag';
        tag.textContent = '奥付';
        tag.title = '最後の部で、部も話も「奥付」なので、目次・章扉・柱・題を出しません（ノンブルは出ます）';
        head.append(tag);
      } else head.append(cb);
      if (part.canRename) {
        head.append(titleInput('t-part', 'part', part.id, part, '部の名前'));
      } else {
        const h = document.createElement('h2');
        h.textContent = part.title;
        head.append(h);
      }
      const partChars = part.episodes.reduce((a, e) => a + (e.chars ?? 0), 0);
      const pc = document.createElement('span');
      pc.className = 'chars';
      pc.textContent = fmtChars(partChars);
      pc.title = 'この部の字数（空白・改行・ルビの読み・注記は数えない。話の題は数える）';
      head.append(pc);
      frag.append(head);
      if (part.coverShown === false && !part.colophon) {
        const st = document.createElement('label');
        st.className = 'part-start';
        st.append('章扉なし・本文の始まり ');
        const sel = document.createElement('select');
        for (const [v, t] of [['verso', '見開きの右（偶数頁）から'], ['recto', '改丁（奇数頁）から'], ['page', '前の頁の次から']]) {
          const o = document.createElement('option');
          o.value = v;
          o.textContent = t;
          sel.append(o);
        }
        sel.value = part.start ?? 'verso';
        sel.addEventListener('change', () => postBook('part-cover', { id: part.id, start: sel.value }));
        st.append(sel);
        frag.append(st);
      }
      part.episodes.forEach((ep, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.ep = ep.id;
        b.innerHTML = `<span class="num">${String(i + 1).padStart(2, '0')}</span>`;
        b.append(ep.title || '（題なし）');
        if (ep.chars != null) {
          const c = document.createElement('span');
          c.className = 'chars';
          c.textContent = fmtChars(ep.chars);
          b.append(c);
        }
        b.addEventListener('click', () => openEpisode(ep.id));
        frag.append(b);
      });
      // 工房で作った本：部の終わりに話を足せる（足したら、その話を開く）
      if (state.book.native) frag.append(addButton('＋ 話を足す', 'episodes', { part: part.id }));
    }
    if (state.book.native) {
      frag.append(addButton('＋ 部を足す', 'parts', {}, 'add-part'));
      // 保管庫へ持って行く形のフォルダを、PC の out の中に書き出す（保管庫には書かない）
      const ex = document.createElement('button');
      ex.type = 'button';
      ex.className = 'add export';
      ex.textContent = '保管庫向けに書き出す';
      const note = document.createElement('p');
      note.className = 'export-note';
      ex.addEventListener('click', async () => {
        ex.disabled = true;
        note.textContent = '書き出しています…';
        try {
          const res = await fetch(`${BASE}/api/export`, { method: 'POST' });
          const j = await res.json();
          if (!res.ok) throw new Error(j.error ?? res.statusText);
          note.textContent = [`PC の次の場所に書き出しました（目次ノートの下書き 1 枚・話 ${j.count} 枚。公開の印は付けていません）：`, j.dir, ...j.notes.map((n) => `注意: ${n}`)].join('\n');
        } catch (e) {
          note.textContent = `書き出せません: ${e.message}`;
        } finally {
          ex.disabled = false;
        }
      });
      frag.append(ex, note);
      appendTrash(frag, false);
    }
    ui.listBody.replaceChildren(frag);
  }

  // ---- 並べ替え・ゴミ箱（工房で作った本） ----

  /** 並べ替え・ゴミ箱・戻す・部を消すの口へ送り、返ってきた本の中身で一覧を描き直す */
  async function postBook(what, body) {
    try {
      const res = await fetch(`${BASE}/api/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      state.book = j.book;
      ui.saveState.textContent = { order: '並びを保存しました', trash: 'ゴミ箱へ移しました（下のゴミ箱から戻せます）', restore: 'ゴミ箱から戻しました', 'remove-part': '空の部を消しました', 'remove-front-page': '注意書きの頁を外しました（原稿は trash に）', 'part-cover': '章扉の出し方を変えました' }[what] ?? '';
    } catch (e) {
      ui.saveState.textContent = `出来ません: ${e.message}`;
    }
    const y = ui.list.scrollTop;
    await showList();
    ui.list.scrollTop = y;
  }

  const smallButton = (label, title, disabled, onClick, cls = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `ro-btn ${cls}`;
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  };

  /** 今の画面の並び（部の見出しと話の行が平たく並んでいる）から、目録の order の形を作る */
  function orderFromRows(box) {
    const order = [];
    for (const x of box.children) {
      if (x.classList.contains('ro-part')) order.push({ part: x.dataset.part, episodes: [] });
      else if (x.classList.contains('ro-ep') && order.length) order[order.length - 1].episodes.push(x.dataset.name);
    }
    return order;
  }

  /** 並べ替えの画面：話は ≡ をつかんで動かす（部をまたいでよい）。部は ▲▼ で前後へ。🗑 で話をゴミ箱へ・空の部を消す */
  function appendReorder(frag) {
    const note = document.createElement('p');
    note.className = 'ro-note';
    note.textContent = '≡ をつかんで上下に動かすと、離した所で並びが変わります（部をまたいでも動きます）。部は ▲▼ で前後へ。🗑 は話をゴミ箱へ（下のゴミ箱から戻せます）。中身の無い部だけ消せます。';
    frag.append(note);
    const box = document.createElement('div');
    box.className = 'reorder';
    const parts = state.book.parts;
    const total = parts.reduce((n, p) => n + p.episodes.length, 0);
    const movePart = (pi, d) => {
      const order = parts.map((p) => ({ part: String(p.id), episodes: p.episodes.map((e) => e.name) }));
      [order[pi], order[pi + d]] = [order[pi + d], order[pi]];
      postBook('order', { order });
    };
    parts.forEach((part, pi) => {
      const h = document.createElement('div');
      h.className = 'ro-part';
      h.dataset.part = String(part.id);
      const name = document.createElement('span');
      name.className = 'ro-name';
      name.textContent = part.title;
      h.append(name);
      if (!part.episodes.length && parts.length > 1) h.append(smallButton('🗑', '中身の無い部を消す', false, () => postBook('remove-part', { part: String(part.id) }), 'ro-trash'));
      h.append(
        smallButton('▲', '部を前へ', pi === 0, () => movePart(pi, -1)),
        smallButton('▼', '部を後ろへ', pi === parts.length - 1, () => movePart(pi, 1)),
      );
      box.append(h);
      part.episodes.forEach((ep, i) => {
        const r = document.createElement('div');
        r.className = 'ro-ep';
        r.dataset.name = ep.name;
        const handle = document.createElement('span');
        handle.className = 'ro-handle';
        handle.textContent = '≡';
        handle.title = 'つかんで動かす';
        handle.addEventListener('pointerdown', (e) => startDrag(e, r, box));
        const t = document.createElement('span');
        t.className = 'ro-title';
        t.innerHTML = `<span class="num">${String(i + 1).padStart(2, '0')}</span>`;
        t.append(ep.title || '（題なし）');
        r.append(handle, t, smallButton('🗑', total <= 1 ? '本の最後の一話は消せません' : 'ゴミ箱へ', total <= 1, () => postBook('trash', { name: ep.name }), 'ro-trash'));
        box.append(r);
      });
    });
    frag.append(box);
  }

  /**
   * 話の行を指（またはマウス）で動かす。HTML の標準のドラッグは iPhone の指で効かないので、pointer の出来事で書く。
   * 動かしている間は行そのものを並びの中で入れ替えて見せ、離した時に並びが変わっていれば保存する
   */
  function startDrag(e, row, box) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const before = JSON.stringify(orderFromRows(box));
    let lastY = e.clientY;
    row.classList.add('dragging');
    document.body.classList.add('ro-dragging');
    const place = () => {
      const rows = [...box.children].filter((x) => x !== row);
      // 指の高さより下に真ん中がある最初の行の前へ。最初の部の見出しより前には入れない
      let target = rows.find((x) => { const r = x.getBoundingClientRect(); return lastY < r.top + r.height / 2; }) ?? null;
      if (target === rows[0]) target = rows[1] ?? null;
      if (target) { if (row.nextElementSibling !== target) box.insertBefore(row, target); }
      else if (box.lastElementChild !== row) box.append(row);
    };
    // 一覧の上下の端に指が来たら、少しずつ送る
    const tick = setInterval(() => {
      const r = ui.list.getBoundingClientRect();
      const edge = 56;
      const d = lastY < r.top + edge ? -10 : lastY > r.bottom - edge ? 10 : 0;
      if (d) { ui.list.scrollTop += d; place(); }
    }, 30);
    const move = (ev) => { lastY = ev.clientY; place(); ev.preventDefault(); };
    const end = () => {
      clearInterval(tick);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      row.classList.remove('dragging');
      document.body.classList.remove('ro-dragging');
      const order = orderFromRows(box);
      if (JSON.stringify(order) !== before) postBook('order', { order });
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  /** ゴミ箱：並びから外した話。戻すと元の部（無くなっていれば最後の部）の終わりへ */
  function appendTrash(frag, open) {
    const trash = state.book.trash ?? [];
    if (!trash.length) return;
    const d = document.createElement('details');
    d.className = 'trash';
    d.open = open;
    const s = document.createElement('summary');
    s.textContent = `ゴミ箱（${trash.length}）`;
    d.append(s);
    for (const t of trash) {
      const r = document.createElement('div');
      r.className = 'ro-ep in-trash';
      const title = document.createElement('span');
      title.className = 'ro-title';
      title.textContent = t.title || '（題なし）';
      r.append(title, smallButton('戻す', 'この話を元の部の終わりへ戻す', false, () => postBook('restore', { name: t.name }), 'ro-restore'));
      d.append(r);
    }
    frag.append(d);
  }

  /** 話・部を足すボタン。足した後の本の中身を受け取り、足した話を開く */
  function addButton(label, what, body, cls = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `add ${cls}`;
    b.textContent = label;
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        const res = await fetch(`${BASE}/api/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error ?? res.statusText);
        state.book = j.book;
        if (j.ep) await openEpisode(j.ep);
        else await showList();
      } catch (e) {
        ui.saveState.textContent = `足せません: ${e.message}`;
        b.disabled = false;
      }
    });
    return b;
  }

  // ---- ルビ ----
  /** 紙面の今の選択（カーソルだけの時も）。ボタンを押して選択が紙面から外れた端末では、最後に紙面にあった物 */
  function currentRange() {
    const sel = getSelection();
    if (sel.rangeCount && ui.paper.contains(sel.anchorNode)) return sel.getRangeAt(0).cloneRange();
    return state.lastRange?.cloneRange() ?? null;
  }

  /** 範囲の端を、段落の中の文字の位置（text ノードと位置）に寄せる。塊（ルビなど）の際なら隣の text ノードへ */
  function textPoint(node, offset, prefer) {
    if (node.nodeType === Node.TEXT_NODE) return { node, offset };
    const before = node.childNodes[offset - 1];
    const after = node.childNodes[offset];
    if (prefer !== 'after' && before?.nodeType === Node.TEXT_NODE) return { node: before, offset: before.data.length };
    if (after?.nodeType === Node.TEXT_NODE) return { node: after, offset: 0 };
    if (before?.nodeType === Node.TEXT_NODE) return { node: before, offset: before.data.length };
    return null;
  }

  /**
   * 何も選んでいない時の親字：カーソルの直前の漢字の連なり（途中・直後ならその連なり全体）。
   * 直前が漢字でなければ直後の連なり。どちらも無ければ、カーソルの位置（空の範囲）。
   * 漢字の決め方は、原稿の「縦棒なしルビ」と同じ（々〆〇ヶヵ を含む）。
   */
  function autoRange(caret) {
    const pt = textPoint(caret.startContainer, caret.startOffset);
    if (!pt) return caret;
    const { node, offset } = pt;
    const s = node.data;
    const han = (i) => i >= 0 && i < s.length && HAN_ONE.test(s[i]);
    let a = offset;
    let b = offset;
    if (han(offset - 1)) { while (han(a - 1)) a--; while (han(b)) b++; }
    else if (han(offset)) { while (han(b)) b++; }
    const r = document.createRange();
    r.setStart(node, a);
    r.setEnd(node, b);
    return r;
  }

  /** 選んだ範囲の色付け（紙面の中身には手を入れない） */
  function markRange(r) {
    if (!window.CSS?.highlights || typeof Highlight === 'undefined') return;
    if (r && !r.collapsed) CSS.highlights.set('kh-ruby', new Highlight(r));
    else CSS.highlights.delete('kh-ruby');
  }

  // ルビの欄を開く・閉じる時に、紙面の位置を保つ（WebKit は焦点が動くたびに contenteditable の紙面を頭の側へ送った）
  const scrollNow = () => ({ left: ui.scroll.scrollLeft, top: ui.scroll.scrollTop });
  function focusRubyText({ left, top }) {
    ui.rubyText.focus({ preventScroll: true });
    ui.scroll.scrollLeft = left;
    ui.scroll.scrollTop = top;
  }

  function openRubyForSelection() {
    if (state.readOnly || !state.ep) return;
    const at = scrollNow(); // 欄へ焦点を移す時に、WebKit が紙面を頭の側へ送るので、元へ戻す
    let range = currentRange();
    if (!range) { flash('ルビを付ける所にカーソルを置いてください'); return; }
    setSelecting(false, false); // 選んだ所はルビの欄へ渡す
    // 隣り合う text ノードを一つにまとめておく（範囲を一字ずつ伸ばすため）。変換中でない時だけ
    const pEl = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement).closest('p');
    if (pEl && !state.composing) pEl.normalize(); // Range は DOM の決まりで位置が付いてくる
    if (range.collapsed) range = autoRange(range);
    const p1 = pEl;
    const p2 = (range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement).closest('p');
    const frag = range.cloneContents();
    const base = frag.textContent;
    if (!p1 || p1 !== p2 || frag.querySelector('[data-raw]') || /[|｜《》\n]/.test(base)) {
      flash('一つの段落の中の、ルビの無い字を選んでください');
      return;
    }
    state.rubyTarget = null;
    state.rubyRange = range;
    ui.rubyBase.value = base;
    ui.rubyBase.readOnly = false; // 誤字ならここで直せる（付ける時に紙面の字も置き換わる）
    ui.rubyText.value = '';
    ui.rubyRemove.hidden = true;
    ui.rubyAdjust.hidden = false;
    ui.rubyOk.textContent = '付ける';
    ui.rubyBox.hidden = false;
    markRange(range);
    focusRubyText(at);
  }

  /** 親字の範囲を一字ずつ動かす。edge: 'start' | 'end'、d: 前(-1)／後ろ(+1) */
  function adjustRange(edge, d) {
    const r = state.rubyRange;
    if (!r) return;
    const s = textPoint(r.startContainer, r.startOffset, 'after');
    const e = textPoint(r.endContainer, r.endOffset);
    if (!s || !e || s.node !== e.node) { flash('ルビの塊をまたいでは動かせません'); return; }
    let a = s.offset;
    let b = e.offset;
    if (edge === 'start') a += d; else b += d;
    if (a < 0 || b > s.node.data.length || a > b) return;
    if (/[\n]/.test(s.node.data.slice(a, b))) return;
    r.setStart(s.node, a);
    r.setEnd(s.node, b);
    ui.rubyBase.value = r.toString();
    markRange(r);
  }

  function openRubyForElement(r) {
    if (state.readOnly) return;
    const at = scrollNow();
    state.rubyTarget = r;
    state.rubyRange = null;
    r.classList.add('sel');
    const rt = r.querySelector('rt');
    ui.rubyBase.value = [...r.childNodes].filter((n) => n !== rt).map((n) => n.textContent).join('');
    ui.rubyBase.readOnly = false;
    ui.rubyText.value = rt?.textContent ?? '';
    ui.rubyRemove.hidden = false;
    ui.rubyAdjust.hidden = true;
    ui.rubyOk.textContent = '直す';
    ui.rubyBox.hidden = false;
    focusRubyText(at);
  }

  function hideRuby() {
    ui.rubyBox.hidden = true;
    for (const el of ui.paper.querySelectorAll('ruby.sel')) el.classList.remove('sel');
    state.rubyTarget = null;
    state.rubyRange = null;
    markRange(null);
  }

  function placeCaretAfter(node) {
    const r = document.createRange();
    r.setStartAfter(node);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }

  /**
   * ルビの欄から紙面へ焦点を戻す。紙面の位置は動かさない。
   * WebKit（iPhone）は contenteditable に focus() すると、カーソルを紙面の頭へ置いてそこまで送るので、
   * ルビを付けた後に話の頭の側へ飛んでいた（欄を隠す・紙面の中身を差し替える時にも送られる）。
   * 紙面の位置は、付ける・直す・外すを始める前に取った値（at）へ戻す。カーソルは node の直後（node が無ければ、欄を開く前の位置）へ
   */

  function returnToPaper(node, { left, top } = scrollNow()) {
    const put = () => {
      if (node) placeCaretAfter(node);
      else if (state.lastRange && ui.paper.contains(state.lastRange.startContainer)) {
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(state.lastRange);
      }
    };
    put();
    ui.paper.focus({ preventScroll: true });
    put(); // focus で動いた時のため、もう一度
    ui.scroll.scrollLeft = left;
    ui.scroll.scrollTop = top;
    requestAnimationFrame(keepCaretInView); // 付けた所が見えていなければ、そこへだけ寄せる
  }

  function applyRuby() {
    const at = scrollNow();
    const base = ui.rubyBase.value;
    const rt = ui.rubyText.value.trim();
    if (!rt || /[《》\n]/.test(rt)) { flash('読みを入れてください（《》は使えません）'); return; }
    if (!base) { flash('親字を入れてください'); return; }
    if (/[|｜《》\n]/.test(base)) { flash('親字に使えない字があります'); return; }
    let node;
    if (state.rubyTarget) {
      const old = state.rubyTarget;
      // 縦棒の無いルビは、親字が漢字だけのままで、前の字が漢字でない時だけ、縦棒なしのまま残す
      const prev = old.previousSibling?.nodeType === Node.TEXT_NODE ? old.previousSibling.data.slice(-1) : '';
      const keepBare = old.dataset.bar === '' && isAll(HAN_ONE, base) && !HAN_ONE.test(prev);
      node = makeRuby(base, rt, keepBare ? '' : (old.dataset.bar || state.bar));
      old.replaceWith(node);
    } else if (state.rubyRange) {
      // 親字の欄を書き換えていれば、紙面の字もその字に置き換わる（範囲が空なら、カーソルの位置に入る）
      node = makeRuby(base, rt, state.bar);
      const r = state.rubyRange;
      const p = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).closest('p');
      r.deleteContents();
      r.insertNode(node);
      p?.normalize();
      // 前後に空の text ノードが残らないように
      for (const n of [node.previousSibling, node.nextSibling]) if (n?.nodeType === Node.TEXT_NODE && !n.data) n.remove();
    }
    hideRuby();
    if (node) returnToPaper(node, at);
    dirty();
    drawMarksSoon();
  }

  // ---- 縦中横・傍点・ダッシュ ----
  // 選んだ字を一つの塊にして見せ（縦中横は一升に、傍点は点を付けて）、後ろに注記を置く（保存すると注記の字のまま原稿に入る）
  //   縦中横：［＃「…」は縦中横］（1〜4 字）／傍点：［＃「…」に傍点］（一行の字数まで）
  //   傍線：［＃「…」に傍線］（一行の字数まで）
  const applyTcy = () => applyMark('tcy');
  const applyBouten = () => applyMark('bt');
  const MARK_KINDS = {
    tcy: { name: '縦中横', make: makeTcy, note: (t) => `［＃「${t}」は縦中横］` },
    bt: { name: '傍点', make: makeBouten, note: (t) => `［＃「${t}」に傍点］` },
    bl: { name: '傍線', make: makeBousen, note: (t) => `［＃「${t}」に傍線］` },
  };
  function applyMark(kind) {
    if (state.readOnly || !state.ep) return;
    const K = MARK_KINDS[kind];
    const name = K.name;
    const at = scrollNow();
    const range = currentRange();
    if (!range || range.collapsed) { flash(`${name}にする字を選んでください`); return; }
    const p1 = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement).closest('p');
    const p2 = (range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement).closest('p');
    const frag = range.cloneContents();
    const text = frag.textContent.replace(/​/g, '');
    // 折れ目の印（kh-brk）は字を持たないので、またいでよい
    if (!p1 || p1 !== p2 || frag.querySelector('[data-raw]:not(.kh-brk)') || /[「」［］＃\n]/.test(text) || !text) {
      flash('一つの段落の中の、ルビや注記の無い字を選んでください');
      return;
    }
    const max = kind === 'tcy' ? 4 : state.book.layout.charsPerLine;
    if ([...text].length > max) { flash(`${name}は ${max} 字までにしてください`); return; }
    const c = K.make(text);
    const note = document.createElement('span');
    note.className = 'note';
    note.contentEditable = 'false';
    note.dataset.raw = K.note(text);
    note.textContent = note.dataset.raw;
    range.deleteContents();
    range.insertNode(note);
    range.insertNode(c);
    p1.normalize();
    for (const n of [c.previousSibling, note.nextSibling]) if (n?.nodeType === Node.TEXT_NODE && !n.data) n.remove();
    setSelecting(false, false); // 付けたら選ぶは終わり（カーソルは注記の後ろへ）
    returnToPaper(note, at);
    dirty();
    drawMarksSoon();
  }

  // 太字・斜体：選んだ字を **…**・*…* で包む。紙面は開いた時と同じ形（記号の印＋<strong>/<em>＋記号の印）にする
  function applyEmph(stars) {
    if (state.readOnly || !state.ep) return;
    const name = stars === '**' ? '太字' : '斜体';
    const at = scrollNow();
    const range = currentRange();
    if (!range || range.collapsed) { flash(`${name}にする字を選んでください`); return; }
    const elOf = (n) => (n.nodeType === 1 ? n : n.parentElement);
    const p1 = elOf(range.startContainer).closest('p');
    const p2 = elOf(range.endContainer).closest('p');
    const frag = range.cloneContents();
    const text = frag.textContent.replace(/​/g, '');
    if (!p1 || p1 !== p2 || frag.querySelector('[data-raw]:not(.kh-brk)') || /[*\n]/.test(text) || !text.trim()) {
      flash('一つの段落の中の、ルビや注記の無い字を選んでください');
      return;
    }
    // 太字・斜体の中へは重ねない（原稿の記号が入れ子になり、巻物で読み戻せなくなる）
    if (elOf(range.startContainer).closest('em, strong') || elOf(range.endContainer).closest('em, strong')) {
      flash('太字・斜体の所には重ねられません');
      return;
    }
    // 内側の端が空白だと太字・斜体にならないので、端の空白は選びから外す
    if (/^[\s　]|[\s　]$/.test(text)) { flash('前後の空白を外して選んでください'); return; }
    const el = document.createElement(stars === '**' ? 'strong' : 'em');
    el.append(text);
    const open = makeMark(stars);
    const close = makeMark(stars);
    range.deleteContents();
    range.insertNode(close);
    range.insertNode(el);
    range.insertNode(open);
    p1.normalize();
    for (const n of [open.previousSibling, close.nextSibling]) if (n?.nodeType === Node.TEXT_NODE && !n.data) n.remove();
    setSelecting(false, false);
    returnToPaper(close, at);
    dirty();
    drawMarksSoon();
  }

  // ダッシュ：カーソルの位置に ——（U+2014 を二つ）。選んでいれば置き換える。打つのと同じ扱いで、取り消しも効く
  function insertDash() {
    if (state.readOnly || !state.ep) return;
    const range = currentRange();
    if (!range) { flash('ダッシュを入れる所にカーソルを置いてください'); return; }
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand('insertText', false, '——');
  }

  function removeRuby() {
    const r = state.rubyTarget;
    if (!r) return;
    const at = scrollNow();
    const base = ui.rubyBase.value;
    const t = document.createTextNode(base);
    r.replaceWith(t);
    hideRuby();
    returnToPaper(t, at);
    dirty();
    drawMarksSoon();
  }

  // ---- 挿絵 ----
  // 本の images/ の絵を選び、カーソルの居る段落の次の行に、注記だけの一行 ［＃説明（ファイル名、横W×縦H）入る］ を足す。
  // 足した行は他の絵の注記と同じく札で見え、保存すると注記の字のまま原稿に入る
  const imgUrl = (name) => `${BASE}/img/${encodeURIComponent(name)}`;
  const stemOf = (name) => name.replace(/\.[^.]+$/, '');
  // 注記の形を壊す字（、（）［］＃《》｜ と改行）は説明から外す
  const cleanDesc = (s) => String(s ?? '').replace(/[、（）()［］＃《》|｜\r\n\u200b]/g, '').trim();

  /** 差し込む先の段落：カーソルの居る段落、無ければ見えている最初の段落 */
  function figAnchorNow() {
    const range = currentRange();
    if (range) {
      const n = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      const p = n?.closest('p');
      if (p && p.parentElement === ui.paper) return p;
    }
    if (state.currentP?.isConnected && state.currentP.parentElement === ui.paper) return state.currentP;
    const box = ui.scroll.getBoundingClientRect();
    // 縦書きで左へ流れるので、左端が画面の右端より左に来る最初の段落が、見えている頭
    return [...ui.paper.children].find((x) => x.tagName === 'P' && x.getBoundingClientRect().left < box.right) ?? null;
  }

  function figMessage(msg) { ui.figMsg.textContent = msg ?? ''; }

  function drawFigList() {
    for (const el of ui.figList.querySelectorAll('button.fig-item')) el.remove();
    for (const img of state.figImages) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fig-item';
      b.dataset.name = img.name;
      b.title = img.width && img.height ? `${img.name}（${img.width}×${img.height}）` : img.name;
      const im = document.createElement('img');
      im.src = imgUrl(img.name);
      im.alt = '';
      im.loading = 'lazy';
      im.decoding = 'async';
      const cap = document.createElement('span');
      cap.textContent = img.name;
      b.append(im, cap);
      ui.figList.append(b);
    }
  }

  function chooseFig(name) {
    const img = state.figImages.find((x) => x.name === name);
    state.figChosen = img ?? null;
    for (const el of ui.figList.querySelectorAll('button.fig-item')) el.classList.toggle('sel', el.dataset.name === name);
    ui.figPick.hidden = !img;
    ui.figOk.disabled = !img;
    if (!img) return;
    ui.figName.textContent = img.width && img.height ? `${img.name}（横${img.width}×縦${img.height}）` : img.name;
    ui.figDesc.value = cleanDesc(stemOf(img.name));
    ui.figList.querySelector('button.fig-item.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  async function loadFigs(select = null) {
    figMessage('読み込み中…');
    try {
      const j = await fetch(`${BASE}/api/pictures`).then((r) => r.json());
      if (j.error) throw new Error(j.error);
      state.figImages = j.images ?? [];
      figMessage(state.figImages.length ? '' : 'まだ絵がありません');
    } catch (e) {
      figMessage(`絵の一覧が読めません: ${e.message}`);
    }
    drawFigList();
    chooseFig(select ?? state.figChosen?.name ?? null);
  }

  function openFig() {
    if (state.readOnly || !state.ep) return;
    hideRuby();
    state.figAnchor = figAnchorNow();
    // 差し込む先の段落に、欄を開いている間だけ印を付ける
    for (const x of ui.paper.querySelectorAll('p.fig-at')) x.classList.remove('fig-at');
    state.figAnchor?.classList.add('fig-at');
    ui.figBox.hidden = false;
    loadFigs();
  }

  function hideFig() {
    ui.figBox.hidden = true;
    for (const x of ui.paper.querySelectorAll('p.fig-at')) x.classList.remove('fig-at');
    state.figAnchor = null;
  }

  async function addFigFile(file) {
    if (!file) return;
    figMessage('送っています…');
    try {
      const res = await fetch(`${BASE}/api/images?name=${encodeURIComponent(file.name || 'image')}`, { method: 'POST', body: file });
      const j = await res.json();
      if (!res.ok || !j.ok) throw new Error(j.error ?? res.statusText);
      state.figImages = j.pictures?.images ?? [...state.figImages, j.image];
      figMessage(`足しました: ${j.image.name}`);
      drawFigList();
      chooseFig(j.image.name);
    } catch (e) {
      figMessage(`足せません: ${e.message}`);
    }
  }

  function insertFig() {
    const img = state.figChosen;
    if (!img || state.readOnly || !state.ep) return;
    if (state.composing) return; // 変換中は何もしない
    if (/[、（）［］\n]/.test(img.name)) { figMessage('この名前の絵は注記に書けません（、（）［］ を外した名前で足し直してください）'); return; }
    const desc = cleanDesc(ui.figDesc.value) || cleanDesc(stemOf(img.name));
    const size = img.width && img.height ? `、横${img.width}×縦${img.height}` : '';
    const note = `［＃${desc}（${img.name}${size}）入る］`;
    const at = scrollNow();
    const anchor = state.figAnchor?.isConnected && state.figAnchor.parentElement === ui.paper ? state.figAnchor : figAnchorNow();
    const p = document.createElement('p');
    // 前の空行は、原稿でいちばん多い段落の間に合わせる（後ろの段落の空行はそのまま）
    p.dataset.pre = JSON.stringify(state.defaultPre ?? ['']);
    p.append(renderLine(note));
    if (anchor && !lineOf(anchor).trim()) {
      // 空の段落（本文が空の話に置く詰め物・Enter だけの行）は、その段落を絵の行に替える（前の空行はその段落のまま）
      if (anchor.dataset.pre != null) p.dataset.pre = anchor.dataset.pre;
      anchor.replaceWith(p);
    } else if (anchor) anchor.after(p);
    else ui.paper.append(p);
    hideFig();
    state.currentP = p;
    returnToPaper(p.lastChild, at);
    flash('挿絵の注記を足しました');
    dirty();
    drawMarksSoon();
  }

  let flashTimer = null;
  function flash(msg) {
    ui.saveState.textContent = msg;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { if (ui.saveState.textContent === msg) ui.saveState.textContent = ''; }, 2500);
  }

  // ---- 段落を離れたら、打ち込まれた記法（|漢字《かんじ》・！？ など）を塊に直す ----
  const RAW_HINT = /《|[！？!?]{2}|［＃|\*/;
  function settleParagraph(p) {
    if (!p || !p.isConnected || state.composing) return;
    let hasRawText = false;
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) if (!n.parentElement.closest('[data-raw]') && RAW_HINT.test(n.data)) { hasRawText = true; break; }
    // 斜体・太字の印が絡む段落は、片方の印を消した時に外れるよう、離れるたびに組み直す
    if (!hasRawText && !p.querySelector('.mk, em, strong, i, b')) return;
    p.replaceChildren(renderLine(lineOf(p)));
  }

  // ---- 出来事 ----
  ui.paper.addEventListener('compositionstart', () => { state.composing = true; clearTimeout(state.timer); });
  ui.paper.addEventListener('compositionend', () => { state.composing = false; dirty(); drawMarksSoon(); });
  ui.paper.addEventListener('input', (e) => {
    requestAnimationFrame(keepCaretInView); // 見えている間は何もしない
    if (e.isComposing || state.composing) { drawMarksSoon(); return; }
    dirty();
    drawMarksSoon();
  });
  ui.paper.addEventListener('beforeinput', (e) => {
    // 太字などの書式は原稿に無いので受け付けない
    if (e.inputType.startsWith('format')) e.preventDefault();
  });
  ui.paper.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
    document.execCommand('insertText', false, text);
  });
  ui.paper.addEventListener('click', (e) => {
    const r = e.target.closest?.('ruby');
    if (r && ui.paper.contains(r)) { e.preventDefault(); openRubyForElement(r); }
  });
  document.addEventListener('selectionchange', () => {
    const sel = getSelection();
    if (!sel.rangeCount || !ui.paper.contains(sel.anchorNode)) return;
    state.lastRange = sel.getRangeAt(0).cloneRange();
    // 向きつきで覚える（選ぶの段で伸び縮みさせる時、動かすのは focus の側）
    state.lastSel = { anchorNode: sel.anchorNode, anchorOffset: sel.anchorOffset, focusNode: sel.focusNode, focusOffset: sel.focusOffset };
    const node = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const p = node.closest('p');
    if (p !== state.currentP) {
      const prev = state.currentP;
      state.currentP = p;
      settleParagraph(prev);
    }
    requestAnimationFrame(showPos);
  });
  // ボタンを押しても紙面の選択が消えないように
  for (const b of [ui.rubyBtn, ui.tcyBtn, ui.btBtn, ui.blBtn, ui.boldBtn, ui.italicBtn, ui.dashBtn, ui.zoomIn, ui.zoomOut]) b.addEventListener('mousedown', (e) => e.preventDefault());

  // ---- カーソルと選ぶ（縦式の帯と同じ形） ----
  // 選ぶでない時：矢印でカーソルが動く。選ぶの時：押した時の所を起点に、矢印で選んだ所の終わりが動く。
  // 縦書きなので ▼▲ は行の中で一字ずつ、◀▶ は隣の行へ（左が次の行）。動かすのはブラウザの Selection.modify
  const MOVES = { down: ['forward', 'character'], up: ['backward', 'character'], left: ['forward', 'line'], right: ['backward', 'line'] };
  /** 紙面の選択を取り戻す（ボタンで紙面から外れた端末では、最後に紙面にあった物を向きごと戻す） */
  function paperSelection() {
    const sel = getSelection();
    if (sel.rangeCount && ui.paper.contains(sel.anchorNode)) return sel;
    const s = state.lastSel;
    if (!s || !ui.paper.contains(s.anchorNode) || !ui.paper.contains(s.focusNode)) return null;
    sel.setBaseAndExtent(s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset);
    return sel;
  }
  /** 選ぶの入り切り。切る時は、選んだ所を終わりの側のカーソルに戻す（collapse=false なら選んだまま。ルビなどへ渡す時） */
  function setSelecting(on, collapse = true) {
    state.selecting = on;
    ui.selBtn.classList.toggle('on', on);
    ui.selBtn.setAttribute('aria-pressed', String(on));
    if (!on && collapse) {
      const sel = paperSelection();
      if (sel && !sel.isCollapsed) sel.collapse(sel.focusNode, sel.focusOffset);
    }
  }
  function moveCaret(dir) {
    if (!state.ep || state.book?.yoko || state.composing) return;
    const sel = paperSelection();
    if (!sel) { flash('紙面にカーソルを置いてください'); return; }
    if (!state.readOnly && document.activeElement !== ui.paper) ui.paper.focus({ preventScroll: true });
    const [d, g] = MOVES[dir];
    sel.modify(state.selecting ? 'extend' : 'move', d, g);
    requestAnimationFrame(keepCaretInView);
  }
  ui.selBtn.addEventListener('mousedown', (e) => e.preventDefault());
  ui.selBtn.addEventListener('click', () => {
    if (!state.selecting && !paperSelection()) { flash('紙面にカーソルを置いてから選んでください'); return; }
    setSelecting(!state.selecting);
  });
  for (const b of document.querySelectorAll('#keys [data-move]')) {
    b.addEventListener('mousedown', (e) => e.preventDefault()); // 紙面のカーソルとキーボードを残す
    b.addEventListener('click', () => moveCaret(b.dataset.move));
  }
  ui.rubyBtn.addEventListener('click', openRubyForSelection);
  ui.tcyBtn.addEventListener('click', applyTcy);
  ui.btBtn.addEventListener('click', applyBouten);
  ui.blBtn.addEventListener('click', () => applyMark('bl'));
  ui.boldBtn.addEventListener('click', () => applyEmph('**'));
  ui.italicBtn.addEventListener('click', () => applyEmph('*'));
  // 横書きの本の欄：横書きの記法の飾り（edit-marks.js）。本を開いた時に一度並べる
  let yokoDecoBuilt = false;
  function showDeco(on) {
    const yoko = !!state.book?.yoko;
    $('deco').hidden = !on;
    $('deco-tate').hidden = yoko;
    $('deco-yoko').hidden = !yoko;
    if (on && yoko && !yokoDecoBuilt && window.KhMarks) {
      window.KhMarks.buildButtons($('deco-yoko'), true, () => ui.yokoEd, flash);
      yokoDecoBuilt = true;
    }
  }
  ui.dashBtn.addEventListener('click', () => {
    if (!state.book?.yoko) return insertDash();
    // 横書きの欄：カーソルの位置にダッシュ二つ
    const ed = ui.yokoEd;
    const a = ed.selectionStart;
    ed.setRangeText('——', a, ed.selectionEnd, 'end');
    ed.focus();
    dirty();
  });
  ui.figBtn.addEventListener('mousedown', (e) => e.preventDefault()); // 紙面のカーソルを残す
  ui.figBtn.addEventListener('click', () => { if (ui.figBox.hidden) openFig(); else hideFig(); });
  ui.figList.addEventListener('click', (e) => {
    const b = e.target.closest('button.fig-item');
    if (b) chooseFig(b.dataset.name);
  });
  ui.figFile.addEventListener('change', async () => {
    const f = ui.figFile.files?.[0];
    ui.figFile.value = ''; // 同じ絵をもう一度選んでも change が来るように
    await addFigFile(f);
  });
  ui.figOk.addEventListener('click', insertFig);
  ui.figCancel.addEventListener('click', () => { const at = scrollNow(); hideFig(); returnToPaper(null, at); });
  {
    // 説明の欄の Enter で「差し込む」。変換を確定する Enter では差し込まない（ルビの欄と同じ見分け方）
    let descComposing = false;
    let descEndAt = 0;
    ui.figDesc.addEventListener('compositionstart', () => { descComposing = true; });
    ui.figDesc.addEventListener('compositionend', () => { descComposing = false; descEndAt = performance.now(); });
    ui.figDesc.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (e.isComposing || descComposing || e.keyCode === 229 || performance.now() - descEndAt < 80) return;
        e.preventDefault();
        insertFig();
      }
    });
  }
  ui.figBox.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideFig(); });
  ui.rubyOk.addEventListener('click', applyRuby);
  ui.rubyRemove.addEventListener('click', removeRuby);
  ui.rubyCancel.addEventListener('click', () => { const at = scrollNow(); hideRuby(); returnToPaper(null, at); });
  // 読みの欄の Enter で「付ける」。変換を確定する Enter では付けない。
  // Safari は確定の Enter の前に compositionend を出すので、isComposing だけでなく keyCode 229 と直後の時刻でも見分ける
  let inputComposing = false;
  let compositionEndAt = 0;
  for (const el of [ui.rubyText, ui.rubyBase]) {
    el.addEventListener('compositionstart', () => { inputComposing = true; });
    el.addEventListener('compositionend', () => { inputComposing = false; compositionEndAt = performance.now(); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (e.isComposing || inputComposing || e.keyCode === 229 || performance.now() - compositionEndAt < 80) return;
        e.preventDefault();
        applyRuby();
      }
      if (e.key === 'Escape') hideRuby();
    });
  }
  ui.rubyAdjust.addEventListener('mousedown', (e) => e.preventDefault()); // 読みの欄からキーボードを外さない
  ui.rubyAdjust.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-edge]');
    if (b) adjustRange(b.dataset.edge, Number(b.dataset.d));
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r' && state.ep && !ui.scroll.hidden) {
      e.preventDefault(); // 再読み込みの代わりにルビ
      openRubyForSelection();
    }
  });
  ui.toList.addEventListener('click', showList);
  ui.epPrev.addEventListener('click', () => openNeighbor(-1));
  ui.epNext.addEventListener('click', () => openNeighbor(1));
  ui.toSpread.addEventListener('click', goToSpread);
  const setZoom = (z) => {
    state.zoom = Math.round(Math.max(0.5, Math.min(2, z)) * 10) / 10;
    localStorage.setItem('kumihan.maki.zoom', String(state.zoom));
    fit();
  };
  ui.zoomIn.addEventListener('click', () => setZoom(state.zoom + 0.1));
  ui.zoomOut.addEventListener('click', () => setZoom(state.zoom - 0.1));
  // 字の大きさは、開いた時・「小」「大」・縦横の回転の時だけ決める。
  // 画面の高さの通知（キーボードの出入り）では決め直さない。高さが縮んだ間は紙面を指でずらして届く。
  let lastOrient = orient();
  const onOrient = () => {
    if (!state.ep || orient() === lastOrient) return;
    lastOrient = orient();
    setTimeout(fit, 300); // 回転の後、高さが落ち着いてから
  };
  screen.orientation?.addEventListener?.('change', onOrient);
  addEventListener('orientationchange', onOrient);
  let resizeTimer = null;
  const onViewport = () => {
    if (!state.ep) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { drawMarks(); keepCaretInView(); }, 150);
  };
  addEventListener('resize', onViewport);
  window.visualViewport?.addEventListener('resize', onViewport);

  /**
   * iOS：キーボードが出ても画面の高さ（レイアウトの側）は変わらず、見えている範囲（visual viewport）だけが縮む。
   * その時だけ、画面全体（題の帯・紙面・下の帯）を見えている範囲に合わせて置き直し、下の帯をキーボードのすぐ上へ付ける。
   * Android の Chrome はキーボードで画面の高さそのものが縮む（resizes-content）ので、見えている範囲と画面の高さが同じになり、ここは何もしない。
   * 指で拡大している時（scale ≠ 1）も何もしない。
   */
  let vvFrame = 0;
  function fitToVisual() {
    vvFrame = 0;
    const vv = window.visualViewport;
    if (!vv) return;
    const covered = innerHeight - vv.height; // キーボードなどで隠れている高さ
    const root = document.documentElement.style;
    if (Math.abs(vv.scale - 1) < 0.01 && covered > 40) {
      root.setProperty('--app-h', `${vv.height}px`);
      root.setProperty('--app-top', `${vv.offsetTop}px`);
      document.body.classList.add('vv-fit');
    } else if (document.body.classList.contains('vv-fit')) {
      document.body.classList.remove('vv-fit');
      root.removeProperty('--app-h');
      root.removeProperty('--app-top');
    }
  }
  const fitToVisualSoon = () => { if (!vvFrame) vvFrame = requestAnimationFrame(() => { fitToVisual(); onViewport(); }); };
  window.visualViewport?.addEventListener('resize', fitToVisualSoon);
  window.visualViewport?.addEventListener('scroll', fitToVisualSoon);
  // iOS は見えている範囲を合わせる時に文書ごと送ることがあるので、送られたら置き直す
  addEventListener('scroll', () => { if (document.body.classList.contains('vv-fit') && scrollY) fitToVisualSoon(); });

  /**
   * カーソルのある所が、紙面の見えている範囲（キーボードを除く）から外れていたら、見える所へ寄せる。
   * 外れている時だけ動かすので、見えている間は打っても紙面は動かない。
   */
  function keepCaretInView() {
    const rect = caretRect();
    if (!rect || rect.top == null) return;
    const box = ui.scroll.getBoundingClientRect();
    const vv = window.visualViewport;
    const bottom = Math.min(box.bottom, vv ? vv.offsetTop + vv.height : box.bottom);
    const margin = state.fs * 1.5;
    if (rect.bottom > bottom - margin / 3) ui.scroll.scrollTop += rect.bottom - bottom + margin;
    else if (rect.top < box.top + margin / 3) ui.scroll.scrollTop -= box.top - rect.top + margin;
    if (rect.left < box.left) ui.scroll.scrollLeft -= box.left - rect.left + state.pitch;
    else if (rect.right > box.right) ui.scroll.scrollLeft += rect.right - box.right + state.pitch;
  }
  // トップ（本の一覧）へ戻る前に、打ちかけを保存しておく
  $('to-top').addEventListener('click', async (e) => {
    e.preventDefault();
    if (state.ep) { await saveHead(true); await save(); }
    location.href = '/';
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { saveHead(); save(); } });
  addEventListener('pagehide', () => { saveHead(); save(); });

  // 話の頭の題の行：改行は入れさせない。手を止めて一拍か、行を出た時に保存（変換中は保存しない）
  ui.epHead.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ui.epHead.blur(); }
  });
  ui.epHead.addEventListener('beforeinput', (e) => {
    if (e.inputType.startsWith('format') || e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') e.preventDefault();
  });
  ui.epHead.addEventListener('paste', (e) => {
    e.preventDefault();
    document.execCommand('insertText', false, cleanTitle(e.clipboardData?.getData('text/plain')));
  });
  ui.epHead.addEventListener('compositionstart', () => { headComposing = true; clearTimeout(headTimer); });
  ui.epHead.addEventListener('compositionend', () => { headComposing = false; headTimer = setTimeout(saveHead, SAVE_DELAY); });
  ui.epHead.addEventListener('input', (e) => {
    clearTimeout(headTimer);
    drawMarksSoon(); // 題が折れて幅が変わると、紙面の線の位置も動く
    if (e.isComposing || headComposing) return;
    ui.saveState.textContent = '入力中…';
    headTimer = setTimeout(saveHead, SAVE_DELAY);
  });
  ui.epHead.addEventListener('blur', () => saveHead(true));

  // ---- 横書きの対談の本：話者の名前を新しい行の頭に入れる ----
  const spUi = { btn: $('sp-btn'), box: $('sp-box'), list: $('sp-list'), bold: $('sp-bold') };
  /** 今の話の書き方に合わせる：「**名前**」の行が多ければ太字の形、そうでなければ鍵括弧の形 */
  function guessBoldStyle() {
    const t = ui.yokoEd.value;
    const names = (state.book.speakers ?? []).map((s) => s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!names.length) return true;
    const alt = names.join('|');
    const bold = (t.match(new RegExp(`^\\*\\*(?:${alt})(?:［[^］]*］)?\\*\\*`, 'gm')) ?? []).length;
    const bracket = (t.match(new RegExp(`^(?:${alt})(?:［[^］]*］)?[「（『]`, 'gm')) ?? []).length;
    return bold >= bracket;
  }
  function insertSpeaker(name) {
    const ed = ui.yokoEd;
    const t = ed.value;
    const at = ed.selectionStart;
    // 行の始まり（一番頭に居る時は 0。lastIndexOf に負の位置を渡すと頭の改行を拾ってしまう）
    const ls = at > 0 ? t.lastIndexOf('\n', at - 1) + 1 : 0;
    let le = t.indexOf('\n', at);
    if (le < 0) le = t.length;
    const head = spUi.bold.checked ? `**${name}**　` : `${name}「`;
    const tail = spUi.bold.checked ? '' : '」';
    // 今の行が空ならそこへ。字があれば、行の終わりの後ろに空行を挟んで新しい行
    const empty = !t.slice(ls, le).trim();
    const pos = empty ? ls : le;
    const lead = empty ? '' : '\n\n';
    ed.setRangeText(lead + head + tail, pos, le, 'end');
    const caret = pos + lead.length + head.length;
    ed.setSelectionRange(caret, caret);
    ed.focus();
    hideSpeakers();
    dirty();
  }
  function showSpeakers() {
    spUi.bold.checked = guessBoldStyle();
    spUi.list.replaceChildren(...(state.book.speakers ?? []).map((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = s.name;
      b.className = `sp-${s.side}`;
      b.addEventListener('mousedown', (e) => e.preventDefault()); // 欄のカーソルを残す
      b.addEventListener('click', () => insertSpeaker(s.name));
      return b;
    }));
    spUi.box.hidden = false;
  }
  const hideSpeakers = () => { spUi.box.hidden = true; };
  spUi.btn.addEventListener('mousedown', (e) => e.preventDefault());
  spUi.btn.addEventListener('click', () => (spUi.box.hidden ? showSpeakers() : hideSpeakers()));
  $('sp-close').addEventListener('click', hideSpeakers);

  // 横書きの本の欄：打つたびに保存の待ちへ（日本語の変換中は待たない）
  ui.yokoEd.addEventListener('compositionstart', () => { state.composing = true; clearTimeout(state.timer); });
  ui.yokoEd.addEventListener('compositionend', () => { state.composing = false; dirty(); });
  ui.yokoEd.addEventListener('input', (e) => { if (!e.isComposing && !state.composing) dirty(); });

  async function boot() {
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* 無い時はそのまま */ }
    state.book = await fetch(`${BASE}/api/book`).then((r) => r.json());
    if (state.book.error) throw new Error(state.book.error);
    if (state.book.yoko) document.body.classList.add('yoko');
    // 話者の名簿のある横書きの本だけ「話者」ボタン
    spUi.btn.hidden = !(state.book.yoko && state.book.speakers?.length);
    // 住所 #ep=<話id>&line=<原稿の行>（見開きの「巻物で開く」から）
    const q = new URLSearchParams(location.hash.slice(1));
    const line = q.has('line') ? Number(q.get('line')) : null;
    if (q.get('ep')) await openEpisode(q.get('ep'), Number.isFinite(line) ? line : null);
    else await showList();
    state.ready = true;
  }
  boot().catch((e) => { ui.saveState.textContent = `起動できません: ${e.message}`; console.error(e); });
})();
