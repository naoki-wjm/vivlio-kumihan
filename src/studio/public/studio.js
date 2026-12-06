// 組版の画面。Vivliostyle の CoreViewer で一編を組み、段落をクリックすると原稿が開く。
// 手を止めると写しへ保存し、その編だけ組み直して、行の数字を出す。
(() => {
  'use strict';
  const V = window.Vivliostyle;
  const $ = (id) => document.getElementById(id);
  const ui = {
    part: $('part'), prev: $('prev'), next: $('next'), pageinfo: $('pageinfo'), status: $('status'), delay: $('delay'),
    head: $('para-head'), editor: $('editor'), revert: $('revert'), saveState: $('save-state'),
    nLines: $('n-lines'), nLast: $('n-last'), nRoom: $('n-room'), nPages: $('n-pages'), nEnd: $('n-end'), nDelta: $('n-delta'), nTime: $('n-time'),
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
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { VIEW_OPTS.zoom = fitZoom(); viewer.setOptions({ zoom: VIEW_OPTS.zoom }); }, 200);
  });
  const viewer = new V.CoreViewer(
    { viewportElement: $('viewer'), userAgentRootURL: `${location.origin}/` },
    VIEW_OPTS,
  );
  window.__viewer = viewer;
  viewer.addListener('nav', (p) => {
    if (typeof p.epage === 'number') state.epage = p.epage;
    showPageInfo();
  });
  viewer.addListener('error', (p) => console.warn('vivliostyle', p?.content));

  /** 文書を読み込み、組み終わるまで待つ */
  function load(urls, startPage) {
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
      viewer.loadDocument(docs, { authorStyleSheet: state.book.styles.map((url) => ({ url: location.origin + url })) }, VIEW_OPTS);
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
      const pitch = ar.width / state.book.layout.linesPerPage;
      const lines = new Map(); // 行番号 → 字数
      const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let n;
      while ((n = walker.nextNode())) {
        const parent = n.parentElement;
        if (!parent || parent.closest('rt, rp')) continue;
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
  function firstText(el) {
    return document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
  }

  const pageNo = (idx) => state.starts[state.partIndex] + idx;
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
  function measure() {
    const pcs = containers();
    const L = state.book.layout;
    const out = { pages: pcs.length, firstPage: pageNo(0), lastPage: pageNo(pcs.length - 1), endLine: null, para: null };
    // 編の最後の頁（本文の載った最後の頁）
    for (let i = pcs.length - 1; i >= 0; i--) {
      const m = lineMap(pcs[i]);
      if (m && m.size) { out.endLine = Math.max(...m.keys()); out.endPageIndex = i; break; }
    }
    if (state.sel) {
      const keys = [];
      let firstIdx = null;
      pcs.forEach((pc, i) => {
        if (!pc.querySelector('[data-kh-src]')) return;
        const frs = [...pc.querySelectorAll('[data-kh-src]')].filter(inSel);
        if (!frs.length) return;
        if (firstIdx == null) firstIdx = i;
        const m = lineMap(pc, (el) => { const p = el.closest('[data-kh-src]'); return p && inSel(p); });
        for (const [line, chars] of [...m.entries()].sort((a, b) => a[0] - b[0])) keys.push({ page: i, line, chars });
      });
      if (keys.length) {
        const last = keys.at(-1);
        const pageMap = lineMap(pcs[last.page]);
        const used = Math.max(...pageMap.keys());
        out.para = {
          lines: keys.length,
          lastChars: last.chars,
          pages: [...new Set(keys.map((k) => k.page))],
          lastPage: last.page,
          lastLine: last.line,
          room: L.linesPerPage - used,
          firstIdx,
        };
      }
    }
    return out;
  }

  function showNumbers() {
    const s = state.stats;
    const L = state.book.layout;
    if (!s) return;
    const p = s.para;
    if (p) {
      ui.nLines.textContent = `${p.lines} 行`;
      ui.nLast.textContent = `${p.lastChars} 字 ／ ${L.charsPerLine}`;
      const where = p.pages.length > 1 ? `p.${pageNo(p.pages[0])}→p.${pageNo(p.pages.at(-1))} にまたがる。` : `p.${pageNo(p.lastPage)}。`;
      ui.nRoom.textContent = `${where}段落の終わりは ${p.lastLine} 行目、頁にあと ${p.room} 行`;
    } else {
      ui.nLines.textContent = ui.nLast.textContent = ui.nRoom.textContent = '－';
    }
    ui.nPages.textContent = `${s.pages} 頁（p.${s.firstPage}〜p.${s.lastPage}、章扉を含む）`;
    ui.nEnd.textContent = s.endLine == null ? '－' : `p.${pageNo(s.endPageIndex)} の ${s.endLine} 行目 ／ ${L.linesPerPage}`;
    const b = state.baseline;
    if (b && s.endLine != null && b.endLine != null) {
      const total = (s.endPageIndex - b.endPageIndex) * L.linesPerPage + (s.endLine - b.endLine);
      const dp = s.pages - b.pages;
      const sign = (n) => (n > 0 ? `+${n}` : `${n}`);
      const paraD = p && b.para ? `段落 ${sign(p.lines - b.para.lines)} 行・` : '';
      ui.nDelta.innerHTML = `${paraD}編の終わり <span class="${total > 0 ? 'up' : total < 0 ? 'down' : ''}">${sign(total)} 行</span>・頁数 ${sign(dp)}`;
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
    for (const el of $('viewer').querySelectorAll('[data-kh-src]')) if (inSel(el)) el.classList.add('kh-sel');
  }

  function goToIndex(idx) {
    const n = containers().length;
    state.epage = Math.max(0, Math.min(n - 1, idx));
    viewer.navigateToPage('epage', state.epage);
    showPageInfo();
  }

  /** 編を組む。keep: 組み直しの時は、選んでいる段落の頁（無ければ見ていた頁）へ戻る */
  async function showPart(index, { keep = false } = {}) {
    const part = state.book.parts[index];
    const prevEpage = state.epage;
    state.partIndex = index;
    ui.part.value = String(index);
    await load([part.cover, part.body], state.starts[index]);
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
  }

  function recomputeStarts() {
    let s = 1 + state.frontCount;
    state.book.parts.forEach((p, i) => {
      if (s % 2 === 0) s++; // 章扉は奇数頁から
      state.starts[i] = s;
      s += state.counts[i] ?? 0;
    });
  }

  // ---- 段落を開く・保存する ----
  async function openPara(el) {
    const { ep, line } = srcKey(el);
    const r = await fetch(`/api/para?ep=${encodeURIComponent(ep)}&start=${line}&end=${line}`).then((x) => x.json());
    state.sel = { ep, start: line, end: line, opened: r.text, saved: r.text, title: r.title };
    ui.head.textContent = `${r.title}（原稿 ${line + 1} 行目）`;
    ui.editor.disabled = false;
    ui.editor.value = r.text;
    ui.revert.disabled = false;
    ui.saveState.textContent = '';
    highlight();
    state.stats = measure();
    state.baseline = structuredClone(state.stats);
    showNumbers();
    ui.editor.focus();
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
      const res = await fetch('/api/para', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ep: state.sel.ep, start: state.sel.start, end: state.sel.end, expected: state.sel.saved, text }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      state.sel.end = j.end;
      state.sel.saved = text;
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
    clearTimeout(state.timer);
    save();
  });

  $('viewer').addEventListener('click', (e) => {
    const el = e.target.closest?.('[data-kh-src]');
    if (el && !state.busy) openPara(el);
  });
  ui.prev.addEventListener('click', () => viewer.navigateToPage('previous'));
  ui.next.addEventListener('click', () => viewer.navigateToPage('next'));
  document.addEventListener('keydown', (e) => {
    if (e.target === ui.editor || e.target === ui.delay) return;
    // 右綴じ: ← で次の見開き、→ で前
    if (e.key === 'ArrowLeft') viewer.navigateToPage('left');
    if (e.key === 'ArrowRight') viewer.navigateToPage('right');
  });
  ui.part.addEventListener('change', async () => {
    state.sel = null; state.baseline = null;
    ui.editor.value = ''; ui.editor.disabled = true; ui.revert.disabled = true;
    ui.head.textContent = '段落をクリックすると、ここで原稿が開きます';
    ui.status.textContent = '組んでいます…';
    const t0 = performance.now();
    await showPart(Number(ui.part.value));
    ui.status.textContent = `組版 ${((performance.now() - t0) / 1000).toFixed(2)} 秒`;
  });

  // ---- 起動：前付けと各編を一度ずつ組んで頁数を知り、開始頁を決める ----
  async function boot() {
    const t0 = performance.now();
    state.book = await fetch('/api/book').then((r) => r.json());
    VIEW_OPTS.zoom = fitZoom();
    document.title = `組版工房 ― ${state.book.title}`;
    state.book.parts.forEach((p, i) => ui.part.append(new Option(p.title, String(i))));
    ui.status.textContent = '頁数を数えています…';
    await load(state.book.front, 1);
    state.frontCount = containers().length;
    const firstShown = { at: null };
    recomputeStarts();
    for (let i = 0; i < state.book.parts.length; i++) {
      const p = state.book.parts[i];
      await load([p.cover, p.body], state.starts[i]);
      state.counts[i] = containers().length;
      recomputeStarts();
    }
    await showPart(0);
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
