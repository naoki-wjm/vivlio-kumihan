// 組むだけ（PDF にしない）で頁割りを調べる。
// Vivliostyle CLI の preview サーバーを立て、puppeteer で viewer を開いて、組み終わるまでの時間と、
// 各話の始まり（data-kh-ep-start の段落）が何頁の何行目に来たかを読む。
import path from 'node:path';
import { spawn } from 'node:child_process';

const now = () => performance.now();

function startPreview({ root, configFile, browser, port }) {
  return new Promise((resolve, reject) => {
    const cli = path.join(root, 'node_modules', '@vivliostyle', 'cli', 'dist', 'cli.js');
    const args = [cli, 'preview', '-c', configFile, '--no-open-viewer', '--port', String(port)];
    if (browser) args.push('--executable-browser', browser);
    const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, FORCE_COLOR: '0' } });
    let buf = '';
    const onData = (d) => {
      buf += d.toString();
      const m = buf.match(/https?:\/\/[^\s"']+__vivliostyle-viewer[^\s"']*/);
      if (m) resolve({ child, url: m[0] });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => reject(new Error(`preview が終了しました（${code}）\n${buf.slice(-2000)}`)));
  });
}

/**
 * @returns {Promise<{ serverMs:number, layoutMs:number, pageCount:number, starts:object[], lastLines:object[] }>}
 */
export async function inspectLayout({ root, configFile, browser, port = 13190, lineCountTolerance = 0.3 }) {
  const t0 = now();
  const { child, url } = await startPreview({ root, configFile, browser, port });
  const serverMs = now() - t0;
  const { default: puppeteer } = await import('puppeteer-core');
  const b = await puppeteer.launch({ executablePath: browser, headless: true, args: ['--no-sandbox'] });
  try {
    const page = await b.newPage();
    await page.setViewport({ width: 1600, height: 1200 });
    const t1 = now();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.coreViewer, { timeout: 120000 });
    await page.waitForFunction(() => window.coreViewer.readyState === 'complete', { timeout: 300000, polling: 100 });
    const layoutMs = now() - t1;
    const result = await page.evaluate((tol) => {
      const containers = [...document.querySelectorAll('[data-vivliostyle-page-container]')];
      const starts = [];
      const lastLines = [];
      containers.forEach((pc, i) => {
        // viewer は今の頁以外を隠しているので、測る間だけ見せる
        const saved = pc.style.display;
        pc.style.display = 'block';
        try { measure(pc, i); } finally { pc.style.display = saved; }
      });
      function measure(pc, i) {
        // page-area-container が版面（@page の余白の内側）。page-area の方は余白ぶんの枠を含む
        const area = pc.querySelector('[data-vivliostyle-page-area-container]');
        if (!area) return;
        const ps = [...area.querySelectorAll('p')];
        if (!ps.length) return;
        // 行の位置: 頁の中の全テキストの行（縦組みなので x の中心）を集め、版面の右端から行送りで数える
        const markers = [...area.querySelectorAll('[data-kh-ep-start]')];
        const rectOfFirstChar = (el) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let n;
          while ((n = walker.nextNode())) {
            if (n.parentElement.closest('rt')) continue;
            const idx = n.data.search(/\S/);
            if (idx < 0) continue;
            const r = document.createRange();
            r.setStart(n, idx);
            r.setEnd(n, idx + 1);
            const rect = r.getClientRects()[0];
            if (rect) return rect;
          }
          return null;
        };
        // 版面の右端（＝1 行目の行の箱の右端）と行送り（px）
        const ar = area.getBoundingClientRect();
        // viewer は頁を拡大縮小して見せるので、CSS の行送りに倍率を掛ける
        const scale = pc.getBoundingClientRect().width / (pc.offsetWidth || 1);
        const lh = parseFloat(getComputedStyle(ps[0]).lineHeight) * scale;
        for (const m of markers) {
          const rect = rectOfFirstChar(m);
          if (!rect) continue;
          const center = (rect.left + rect.right) / 2;
          const line = (ar.right - center) / lh + 0.5;
          starts.push({ id: m.getAttribute('data-kh-ep-start'), pageIndex: i, line: Math.round(line), lineRaw: Math.round(line * 100) / 100 });
        }
        // 頁の最後の行（縦組みでいちばん左）
        let minCenter = Infinity;
        for (const p of ps) {
          for (const r of p.getClientRects()) {
            if (r.width === 0) continue;
            minCenter = Math.min(minCenter, (r.left + r.right) / 2);
          }
        }
        if (minCenter < Infinity) lastLines.push({ pageIndex: i, line: Math.round((ar.right - minCenter) / lh + 0.5) });
      }
      return { pageCount: containers.length, starts, lastLines };
    }, lineCountTolerance);
    return { serverMs, layoutMs, ...result };
  } finally {
    await b.close();
    child.kill();
  }
}
