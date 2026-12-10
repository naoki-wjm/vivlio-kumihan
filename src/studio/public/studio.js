// 組版の画面。Vivliostyle の CoreViewer で一編を組み、段落をクリックすると原稿が開く。
// 手を止めると写しへ保存し、その編だけ組み直して、行の数字を出す。
(() => {
  'use strict';
  const V = window.Vivliostyle;
  const $ = (id) => document.getElementById(id);
  // 本の住所の頭（/b/<本のフォルダ名>）。この本の原稿・紙面・数字は、みなこの下にある
  const BASE = (location.pathname.match(/^\/b\/[^/]+/) ?? [''])[0];
  const ui = {
    part: $('part'), prev: $('prev'), next: $('next'), pageinfo: $('pageinfo'), status: $('status'), delay: $('delay'),
    head: $('para-head'), editor: $('editor'), revert: $('revert'), saveState: $('save-state'), toMaki: $('to-maki'), panelClose: $('panel-close'), warn: $('warn'),
    nLines: $('n-lines'), nLast: $('n-last'), nRoom: $('n-room'), nEp: $('n-ep'), nPages: $('n-pages'), nEnd: $('n-end'), nDelta: $('n-delta'), nTime: $('n-time'),
  };

  // 画面に Vivliostyle の表示用 CSS を入れる
  const st = document.createElement('style');
  st.textContent = `${V.VivliostyleViewportCss}\n${V.VivliostyleViewportScreenCss}`;
  document.head.append(st);

  const state = {
    book: null,
    partIndex: 0,
    starts: [], // 編ごとの開始頁（章扉の頁番号）
    counts: [], // 編ごとの頁数（章扉を含む）
    frontCount: 0,
    epage: 0, // 今見ている頁（編の中の 0 始まり）
    showSeq: 0, // 編を組む頼みの通し番号（古い頼みの結果を捨てるため）
    bootPick: null, // 起動の途中で選ばれた編（起動が済んでから開く）
    sel: null, // { ep, start, end, opened, saved, title }
    baseline: null, // 段落を開いた時の数字
    busy: false,
    pending: false,
    timer: null,
    composing: false,
    stats: null,
    lastTiming: null,
  };
  window.__studio = state; // 機械で確かめる時の覗き口

  // WebKit（iPhone・iPad の全ブラウザと Mac の Safari）はルビの組み方が Chrome（紙の組み）と違うので、合わせる CSS を足す
  // （中身と理由は src/layout.js の screenWebkitCss）。
  // iOS では Chrome も中身は WebKit で、navigator.vendor は Apple になる
  const IS_WEBKIT = navigator.vendor === 'Apple Computer, Inc.' || /iP(hone|ad|od)/.test(navigator.userAgent);
  state.isWebkit = IS_WEBKIT;

  ui.delay.value = localStorage.getItem('kumihan.delay') ?? ui.delay.value;
  ui.delay.addEventListener('change', () => localStorage.setItem('kumihan.delay', ui.delay.value));

  // 表示の設定は loadDocument のたびにも渡す（渡さないと既定値に戻る）。
  // fitToScreen は見開きの高さを大きく見積もってはみ出したので、拡大率は自分で計算する
  const VIEW_OPTS = { renderAllPages: true, pageViewMode: 'spread', fitToScreen: false, autoResize: true, zoom: 1 };
  function fitZoom() {
    if (!state.book) return 1;
    const mmPx = 96 / 25.4;
    const pw = state.book.layout.pageWidthMm * mmPx;
    const ph = state.book.layout.pageHeightMm * mmPx;
    const box = $('viewer').getBoundingClientRect();
    return Math.max(0.2, Math.min((box.width - 24) / (pw * 2), (box.height - 16) / ph));
  }
  // ---- 画面の形：wide（PC。今まで通り左右割り）／narrow（縦に持ったスマホ。上下割り）／low（横に持ったスマホ。欄は押した時だけ） ----
  // 端末の名前では決めず、画面の寸法と向きで決める。高さはキーボードで縮むので、向きごとに一番大きく見えた値を使う
  const orient = () => {
    const t = screen.orientation?.type;
    if (t) return t.startsWith('landscape') ? 'land' : 'port';
    return Math.abs(window.orientation ?? 0) === 90 ? 'land' : 'port';
  };
  const tallest = {};
  function layoutMode() {
    const o = orient();
    tallest[o] = Math.max(tallest[o] ?? 0, innerHeight);
    const h = tallest[o];
    if (innerWidth <= 700 && h > innerWidth) return 'narrow';
    if (h <= 500 && innerWidth > h) return 'low';
    return 'wide';
  }
  state.mode = null;
  function applyLayout() {
    const mode = layoutMode();
    if (mode !== state.mode) {
      document.body.classList.remove('wide', 'narrow', 'low', 'panel-open', 'panel-left', 'panel-right');
      document.body.classList.add(mode);
      state.mode = mode;
    }
    if (mode === 'narrow' && state.book) {
      // 見開き二頁が画面の幅いっぱいに入る高さ
      const pw = state.book.layout.pageWidthMm;
      const ph = state.book.layout.pageHeightMm;
      const w = document.documentElement.clientWidth;
      document.documentElement.style.setProperty('--spread-h', `${Math.round(((w - 24) / (pw * 2)) * ph + 16)}px`);
    }
  }
  const editing = () => document.activeElement === ui.editor || document.activeElement?.classList.contains('inline-editor');
  let resizeTimer = null;
  let lastSize = { w: innerWidth, h: innerHeight };
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      // 幅が変わらず高さだけが変わった、しかも欄で打っている時は、キーボードの出入りとみなして倍率を決め直さない
      const widthSame = innerWidth === lastSize.w;
      lastSize = { w: innerWidth, h: innerHeight };
      if (widthSame && (editing() || state.mode !== 'wide')) return;
      applyLayout();
      VIEW_OPTS.zoom = fitZoom();
      viewer.setOptions({ zoom: VIEW_OPTS.zoom });
      setTimeout(() => { if (isInlineOn()) placeInline(); }, 300);
    }, 200);
  });
  const viewer = new V.CoreViewer(
    { viewportElement: $('viewer'), userAgentRootURL: `${location.origin}/` },
    VIEW_OPTS,
  );
  window.__viewer = viewer;
  viewer.addListener('nav', (p) => {
    if (typeof p.epage === 'number') state.epage = p.epage;
    showPageInfo();
    if (isInlineOn()) requestAnimationFrame(placeInline);
  });
  viewer.addListener('error', (p) => console.warn('vivliostyle', p?.content));

  /** 文書を読み込み、組み終わるまで待つ */
  async function load(urls, startPage) {
    // 今見ている頁が、前の読み込みの三つ目より後の文書（通して見る時の目次の先など）にあると、
    // 文書の少ない読み込みへ替えた時に Vivliostyle がその位置を探したまま組み終わらない。先に最初の頁へ戻しておく
    if (state.epage > 0 && containers().length) {
      await new Promise((r) => {
        const done = () => { viewer.removeListener('nav', done); clearTimeout(t); r(); };
        const t = setTimeout(done, 1500);
        viewer.addListener('nav', done);
        viewer.navigateToPage('first');
      });
    }
    return new Promise((resolve) => {
      const docs = urls.map((url, i) => (i === 0 && startPage ? { url: location.origin + url, startPage } : { url: location.origin + url }));
      // readyState が一度 loading / interactive になってから complete に戻るのを待つ
      let sawLoading = false;
      const onState = () => {
        if (viewer.readyState !== 'complete') sawLoading = true;
        else if (sawLoading) {
          viewer.removeListener('readystatechange', onState);
          resolve();
        }
      };
      viewer.addListener('readystatechange', onState);
      const styles = IS_WEBKIT ? [...state.book.styles, `${BASE}/gen/studio-webkit.css`] : state.book.styles;
      viewer.loadDocument(docs, { authorStyleSheet: styles.map((url) => ({ url: location.origin + url })) }, VIEW_OPTS);
    });
  }

  const containers = () => [...$('viewer').querySelectorAll('[data-vivliostyle-page-container]')];

  /** 隠れている頁も、測る間だけ見せる */
  function withVisible(pc, fn) {
    const saved = pc.style.display;
    if (getComputedStyle(pc).display === 'none') pc.style.display = 'block';
    try { return fn(); } finally { pc.style.display = saved; }
  }

  /**
   * 頁の中の字を行ごとに数える。行は版面（page-area-container）の右端から行送りで数える。
   * 行送りは「版面の幅 ÷ 一頁の行数」で、拡大縮小の倍率には頼らない。ルビ（rt）は数えない。縦中横は一字。
   * filter(el) が真の要素の字だけを数える（省くと頁の全部）。
   */
  function lineMap(pc, filter) {
    return withVisible(pc, () => {
      const area = pc.querySelector('[data-vivliostyle-page-area-container]');
      if (!area) return null;
      const ar = area.getBoundingClientRect();
      const pitch = pitchOf(pc, ar);
      const lines = new Map(); // 行番号 → 字数
      const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let n;
      while ((n = walker.nextNode())) {
        const parent = n.parentElement;
        if (!parent || parent.closest('rt, rp, .kh-rt, [data-adapt-pseudo]')) continue;
        if (filter && !filter(parent)) continue;
        if (!parent.closest('p')) continue; // 本文の段落だけ（柱・見出しは数えない）
        const tcy = parent.closest('.tcy');
        const data = n.data;
        for (let i = 0; i < data.length; i++) {
          if (tcy && (i > 0 || n !== firstText(tcy))) continue;
          const ch = data[i];
          if (ch === '\n' || ch === '\t') continue;
          range.setStart(n, i);
          range.setEnd(n, i + 1);
          const r = range.getClientRects()[0];
          if (!r || (r.width === 0 && r.height === 0)) continue;
          const cx = (r.left + r.right) / 2;
          const line = Math.floor((ar.right - cx) / pitch) + 1;
          lines.set(line, (lines.get(line) ?? 0) + 1);
        }
      }
      return lines;
    });
  }
  /**
   * 行送り（画面の px）。ブラウザ任せの組み方は「版面の幅 ÷ 一頁の行数」。自前の折り返しは一行が一つの箱（p.kh-ln）で、
   * 太さが行送りそのものなので、それを使う（余白を変えて版面の幅が行数ぶんと違っても、行を正しく数える）
   */
  function pitchOf(pc, ar) {
    const ln = pc.querySelector('p.kh-ln');
    const w = ln ? ln.getBoundingClientRect().width : 0;
    return w > 0 ? w : ar.width / state.book.layout.linesPerPage;
  }
  function firstText(el) {
    return document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
  }

  // 前付け（扉・目次。編の選びの「扉・目次」＝partIndex -1）は 1 頁から
  const pageNo = (idx) => (state.partIndex < 0 ? 1 : state.starts[state.partIndex]) + idx;
  const srcKey = (el) => {
    const [ep, line] = el.getAttribute('data-kh-src').split(':');
    return { ep, line: Number(line) };
  };
  const inSel = (el) => {
    const s = state.sel;
    if (!s) return false;
    const k = srcKey(el);
    return k.ep === s.ep && k.line >= s.start && k.line <= s.end;
  };

  /** 編全体と、選んでいる段落の数字を数える */
  /**
   * 横書きの本：行数・字数は持たないので、頁だけ数える（選んだ塊の載った頁・章の頁・部の頁）
   */
  function measureYoko() {
    const pcs = containers();
    const out = { pages: pcs.length, firstPage: pageNo(0), lastPage: pageNo(pcs.length - 1), endLine: null, para: null, yoko: true };
    const pagesOf = (pred) => {
      const set = [];
      pcs.forEach((pc, i) => { if ([...pc.querySelectorAll('[data-kh-src]')].some(pred)) set.push(i); });
      return set;
    };
    if (state.sel) {
      const ps = pagesOf(inSel);
      if (ps.length) out.para = { firstIdx: ps[0], firstPage: ps[0], lastPage: ps.at(-1), pages: ps.length };
      const ep = state.sel.ep;
      const es = pagesOf((el) => el.getAttribute('data-kh-src').startsWith(`${ep}:`));
      if (es.length) out.episode = { id: ep, first: es[0], last: es.at(-1), pages: es.at(-1) - es[0] + 1, yoko: true };
    }
    return out;
  }

  function showNumbersYoko() {
    const s = state.stats;
    if (!s) return;
    ui.nRoom.closest('tr').hidden = true;
    // 横書きの欄：行・字の欄は畳み、見出しを頁の言い方に
    ui.nLast.closest('tr').hidden = true;
    ui.nEnd.closest('tr').hidden = true;
    ui.nLines.previousElementSibling.textContent = '選んだ所の頁';
    ui.nEp.previousElementSibling.textContent = 'この章';
    ui.nPages.previousElementSibling.textContent = '部の頁数';
    const p = s.para;
    ui.nLines.textContent = p ? (p.pages > 1 ? `p.${pageNo(p.firstPage)}〜p.${pageNo(p.lastPage)}（${p.pages} 頁にまたがる）` : `p.${pageNo(p.firstPage)}`) : '－';
    ui.nLast.textContent = '－（横書きは行数・字数を数えません）';
    const e = s.episode;
    ui.nEp.textContent = e ? `${e.pages} 頁（p.${pageNo(e.first)}〜p.${pageNo(e.last)}）` : '－';
    ui.nPages.textContent = state.partIndex < 0 ? `本全体 ${s.pages} 頁（扉から）` : `${s.pages} 頁（p.${s.firstPage}〜p.${s.lastPage}）`;
    ui.nEnd.textContent = '－';
    const b = state.baseline;
    if (b) {
      const dp = s.pages - b.pages;
      const de = e && b.episode ? `この章 ${sign(e.pages - b.episode.pages)} 頁・` : '';
      ui.nDelta.innerHTML = `${de}部 <span class="${dp > 0 ? 'up' : dp < 0 ? 'down' : ''}">${sign(dp)} 頁</span>`;
    } else ui.nDelta.textContent = '－';
    ui.nTime.textContent = state.lastTiming ?? '－';
  }

  function measure() {
    if (state.book?.yoko) return measureYoko();
    const pcs = containers();
    const L = state.book.layout;
    const out = { pages: pcs.length, firstPage: pageNo(0), lastPage: pageNo(pcs.length - 1), endLine: null, para: null };
    // 編の最後の頁（本文の載った最後の頁）
    for (let i = pcs.length - 1; i >= 0; i--) {
      const m = lineMap(pcs[i]);
      if (m && m.size) { out.endLine = Math.max(...m.keys()); out.endPageIndex = i; break; }
    }
    if (state.sel) {
      const keys = collectLines(pcs, inSel);
      if (keys.length) {
        const last = keys.at(-1);
        const pageMap = lineMap(pcs[last.page]);
        const used = Math.max(...pageMap.keys());
        const perPage = new Map();
        for (const k of keys) perPage.set(k.page, (perPage.get(k.page) ?? 0) + 1);
        out.para = {
          lines: keys.length,
          lastChars: last.chars,
          perPage: [...perPage.entries()], // [頁の通し番号, 行数]
          lastPage: last.page,
          lastLine: last.line,
          // 頁が一頁の行数に満たないまま終わっている（章の最後の頁・改ページの手前）時だけ意味がある
          pageUsed: used,
          firstIdx: keys[0].page,
        };
      }
      // 選んだ段落が属する話（本文の行だけを数える。◆の行と前後の空きは数えない）
      const ep = state.sel.ep;
      const epKeys = collectLines(pcs, (el) => el.getAttribute('data-kh-src').startsWith(`${ep}:`));
      if (epKeys.length) {
        const a = epKeys[0];
        const z = epKeys.at(-1);
        const pagesSpanned = [...new Set(epKeys.map((k) => k.page))];
        out.episode = {
          id: ep,
          textLines: epKeys.length,
          // 紙面で始まりから終わりまでに占めている行（改ページで空いた行を含む）
          spanLines: (z.page - a.page) * L.linesPerPage + (z.line - a.line) + 1,
          start: a, end: z,
          pages: pagesSpanned.length,
          lastPageLines: z.line,
        };
      }
    }
    return out;
  }

  /** 条件に合う段落の字を、頁・行ごとに集める（頁順・行順） */
  function collectLines(pcs, pred) {
    const keys = [];
    pcs.forEach((pc, i) => {
      if (![...pc.querySelectorAll('[data-kh-src]')].some(pred)) return;
      const m = lineMap(pc, (el) => { const p = el.closest('[data-kh-src]'); return p && pred(p); });
      for (const [line, chars] of [...m.entries()].sort((x, y) => x[0] - y[0])) keys.push({ page: i, line, chars });
    });
    return keys;
  }

  const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
  /** 行数を「n 頁と m 行」で言う */
  function asPages(lines) {
    const L = state.book.layout.linesPerPage;
    const p = Math.floor(lines / L);
    const r = lines % L;
    if (!p) return `${r} 行`;
    return r ? `${p} 頁と ${r} 行` : `${p} 頁ちょうど`;
  }

  /** 話の数字の文言。追い込み（run-in）と、話ごとに改頁（page）で言い方を変える */
  function episodeText(e) {
    const L = state.book.layout.linesPerPage;
    const range = `p.${pageNo(e.start.page)} の ${e.start.line} 行目〜p.${pageNo(e.end.page)} の ${e.end.line} 行目`;
    let body;
    let occupied; // 目安と比べる行数
    if (state.book.episodeBreak !== 'run-in') {
      body = `${e.pages} 頁（最後の頁は ${e.lastPageLines} 行）`;
      occupied = (e.pages - 1) * L + e.lastPageLines;
    } else {
      body = `本文 ${e.textLines} 行（${asPages(e.textLines)}）`;
      if (e.spanLines !== e.textLines) body += `、改ページの空きを含めて ${e.spanLines} 行`;
      occupied = e.textLines;
    }
    const tt = targetText(occupied);
    return `${range}／${body}${tt ? `／${tt}` : ''}`;
  }

  /**
   * 一話あたりの目安（本の設定 episodeTarget）。上限として読む。
   *   { "pages": 5 } … 一話は 5 頁まで   { "lines": 40 } … 一話は 40 行まで
   * 書いていなければ何も出さない。
   * 話ごとに改頁する本では、話の頁の何頁目・何行目で終わったかで言う。
   * 追い込みの本では話が頁の途中から始まるので、本文の行数を頁ぶんの行数に換算して比べる。
   */
  function targetText(occupied) {
    const t = state.book.episodeTarget;
    if (!t || !(t.pages > 0 || t.lines > 0)) return '';
    const L = state.book.layout.linesPerPage;
    const limit = t.pages > 0 ? t.pages * L : t.lines;
    const rest = limit - occupied;
    const label = t.pages > 0 ? `${t.pages} 頁` : `${t.lines} 行`;
    if (rest < 0) return `目安 ${label}を ${-rest} 行あふれ`;
    if (state.book.episodeBreak !== 'run-in' && t.pages > 0) {
      const endPage = Math.ceil(occupied / L);
      const endLine = occupied - (endPage - 1) * L;
      return endPage === t.pages
        ? `${endPage} 頁目の ${endLine} 行目で終わり・あと ${rest} 行`
        : `${endPage} 頁目の ${endLine} 行目で終わり・目安 ${label}まで ${asPages(rest)}`;
    }
    return t.pages > 0
      ? `目安 ${label}（本文 ${limit} 行）まで あと ${asPages(rest)}`
      : `目安 ${label}まで あと ${rest} 行`;
  }

  function showNumbers() {
    if (state.book?.yoko) return showNumbersYoko();
    const s = state.stats;
    const L = state.book.layout;
    if (!s) return;
    const p = s.para;
    const roomRow = ui.nRoom.closest('tr');
    roomRow.hidden = true;
    if (p) {
      const split = p.perPage.length > 1
        ? `（${p.perPage.map(([pg, n]) => `p.${pageNo(pg)} に ${n} 行`).join('・')}）`
        : `（p.${pageNo(p.lastPage)}）`;
      ui.nLines.textContent = `${p.lines} 行${split}`;
      ui.nLast.textContent = `${p.lastChars} 字 ／ ${L.charsPerLine}`;
      // 頁が一頁の行数に満たずに終わっている時だけ（章の最後の頁・改ページの手前）
      if (p.pageUsed < L.linesPerPage) {
        roomRow.hidden = false;
        ui.nRoom.textContent = `p.${pageNo(p.lastPage)} は ${p.pageUsed} 行で終わり、あと ${L.linesPerPage - p.pageUsed} 行入る`;
      }
    } else {
      ui.nLines.textContent = ui.nLast.textContent = '－';
    }
    // 話ごとに改頁する本では、話の最後の頁の残りがそのまま使えるので、段落の位置に関わらず出す
    const e = s.episode;
    if (state.book.episodeBreak !== 'run-in' && e && e.lastPageLines < L.linesPerPage) {
      roomRow.hidden = false;
      ui.nRoom.textContent = `この話の最後の頁 p.${pageNo(e.end.page)} は ${e.lastPageLines} 行で終わり、あと ${L.linesPerPage - e.lastPageLines} 行入る`;
    }
    ui.nEp.textContent = s.episode ? episodeText(s.episode) : '－';
    ui.nPages.textContent = state.partIndex < 0
      ? `本全体 ${s.pages} 頁（扉から）`
      : `${s.pages} 頁（p.${s.firstPage}〜p.${s.lastPage}、章扉を含む）`;
    ui.nEnd.textContent = s.endLine == null || state.partIndex < 0 ? '－' : `p.${pageNo(s.endPageIndex)} の ${s.endLine} 行目 ／ ${L.linesPerPage}`;
    const b = state.baseline;
    if (b && s.endLine != null && b.endLine != null) {
      const total = (s.endPageIndex - b.endPageIndex) * L.linesPerPage + (s.endLine - b.endLine);
      const dp = s.pages - b.pages;
      const paraD = p && b.para ? `段落 ${sign(p.lines - b.para.lines)} 行・` : '';
      let epD = '';
      if (s.episode && b.episode) {
        epD = state.book.episodeBreak !== 'run-in'
          ? `この話 ${sign(s.episode.pages - b.episode.pages)} 頁（最後の頁 ${sign(s.episode.lastPageLines - b.episode.lastPageLines)} 行）・`
          : `この話 ${sign(s.episode.textLines - b.episode.textLines)} 行・`;
      }
      ui.nDelta.innerHTML = `${paraD}${epD}編の終わり <span class="${total > 0 ? 'up' : total < 0 ? 'down' : ''}">${sign(total)} 行</span>・頁数 ${sign(dp)}`;
    } else {
      ui.nDelta.textContent = '－';
    }
    ui.nTime.textContent = state.lastTiming ?? '－';
  }

  function showPageInfo() {
    if (!state.book) return;
    const n = containers().length;
    const a = pageNo(state.epage);
    ui.pageinfo.textContent = `p.${a}（${state.epage + 1}/${n}）`;
  }

  function highlight() {
    for (const el of $('viewer').querySelectorAll('.kh-sel')) el.classList.remove('kh-sel');
    if (!state.sel) return;
    if (state.sel.ref) {
      // 題を直している時：その見出しの行（折れていれば全部）
      for (const el of $('viewer').querySelectorAll(`[data-kh-title="${CSS.escape(state.sel.ref)}"]`)) el.classList.add('kh-sel');
      return;
    }
    for (const el of $('viewer').querySelectorAll('[data-kh-src]')) if (inSel(el)) el.classList.add('kh-sel');
  }

  function goToIndex(idx) {
    const n = containers().length;
    state.epage = Math.max(0, Math.min(n - 1, idx));
    viewer.navigateToPage('epage', state.epage);
    showPageInfo();
  }

  // 組版の読み込みは一度に一つだけ。重なると、ある編の中身に別の編の頁番号が付いた（読み込みの途中で編を切り替えた時）
  let queue = Promise.resolve();
  function exclusive(fn) {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  }

  /**
   * 編を組む。keep: 組み直しの時は、選んでいる段落の頁（無ければ見ていた頁）へ戻る。
   * 続けて呼ばれたら最後の一つだけを組み、古い方は捨てる（false を返す）
   */
  function showPart(index, opts = {}) {
    const my = ++state.showSeq;
    return exclusive(async () => {
      if (my !== state.showSeq) return false;
      if (!(await showPartNow(index, opts, my))) return false;
      // 話の始まりの数えは、次の読み込みが始まる前に（同じ順番待ちの列で）行う。古くなっていたら数えない
      exclusive(async () => {
        if (my !== state.showSeq) return;
        await new Promise((r) => setTimeout(r, 0));
        await reportEpisodes(index).catch((e) => console.warn('reportEpisodes', e));
      });
      return true;
    });
  }

  async function showPartNow(index, { keep = false } = {}, my) {
    if (index < 0) return showFrontNow(keep, my);
    document.body.classList.remove('whole');
    const part = state.book.parts[index];
    const prevEpage = state.epage;
    state.partIndex = index;
    ui.part.value = String(index);
    await load(partDocs(part), state.starts[index]);
    if (my !== state.showSeq) return false; // 組んでいる間に別の編が選ばれた。数えずに次へ譲る
    const n = containers().length;
    // 頁数が変わったら、後ろの編の開始頁を付け直す（右綴じで章扉は奇数頁）
    if (state.counts[index] !== n) {
      state.counts[index] = n;
      recomputeStarts();
    }
    highlight();
    state.stats = measure();
    if (keep && state.sel && state.stats.para) goToIndex(state.stats.para.firstIdx);
    else goToIndex(keep ? prevEpage : 0);
    showNumbers();
    // 紙面に直に打っている段落は、組み直した紙面の同じ段落の上へ置き直す（今の見開きから外れたら隠れて右の欄で続ける）
    if (isInlineOn()) requestAnimationFrame(placeInline);
    return true;
  }

  /**
   * 本を通して見る（扉 → 扉と目次の間の頁 → 目次 → 各編）。目次の頁番号は指す先の編も読み込んでいないと決まらないので、
   * 一冊まるごと読み込む。読むだけ（段落は開かない）
   */
  async function showFrontNow(keep, my) {
    const prevEpage = state.epage;
    state.partIndex = -1;
    ui.part.value = '-1';
    document.body.classList.add('whole');
    ui.head.textContent = '本を通して見ている間は読むだけです。直す時は、上で編を選ぶか「一覧」から話を開いてください';
    await load([...state.book.front, ...state.book.parts.flatMap(partDocs)], 1);
    if (my !== state.showSeq) return false;
    highlight();
    state.stats = measure();
    goToIndex(keep ? prevEpage : 0);
    showNumbers();
    return true;
  }

  /**
   * この編の各話が、見開きの組版で何頁の何行目から始まり、本文が何行あるかを数えてサーバーへ渡す。
   * 巻物（スマホの紙面）が、頁の目安の線を見開きと同じ所に引くのに使う。
   */
  async function reportEpisodes(index) {
    if (index < 0 || index !== state.partIndex) return;
    // 横書きの本は行を数えない（行送りの見張りも、巻物の頁の線も縦書きの物）
    if (state.book?.yoko) return;
    const pcs = containers();
    const eps = new Map(); // 話 id → { first:{page,line}, lines:Set }
    let irregular = 0;
    let example = '';
    pcs.forEach((pc, i) => {
      if (!pc.querySelector('[data-kh-src]')) return;
      withVisible(pc, () => {
        const area = pc.querySelector('[data-vivliostyle-page-area-container]');
        if (!area) return;
        const ar = area.getBoundingClientRect();
        const pitch = pitchOf(pc, ar);
        const range = document.createRange();
        for (const p of pc.querySelectorAll('p[data-kh-src]')) {
          // 段落の幅が行送りの整数倍でない＝行送りが崩れている（ルビで行が広がる等）
          const cols = p.getBoundingClientRect().width / pitch;
          if (cols > 0.5 && Math.abs(cols - Math.round(cols)) > 0.05) {
            irregular++;
            // 一例を残す（実機の写真から、行がどれだけ広がったかを読めるように）
            if (!example) example = `${Math.round(cols)} 行の段落が ${cols.toFixed(2)} 行ぶん`;
          }
          const id = p.getAttribute('data-kh-src').split(':')[0];
          const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = walker.nextNode())) {
            if (n.parentElement.closest('rt, rp, .kh-rt, [data-adapt-pseudo]')) continue;
            for (let k = 0; k < n.data.length; k++) {
              range.setStart(n, k);
              range.setEnd(n, k + 1);
              const r = range.getClientRects()[0];
              if (!r || (r.width === 0 && r.height === 0)) continue;
              const line = Math.floor((ar.right - (r.left + r.right) / 2) / pitch) + 1;
              let e = eps.get(id);
              if (!e) eps.set(id, (e = { first: { page: pageNo(i), line }, lines: new Set() }));
              e.lines.add(`${i}:${line}`);
            }
          }
        }
      });
    });
    // 歯止め：どの頁も本の設定の行数まで埋まっていない組み方（画面の都合で一頁の行数が減った等）なら、数字を残さない
    let maxLine = 0;
    for (const e of eps.values()) for (const k of e.lines) maxLine = Math.max(maxLine, Number(k.split(':')[1]));
    const L = state.book.layout.linesPerPage;
    // 自前の折り返しでは頁の切れ目を道具が決めるので、どの頁も埋まらない短い本（書き始めの本）は崩れではない。行数を超えた時だけ知らせる
    const wrongLines = state.book.lines === 'own' ? maxLine > L : maxLine !== L;
    if (eps.size && (wrongLines || irregular)) {
      const msg = irregular
        ? `この画面では行送りが ${irregular} か所崩れています（頁割りが紙と違う見込み。例：${example}・${IS_WEBKIT ? 'WebKit 用の手当てあり' : '手当てなし'}）`
        : `この画面では一頁 ${maxLine} 行で組まれています（設定は ${L} 行。頁割りが紙と違います）`;
      console.warn(`${msg}。話の始まりの数字は残しません`);
      // 帯の状態の欄（組み直しのたびに書き換わる）とは別の欄に出し、正しく組めるまで残す
      ui.warn.textContent = msg;
      ui.warn.hidden = false;
      return;
    }
    ui.warn.hidden = true;
    // 歯止め：紙面にあるのがこの編の話だけで、どの話の始まりもこの編の本文の頁の範囲（章扉の次〜最後の頁。章扉を出さない本は編の頭〜）に入っている時だけ書く
    const part = state.book.parts[index];
    const own = new Set(part.episodes.map((e) => e.id));
    const first = state.starts[index];
    const last = first + state.counts[index] - 1;
    const bodyFirst = part.cover ? first + 1 : first;
    const stray = [...eps].filter(([id, e]) => !own.has(id) || e.first.page < bodyFirst || e.first.page > last);
    if (index !== state.partIndex || containers().length !== state.counts[index] || stray.length) {
      console.warn(`編「${part.title}」の数え：紙面と編が食い違うので、話の始まりの数字は残しません`, stray.map(([id]) => id));
      return;
    }
    const episodes = Object.fromEntries([...eps].map(([id, e]) => [id, { page: e.first.page, line: e.first.line, textLines: e.lines.size }]));
    await fetch(`${BASE}/api/starts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ episodes }) });
  }

  function recomputeStarts() {
    let s = 1 + state.frontCount;
    state.book.parts.forEach((p, i) => {
      // 章扉は奇数頁から。章扉の無い部は始まり方（start）次第：verso＝偶数頁・recto＝奇数頁・page＝次の頁（themes/print.css の .kh-part-start*）
      const wantOdd = p.cover || p.start === 'recto' ? true : p.start === 'page' ? null : false;
      if (wantOdd !== null && (s % 2 === 1) !== wantOdd) s++;
      state.starts[i] = s;
      s += state.counts[i] ?? 0;
    });
  }

  /** 一編ぶんの組む文書：章扉（出す本だけ）と本文 */
  const partDocs = (p) => (p.cover ? [p.cover, p.body] : [p.body]);

  /**
   * 章扉を出さない本（本の設定 showPartCovers: false）は章扉の HTML を作らない。サーバーが章扉の住所を渡してきても、
   * 無ければ（404）章扉の無い編として数える
   */
  async function dropMissingCovers() {
    await Promise.all(state.book.parts.map(async (p) => {
      if (!p.cover) { p.cover = null; return; }
      const ok = await fetch(p.cover, { cache: 'no-store' }).then((r) => r.ok).catch(() => true);
      if (!ok) p.cover = null;
    }));
  }

  // ---- 段落を開く・保存する ----
  async function openPara(el) {
    // 打ちかけ（保存待ち）のまま別の段落へ移ると、打った分が前の段落に保存されずに消える。先に保存する
    if (state.sel && !state.sel.ref && ui.editor.value !== state.sel.saved) {
      clearTimeout(state.timer);
      await save();
    }
    closeInline();
    const { ep, line } = srcKey(el);
    // 横書きの本の塊（Markdown の段落・表・コードなど）は原稿の数行にまたがる。終わりの行は data-kh-src-end
    const endAttr = Number(el.getAttribute('data-kh-src-end'));
    const end = el.hasAttribute('data-kh-src-end') && Number.isFinite(endAttr) && endAttr >= line ? endAttr : line;
    const r = await fetch(`${BASE}/api/para?ep=${encodeURIComponent(ep)}&start=${line}&end=${end}`).then((x) => x.json());
    state.sel = { ep, start: line, end, opened: r.text, saved: r.text, title: r.title };
    ui.head.textContent = `${r.title}（原稿 ${line + 1} 行目）`;
    ui.editor.disabled = false;
    ui.editor.value = r.text;
    ui.revert.disabled = false;
    ui.saveState.textContent = '';
    ui.toMaki.hidden = false;
    $('ep-name').hidden = false;
    ui.toMaki.href = `${BASE}/maki#ep=${encodeURIComponent(ep)}&line=${line}`;
    highlight();
    state.stats = measure();
    state.baseline = structuredClone(state.stats);
    showNumbers();
    if (state.mode === 'low') {
      // 押した段落と反対の側に欄を出す
      // 段落の載った頁が見開きの左か右か（頁がまだ隠れている時もこちらは分かる）
      const side = el.closest('[data-vivliostyle-page-container]')?.getAttribute('data-vivliostyle-page-side');
      const rect = el.getBoundingClientRect();
      const left = side ? side === 'left' : (rect.left + rect.right) / 2 < innerWidth / 2;
      document.body.classList.remove('panel-left', 'panel-right');
      document.body.classList.add('panel-open', left ? 'panel-right' : 'panel-left');
    }
    // 横書きの本のふつうの段落は、紙面のその場所に打つ欄を重ねる（PC の形の時だけ）
    if (inlineOk(el)) return openInline(el);
    // スマホではキーボードを勝手に出さない（打つ時は欄を押す）
    if (state.mode === 'wide') ui.editor.focus();
  }

  // ---- 紙面に直に打つ（横書きの本） ----
  // 段落の上に、同じ幅・同じ書体・同じ字の大きさの打つ欄を重ねる。折り返しはどちらもブラウザ任せなので、ほぼ同じ所で折れる。
  // 中身は原稿の字のまま（**太字** やルビの記号も見える）。右の欄と中身を揃え、保存と組み直しは右の欄と同じ道を通る。
  // 頁をまたいだ段落は、割れた所それぞれに「窓」を重ねる。どの窓にも同じ全文の欄を入れ、二つ目からは前の窓の行数ぶん
  // 欄を上へずらして、続きの行が窓の頭に来るようにする（幅も字の決まりも同じなので、紙面と同じ所で折れる）。
  // 打つ所は、カーソルの居る行を見せている窓の欄へ持ち替える。見開きをまたいだ段落は右の欄で打つ。
  /** @type {{ wrap: HTMLDivElement, ta: HTMLTextAreaElement }[]} */
  const boxes = [];
  /** 窓ごとの、全文の中の始まりの行と見せる行数（最後の窓は打った分だけ伸びる） */
  let boxLines = [];
  let lineH = 0;
  // 紙面から写す字の決まり（拡大縮小は窓ごと transform で合わせるので、ここは縮める前の値）
  const INLINE_PROPS = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontFeatureSettings', 'fontKerning', 'lineHeight', 'letterSpacing',
    'wordSpacing', 'textIndent', 'textAlign', 'textAlignLast', 'textJustify', 'lineBreak', 'wordBreak', 'overflowWrap', 'hangingPunctuation', 'textSpacingTrim', 'textAutospace', 'color'];
  // カーソルが何行目かを測る写し（欄と同じ字の決まり・同じ幅で、見えない所に置く）
  const mirror = document.createElement('div');
  mirror.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden;white-space:pre-wrap;box-sizing:content-box;padding:0;border:0;margin:0';
  document.body.append(mirror);

  function makeBox() {
    const wrap = document.createElement('div');
    wrap.className = 'inline-box';
    const ta = document.createElement('textarea');
    ta.className = 'inline-editor';
    ta.spellcheck = false;
    ta.rows = 1;
    wrap.append(ta);
    document.body.append(wrap);
    ta.addEventListener('compositionstart', () => { state.composing = true; clearTimeout(state.timer); });
    ta.addEventListener('compositionend', () => { state.composing = false; syncFrom(ta); schedule(); routeCaret(); });
    ta.addEventListener('input', (e) => {
      syncFrom(ta);
      if (!e.isComposing && !state.composing) { schedule(); routeCaret(); }
    });
    ta.addEventListener('keydown', (e) => {
      // Esc で紙面の欄を畳む（右の欄はそのまま。打った分は保存する）
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        closeInline();
        if (state.sel && ui.editor.value !== state.sel.saved) { clearTimeout(state.timer); save(); }
      }
    });
    // 矢印・クリックでカーソルが窓の外の行へ出たら、その行を見せている窓へ移る
    ta.addEventListener('keyup', () => routeCaret());
    ta.addEventListener('mouseup', () => routeCaret());
    // カーソルを見せようとして窓の中身が巻かれたら戻す（変換中は打っている所を見せたままにする）
    wrap.addEventListener('scroll', () => { if (!state.composing) pinScroll(); });
    ta.addEventListener('scroll', () => { if (!state.composing) pinScroll(); });
    return { wrap, ta };
  }
  document.addEventListener('selectionchange', () => { if (activeBox()) routeCaret(); });

  const activeBox = () => boxes.find((b) => b.ta === document.activeElement) ?? null;
  const isInlineOn = () => boxes.some((b) => !b.wrap.hidden);
  /** 一つの欄で打った字を、ほかの窓の欄と右の欄へ写す */
  function syncFrom(ta) {
    for (const b of boxes) if (b.ta !== ta) b.ta.value = ta.value;
    ui.editor.value = ta.value;
    growInline();
  }
  const fragmentsOf = (key) => [...$('viewer').querySelectorAll(`p[data-kh-src="${CSS.escape(key)}"]`)];
  const visible = (p) => { const r = p.getBoundingClientRect(); return r.width > 0 && r.height > 0 && p.offsetWidth > 0; };
  /** 紙面に直に打てる段落か：横書きの本・PC の形・地の文か吹き出しの中の p（名前だけの札は除く）・今の見開きに見えている */
  function inlineOk(el) {
    if (!state.book?.yoko || state.mode !== 'wide') return false;
    if (el.tagName !== 'P' || el.classList.contains('kh-speaker-label')) return false;
    if (el.closest('li, blockquote, aside, figure, table, pre')) return false;
    return fragmentsOf(el.getAttribute('data-kh-src')).some(visible);
  }
  /** 今選んでいる段落の、紙面の要素（頁をまたいでいれば割れた所みな。組み直した後は新しい物） */
  function selectedFrags() {
    if (!state.sel || state.sel.ref) return [];
    return fragmentsOf(`${state.sel.ep}:${state.sel.start}`);
  }
  /** 全文の pos 文字目（の後ろの字）が何行目か。pos が行の折れ目なら次の行の頭として数える（欄のカーソルと同じ） */
  function caretLine(value, pos) {
    if (!lineH || !boxes.length) return 0;
    const ta = boxes[0].ta;
    for (const k of INLINE_PROPS) mirror.style[k] = ta.style[k];
    mirror.style.width = ta.style.width;
    mirror.textContent = value.slice(0, pos);
    const mark = document.createElement('span');
    const ch = value[pos];
    const atChar = ch !== undefined && ch !== '\n';
    mark.textContent = atChar ? ch : '​';
    mirror.append(mark, document.createTextNode(value.slice(atChar ? pos + 1 : pos)));
    return Math.floor((mark.offsetTop + 0.5) / lineH);
  }
  /** line 行目の頭の字の位置 */
  function indexAtLine(line) {
    const v = boxes[0]?.ta.value ?? '';
    let lo = 0;
    let hi = v.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (caretLine(v, mid) >= line) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  }
  /** 窓の中身を決まった位置へ戻す */
  function pinScroll() {
    for (const { wrap, ta } of boxes) {
      if (wrap.scrollTop) wrap.scrollTop = 0;
      if (wrap.scrollLeft) wrap.scrollLeft = 0;
      if (ta.scrollTop) ta.scrollTop = 0;
    }
  }
  /** カーソルの居る行を見せている窓の欄へ、打つ所を持ち替える */
  function routeCaret() {
    const b = activeBox();
    if (!b || state.composing) return;
    if (boxes.length > 1) {
      const ta = b.ta;
      const line = caretLine(ta.value, ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd);
      let owner = boxes.length - 1;
      for (let i = 0; i < boxes.length - 1; i++) {
        if (line < boxLines[i].start + boxLines[i].lines) { owner = i; break; }
      }
      const to = boxes[owner];
      if (to !== b) {
        to.ta.setSelectionRange(ta.selectionStart, ta.selectionEnd, ta.selectionDirection);
        to.ta.focus({ preventScroll: true });
      }
    }
    pinScroll();
  }
  /** 押した所（割れた所の一つ）の窓で打ち始める。一つだけの段落と、割れた最後の所は終わりに、ほかはその所の頭にカーソル */
  function openInline(el) {
    for (const b of boxes) b.ta.value = ui.editor.value;
    placeInline();
    // 見開きをまたいで窓が一つの時は、どの所を押してもその窓
    const i = boxes.length === 1 ? 0 : Math.max(0, selectedFrags().indexOf(el));
    const b = boxes[i];
    if (!b || b.wrap.hidden || b.wrap.style.visibility === 'hidden') return; // 置けなかった（右の欄で打つ）
    const pos = i === boxes.length - 1 ? b.ta.value.length : indexAtLine(boxLines[i].start);
    b.ta.focus({ preventScroll: true });
    b.ta.setSelectionRange(pos, pos);
    pinScroll();
  }
  function closeInline() {
    if (!isInlineOn()) return;
    activeBox()?.ta.blur();
    for (const b of boxes) b.wrap.hidden = true;
  }
  /**
   * 窓を段落の上へ置き直す。割れた所がみな今の見開きにあれば、それぞれの上に窓を重ねる。
   * 見開きをまたいで一部しか見えていなければ、見えている最初の所の上に窓を一つ置き、全文を入れて下へ伸ばす。
   * 段落が今の見開きに無い時は隠す（右の欄で打てる）
   */
  function placeInline() {
    const all = selectedFrags();
    const seen = all.filter(visible);
    if (!seen.length) {
      for (const b of boxes) b.wrap.style.visibility = 'hidden';
      return;
    }
    const frags = seen.length === all.length ? all : [seen[0]];
    // 組み直して割れ方が変わったら、窓の数を合わせる（打っていた所は持ち越す）
    const act = activeBox();
    const sel = act ? [act.ta.selectionStart, act.ta.selectionEnd, act.ta.selectionDirection] : null;
    while (boxes.length < frags.length) {
      const b = makeBox();
      b.ta.value = ui.editor.value;
      boxes.push(b);
    }
    while (boxes.length > frags.length) boxes.pop().wrap.remove();
    // 字の決まりは段落の最初の所から（見開きをまたいで見えていなくても読める）
    const cs = getComputedStyle(all[0]);
    // 頁の終わりで割れた所は、最後の行も両端揃えにされている。段落の最後の行の揃え方は、割れた最後の所から取る
    const alignLast = getComputedStyle(all[all.length - 1]).textAlignLast;
    lineH = parseFloat(cs.lineHeight) || 0;
    let start = 0;
    boxLines = frags.map((p) => {
      const lines = lineH ? Math.max(1, Math.round(p.offsetHeight / lineH)) : 1;
      const r = { start, lines };
      start += lines;
      return r;
    });
    frags.forEach((p, i) => {
      const { wrap, ta } = boxes[i];
      const rect = p.getBoundingClientRect();
      // 字の決まりは最初の所から（続きの所は字下げが消えているが、欄は全文の頭から持つので）
      for (const k of INLINE_PROPS) ta.style[k] = cs[k];
      ta.style.textAlignLast = alignLast;
      ta.style.width = `${p.offsetWidth}px`;
      wrap.hidden = false;
      wrap.style.visibility = '';
      wrap.style.width = `${p.offsetWidth}px`;
      wrap.style.left = `${rect.left + window.scrollX}px`;
      wrap.style.top = `${rect.top + window.scrollY}px`;
      wrap.style.transform = `scale(${rect.width / p.offsetWidth})`;
      wrap.dataset.minH = String(p.offsetHeight);
    });
    growInline();
    if (sel) {
      if (!activeBox()) {
        const b = boxes[0];
        b.ta.setSelectionRange(...sel);
        b.ta.focus({ preventScroll: true });
      }
      routeCaret();
    }
  }
  /** 打った分だけ最後の窓を伸ばす（縮むのは元の段落の高さまで）。ほかの窓は割れた所の高さのまま */
  function growInline() {
    if (!boxes.length) return;
    // auto だと textarea の既定（二行ぶん）が下限になり、一行の段落でも二行の高さに重なる。0 にしてから中身の高さを測る
    const ta0 = boxes[0].ta;
    ta0.style.height = '0px';
    const content = ta0.scrollHeight;
    boxes.forEach(({ wrap, ta }, i) => {
      const off = (boxLines[i]?.start ?? 0) * lineH;
      const minH = Number(wrap.dataset.minH) || 0;
      const h = i === boxes.length - 1 ? Math.max(minH, content - off) : minH;
      wrap.style.height = `${h}px`;
      ta.style.top = `${-off}px`;
      ta.style.height = `${Math.max(content, off + h)}px`;
    });
    pinScroll();
  }
  ui.editor.addEventListener('input', () => {
    if (!isInlineOn()) return;
    for (const b of boxes) b.ta.value = ui.editor.value;
    growInline();
  });
  // 紙面の側が動いたら（中の巻き取りも）付いて行く
  $('viewer').addEventListener('scroll', () => { if (isInlineOn()) placeInline(); }, true);
  window.addEventListener('scroll', () => { if (isInlineOn()) placeInline(); });

  /** 今の題（書名・部の名前・話の題）と、直す前の元の題 */
  function titleOf(kind, id) {
    if (kind === 'book') return state.book;
    for (const p of state.book.parts) {
      if (kind === 'part' && String(p.id) === id) return p;
      if (kind === 'episode') { const e = p.episodes.find((x) => x.id === id); if (e) return e; }
    }
    return null;
  }

  function showBookTitle() {
    $('book-title').textContent = state.book.title;
    document.title = `ビブリオ組版 ― ${state.book.title}`;
  }
  // 帯の書名と「部の名前」：紙面に題の出ない本でも、ここから直せる
  $('book-title').addEventListener('click', () => { if (state.ready && !state.busy) openTitle(null, 'book:'); });
  $('part-name').addEventListener('click', () => {
    const p = state.book?.parts[state.partIndex];
    if (state.ready && !state.busy && p?.canRename) openTitle(null, 'part:' + p.id);
  });

  // 欄の「話の題」：選んでいる段落の話の題を直す（題を紙面に出さない本でも直せる）。打ちかけの段落は先に保存する
  $('ep-name').addEventListener('click', async () => {
    const s = state.sel;
    if (!s || s.ref || !s.ep) return;
    if (ui.editor.value !== s.saved) { clearTimeout(state.timer); await save(); }
    if (state.busy || state.sel !== s || ui.editor.value !== s.saved) return;
    openTitle($('viewer').querySelector('.kh-sel'), 'episode:' + s.ep);
  });

  // ---- 見出しを開く：紙面の題（話の題・部の名前）を押すと、同じ欄で題を直す。原稿ではなく本の目録に控える ----
  function openTitle(el, ref = el.getAttribute('data-kh-title')) {
    const [kind, id] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
    const t = titleOf(kind, id);
    if (!t) return;
    state.sel = { ref, kind, id, ep: kind === 'episode' ? id : null, start: -1, end: -1, opened: t.title, saved: t.title, base: t.baseTitle };
    // 工房で作った本の話は、空にすると「題を持たない話」になる（紙面に題の行を出さない）。他は元の題へ戻る
    const emptyMeans = kind === 'episode' && state.book.native ? '空にすると、この話は題の行を出しません' : `空にすると元の題「${t.baseTitle}」へ戻ります`;
    ui.head.textContent = `${{ book: '書名', part: '部の名前' }[kind] ?? '話の題'}（${emptyMeans}）`;
    ui.editor.disabled = false;
    ui.editor.value = t.title;
    ui.revert.disabled = false;
    ui.saveState.textContent = '';
    ui.toMaki.hidden = true;
    $('ep-name').hidden = true;
    highlight();
    state.stats = measure();
    state.baseline = structuredClone(state.stats);
    showNumbers();
    if (state.mode === 'low') {
      const side = el?.closest('[data-vivliostyle-page-container]')?.getAttribute('data-vivliostyle-page-side');
      document.body.classList.remove('panel-left', 'panel-right');
      document.body.classList.add('panel-open', side === 'left' ? 'panel-right' : 'panel-left');
    }
    if (state.mode === 'wide') ui.editor.focus();
  }

  /** 題の保存（save の中から）。帯の編の名前も合わせる */
  async function saveTitle(text) {
    const s = state.sel;
    const res = await fetch(`${BASE}/api/title`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: s.kind, id: s.id, text }),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error ?? res.statusText);
    const t = titleOf(s.kind, s.id);
    t.title = j.title;
    // 選びの先頭は「扉から通して」なので、並びの番号ではなく値で探す
    if (s.kind === 'part') { const o = ui.part.querySelector(`option[value="${state.book.parts.indexOf(t)}"]`); if (o) o.textContent = j.title; }
    if (s.kind === 'book') showBookTitle();
    // 空にして元へ戻した時は、欄にも元の題を出す（打っている最中でなければ）
    if (j.title !== text.replace(/[\r\n]+/g, '').trim() && ui.editor.value === text) { ui.editor.value = j.title; text = j.title; }
    s.saved = text;
  }

  function schedule() {
    clearTimeout(state.timer);
    if (state.composing || !state.sel) return;
    ui.saveState.textContent = '入力中…';
    state.timer = setTimeout(save, Number(ui.delay.value) || 800);
  }

  async function save() {
    if (!state.sel || state.composing) return;
    const text = ui.editor.value;
    if (text === state.sel.saved) { ui.saveState.textContent = '変更なし'; return; }
    if (state.busy) { state.pending = true; return; }
    state.busy = true;
    const t0 = performance.now();
    ui.saveState.textContent = '保存して組み直し中…';
    try {
      if (state.sel.ref) {
        await saveTitle(text);
      } else {
        const res = await fetch(`${BASE}/api/para`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ep: state.sel.ep, start: state.sel.start, end: state.sel.end, expected: state.sel.saved, text }),
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error ?? res.statusText);
        state.sel.end = j.end;
        state.sel.saved = text;
      }
      const t1 = performance.now();
      await showPart(state.partIndex, { keep: true });
      const t2 = performance.now();
      state.lastTiming = `${((t2 - t0) / 1000).toFixed(2)} 秒（保存 ${((t1 - t0) / 1000).toFixed(2)}・組版と数え ${((t2 - t1) / 1000).toFixed(2)}）`;
      ui.saveState.textContent = `保存しました（${new Date().toLocaleTimeString()}）`;
      showNumbers();
    } catch (e) {
      ui.saveState.textContent = `保存できません: ${e.message}`;
    } finally {
      state.busy = false;
      if (state.pending) { state.pending = false; schedule(); }
    }
  }

  ui.editor.addEventListener('compositionstart', () => { state.composing = true; clearTimeout(state.timer); });
  ui.editor.addEventListener('compositionend', () => { state.composing = false; schedule(); });
  ui.editor.addEventListener('input', (e) => { if (!e.isComposing && !state.composing) schedule(); });
  ui.revert.addEventListener('click', () => {
    if (!state.sel) return;
    ui.editor.value = state.sel.opened;
    if (isInlineOn()) { for (const b of boxes) b.ta.value = ui.editor.value; growInline(); }
    clearTimeout(state.timer);
    save();
  });

  $('viewer').addEventListener('click', (e) => {
    // CSS の欄を開いている間は、押した所の部品の名前を出すだけ
    if (document.body.classList.contains('css-mode')) {
      e.preventDefault();
      pickOnPaper(e.target);
      return;
    }
    const el = e.target.closest?.('[data-kh-src]');
    // 本を通して見ている間は読むだけ（直すのは編を選んでから）
    if (el && state.partIndex < 0) return;
    if (el && !state.busy) return openPara(el);
    const hd = e.target.closest?.('[data-kh-title]');
    if (hd && !state.busy) openTitle(hd);
  });
  ui.panelClose.addEventListener('click', () => {
    ui.editor.blur();
    document.body.classList.remove('panel-open'); // 選んだ段落の黄色の印は残す
  });
  // 巻物へ行く前に、打ちかけの段落を保存しておく
  ui.toMaki.addEventListener('click', async (e) => {
    if (!state.sel || ui.editor.value === state.sel.saved) return;
    e.preventDefault();
    clearTimeout(state.timer);
    await save();
    location.href = ui.toMaki.href;
  });
  // トップ（本の一覧）へ戻る前にも、打ちかけの段落を保存しておく
  $('to-top').addEventListener('click', async (e) => {
    if (!state.sel || ui.editor.value === state.sel.saved) return;
    e.preventDefault();
    clearTimeout(state.timer);
    await save();
    location.href = '/';
  });
  ui.prev.addEventListener('click', () => viewer.navigateToPage('previous'));
  ui.next.addEventListener('click', () => viewer.navigateToPage('next'));
  document.addEventListener('keydown', (e) => {
    if (e.target === ui.editor || e.target === ui.delay || e.target?.classList?.contains('inline-editor')) return;
    // 右綴じ: ← で次の見開き、→ で前
    if (e.key === 'ArrowLeft') viewer.navigateToPage('left');
    if (e.key === 'ArrowRight') viewer.navigateToPage('right');
  });
  ui.part.addEventListener('change', async () => {
    // 選びの終わりの「話の一覧」「本の設定」：選びは今の編に戻し、打ちかけを保存してから移る
    const go = ui.part.value.match(/^go:(.+)$/);
    if (go) {
      ui.part.value = String(state.partIndex);
      if (state.sel && ui.editor.value !== state.sel.saved) { clearTimeout(state.timer); await save(); }
      location.href = go[1] === 'settings' ? `${BASE}/settings` : `${BASE}/maki`;
      return;
    }
    // 起動の途中（各編の頁数を数えている間）は開始頁が決まっていないので、選んだ編を覚えておき、起動の最後に開く
    if (!state.counted) { state.bootPick = Number(ui.part.value); return; }
    closeInline();
    state.sel = null; state.baseline = null;
    ui.editor.value = ''; ui.editor.disabled = true; ui.revert.disabled = true; ui.toMaki.hidden = true; $('ep-name').hidden = true;
    document.body.classList.remove('panel-open');
    ui.head.textContent = '段落をクリックすると、ここで原稿が開きます';
    ui.status.textContent = '組んでいます…';
    const t0 = performance.now();
    // 組んでいる間にまた選び直されたら、この組版は捨てられる（帯の秒は最後の一つだけが出す）
    if (!(await showPart(Number(ui.part.value)))) return;
    ui.status.textContent = `組版 ${((performance.now() - t0) / 1000).toFixed(2)} 秒`;
  });

  function parseHash() {
    const q = new URLSearchParams(location.hash.slice(1));
    const ep = q.get('ep');
    if (!ep) return null;
    const line = q.has('line') ? Number(q.get('line')) : null;
    return { ep, line: Number.isFinite(line) ? line : null };
  }

  /** 話（と原稿の行）の段落へ送って選ぶ。行がちょうど無ければ、その行より前で一番近い段落。行が無ければ話の頭 */
  async function goToAddress({ ep, line }) {
    const els = [...$('viewer').querySelectorAll(`p[data-kh-src^="${CSS.escape(ep)}:"]`)];
    if (!els.length) return;
    let target = els[0];
    if (line != null) {
      for (const el of els) if (srcKey(el).line <= line) target = el;
    }
    const pc = target.closest('[data-vivliostyle-page-container]');
    const idx = containers().indexOf(pc);
    // 組み終わった直後の頁送りは無視される事があるので、その頁が見えるまで送り直す
    for (let i = 0; i < 20; i++) {
      goToIndex(idx);
      await new Promise((r) => setTimeout(r, 150));
      if (getComputedStyle(pc).display !== 'none') break;
    }
    await openPara(target);
  }

  // ---- 起動：前付けと各編を一度ずつ組んで頁数を知り、開始頁を決める ----
  // ---- 本の CSS（横書きの本）：右の欄で直し、手を止めると保存して今の編を組み直す ----
  const css = { opened: null, saved: null, timer: 0, busy: false, pending: false };
  const cssUi = { box: $('css-box'), ed: $('css-ed'), state: $('css-state'), head: $('css-head') };
  async function openCss() {
    const r = await fetch(`${BASE}/api/css`).then((x) => x.json());
    if (r.error) { cssUi.state.textContent = r.error; return; }
    css.opened = css.saved = r.text;
    cssUi.ed.value = r.text;
    cssUi.head.textContent = `本の CSS（${r.name}${r.exists ? '' : '。まだ無い。書くと作ります'}）`;
    cssUi.state.textContent = '';
    closeInline();
    buildParts();
    resetPick();
    document.body.classList.add('css-mode', 'panel-open');
    cssUi.box.hidden = false;
    cssUi.ed.focus();
  }
  function closeCss() {
    clearTimeout(css.timer);
    saveCss();
    document.body.classList.remove('css-mode');
    cssUi.box.hidden = true;
    markPicked(null);
  }
  async function saveCss() {
    clearTimeout(css.timer);
    const text = cssUi.ed.value;
    if (text === css.saved) { if (cssUi.state.textContent === '入力中…') cssUi.state.textContent = '変更なし'; return; }
    if (css.busy || state.busy) { css.pending = true; css.timer = setTimeout(saveCss, 300); return; }
    css.busy = true;
    cssUi.state.textContent = '保存して組み直し中…';
    try {
      const res = await fetch(`${BASE}/api/css`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, expected: css.saved }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      css.saved = text;
      state.book.styles = j.styles;
      await showPart(state.partIndex, { keep: true });
      cssUi.state.textContent = `保存しました（${new Date().toLocaleTimeString()}）${j.warnings?.length ? '／' + j.warnings.map((w) => w.detail).join('、') : ''}`;
    } catch (e) {
      cssUi.state.textContent = `保存できません: ${e.message}`;
    } finally {
      css.busy = false;
      if (css.pending) { css.pending = false; if (cssUi.ed.value !== css.saved) css.timer = setTimeout(saveCss, 300); }
    }
  }
  cssUi.ed.addEventListener('input', () => {
    clearTimeout(css.timer);
    cssUi.state.textContent = '入力中…';
    css.timer = setTimeout(saveCss, Math.max(800, Number(ui.delay.value) || 800));
  });
  // Tab で字下げ（欄の外へ出ない）
  cssUi.ed.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    cssUi.ed.setRangeText('  ', cssUi.ed.selectionStart, cssUi.ed.selectionEnd, 'end');
    cssUi.ed.dispatchEvent(new Event('input'));
  });
  $('css-btn').addEventListener('click', () => (cssUi.box.hidden ? openCss() : closeCss()));
  $('css-close').addEventListener('click', closeCss);
  $('css-revert').addEventListener('click', () => {
    if (css.opened == null) return;
    cssUi.ed.value = css.opened;
    saveCss();
  });

  // ---- 部品の名前（css-parts.js）：CSS の欄を開いている間、紙面を押すとその部品の名前と書き方を出す。
  //      一覧の名前や「編集」で、今のテーマの値の見本を欄の終わりへ足す（同じ書き方が既にあればそこへ移るだけ） ----
  const Parts = window.KhCssParts;
  let picked = null;
  function markPicked(el) {
    picked?.classList.remove('kh-css-picked');
    picked = el;
    el?.classList.add('kh-css-picked');
  }
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function scrollEdTo(pos) {
    const ed = cssUi.ed;
    const line = ed.value.slice(0, pos).split('\n').length - 1;
    const lh = parseFloat(getComputedStyle(ed).lineHeight) || 18;
    ed.scrollTop = Math.max(0, line * lh - ed.clientHeight / 3);
  }
  function addRule(part, sel) {
    const ed = cssUi.ed;
    const text = ed.value;
    const have = part.text ? null : new RegExp(`(^|\\n)[ \\t]*${escRe(sel)}[ \\t]*\\{`).exec(text);
    if (have) {
      const pos = have.index + have[0].length;
      ed.focus();
      ed.setSelectionRange(pos, pos);
      scrollEdTo(pos);
      cssUi.state.textContent = `「${sel}」はもう書いてあります。その中を直してください`;
      return;
    }
    const lead = text === '' || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    const ins = `${lead}/* ${part.name} */\n${Parts.ruleText(part, sel)}\n`;
    ed.focus();
    ed.setSelectionRange(text.length, text.length);
    if (!document.execCommand('insertText', false, ins)) {
      ed.setRangeText(ins, text.length, text.length, 'end');
      ed.dispatchEvent(new Event('input'));
    }
    // 最初の値を選んでおく（そのまま数字を打てる）
    const open = ins.indexOf('{');
    const colon = ins.indexOf(':', open + 1);
    const semi = ins.indexOf(';', colon);
    if (open >= 0 && colon > 0 && semi > colon) ed.setSelectionRange(text.length + colon + 2, text.length + semi);
    ed.scrollTop = ed.scrollHeight;
    cssUi.state.textContent = `「${part.name}」の見本を足しました（今のテーマの値。数字を変えると組み直します）`;
  }
  function choicesOf(part) {
    const cs = [{ label: part.name, sel: part.sel, part }];
    if (part.more) cs.push({ label: part.more.name, sel: part.more.sel, part: part.more });
    return cs;
  }
  function showPick(found) {
    const box = $('css-pick');
    box.textContent = '';
    if (!found) {
      markPicked(null);
      const s = document.createElement('span');
      s.className = 'hint';
      s.textContent = 'ここには名前の付いた部品がありません。少し外側を押してみてください';
      box.append(s);
      return;
    }
    markPicked(found.el);
    const { part } = found;
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = part.name;
    box.append(name);
    const cs = found.choices ?? choicesOf(part);
    for (const c of cs) {
      const row = document.createElement('div');
      row.className = 'choice';
      if (cs.length > 1) {
        const l = document.createElement('span');
        l.className = 'label';
        l.textContent = c.label;
        row.append(l);
      }
      const code = document.createElement('code');
      code.textContent = c.sel;
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '編集';
      b.title = 'この部品の書き方を欄で直す（まだ書いていなければ、今の値の見本を欄の終わりに足す）';
      b.addEventListener('click', () => addRule(c.part ?? part, c.sel));
      row.append(code, b);
      box.append(row);
    }
    if (part.note) {
      const n = document.createElement('div');
      n.className = 'note';
      n.textContent = part.note;
      box.append(n);
    }
  }
  function resetPick() {
    markPicked(null);
    const box = $('css-pick');
    box.innerHTML = '<span class="hint">紙面を押すと、その部品の名前と書き方が出ます</span>';
  }
  let partsBuilt = false;
  function buildParts() {
    if (partsBuilt || !Parts) return;
    partsBuilt = true;
    const list = $('css-parts-list');
    for (const g of Parts.GROUPS) {
      const h = document.createElement('div');
      h.className = 'group';
      h.textContent = g.name;
      const row = document.createElement('div');
      row.className = 'btns';
      for (const p of g.parts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = p.name;
        b.title = `${p.sel} を欄で直す`;
        b.addEventListener('click', () => {
          showPick({ part: p, el: null });
          addRule(p, p.sel);
        });
        row.append(b);
      }
      list.append(h, row);
    }
  }
  // 紙面を押した時（CSS の欄を開いている間だけ。段落の欄は開かない）
  function pickOnPaper(target) {
    if (!Parts) return;
    showPick(Parts.find(target, $('viewer')));
  }

  async function boot() {
    const t0 = performance.now();
    state.book = await fetch(`${BASE}/api/book`).then((r) => r.json());
    if (state.book.error) throw new Error(state.book.error);
    $('css-btn').hidden = !state.book.yoko;
    // 飾りのボタン（edit-marks.js）：本の向きの記法で。紙面に直に打つ欄で打っていればその欄に、無ければ右の欄に入れる
    window.KhMarks?.buildButtons($('deco'), !!state.book.yoko, () => activeBox()?.ta ?? ui.editor, (msg) => { ui.saveState.textContent = msg; });
    await dropMissingCovers();
    applyLayout();
    VIEW_OPTS.zoom = fitZoom();
    showBookTitle();
    $('part-name').hidden = !state.book.parts.some((p) => p.canRename);
    $('to-list').href = BASE + '/maki';
    $('to-settings').href = BASE + '/settings';
    // 編の選びの先頭は、ほかの画面へ（スマホの形では帯の「一覧」「設定」が隠れるので、ここからも行けるように）。
    // 続けて前付け（扉・目次）と各編。区切りの線は Android では選べない一行（丸の印つき）になって間延びするので置かない
    ui.part.append(new Option('話の一覧へ', 'go:list'), new Option('本の設定へ', 'go:settings'), new Option('扉から通して', '-1'));
    state.book.parts.forEach((p, i) => ui.part.append(new Option(p.title, String(i))));
    ui.part.value = '-1'; // 先頭（話の一覧へ）を出さない。編を組むと、その編に替わる
    ui.status.textContent = '頁数を数えています…';
    const firstShown = { at: null };
    await exclusive(async () => {
      await load(state.book.front, 1);
      state.frontCount = containers().length;
      recomputeStarts();
      for (let i = 0; i < state.book.parts.length; i++) {
        const p = state.book.parts[i];
        await load(partDocs(p), state.starts[i]);
        state.counts[i] = containers().length;
        recomputeStarts();
      }
      state.counted = true;
    });
    // 住所 #ep=<話id>&line=<原稿の行> が付いていれば、その話の編と頁を開き、その段落を選ぶ（巻物の「見開きで見る」から）。
    // 起動の途中で編が選ばれていたら、そちらを開く
    const want = state.bootPick == null ? parseHash() : null;
    const wantPart = want ? state.book.parts.findIndex((p) => p.episodes.some((e) => e.id === want.ep)) : -1;
    const shown = await showPart(state.bootPick ?? (wantPart >= 0 ? wantPart : 0));
    if (shown && wantPart >= 0) await goToAddress(want);
    if (!shown) await queue; // 後から選ばれた編が組み終わるまで待ってから、帯に秒を出す
    firstShown.at = performance.now();
    state.bootMs = firstShown.at - t0;
    ui.status.textContent = `起動 ${(state.bootMs / 1000).toFixed(2)} 秒`;
    if (state.book.source.changedOriginals.length) {
      ui.status.textContent += `／元の原稿が写した後に変わっています: ${state.book.source.changedOriginals.length} 話`;
    }
    state.ready = true;
  }
  boot().catch((e) => { ui.status.textContent = `起動できません: ${e.message}`; console.error(e); });
})();
