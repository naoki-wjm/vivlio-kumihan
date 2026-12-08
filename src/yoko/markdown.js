// 横書きの本の原稿（Markdown）→ HTML。
// 心臓部は VFM（Vivliostyle Flavored Markdown。@vivliostyle/cli が中で使う物と同じ）。
// その前に「見本の本で手で直していた事」を道具が面倒を見る（preprocess）。前処理は行の数を変えない
// （紙面の段落から原稿の行へ戻れるように。段落には data-kh-src="章id:行" を付ける。行は原稿のファイルの 0 始まり）。
import { stringify } from '@vivliostyle/vfm';
import { escapeHtml } from '../ruby.js';
import { rehypeSpeakers } from './speakers.js';

/**
 * コードの外の字だけに fn を当てる。囲みのコード（``` と ~~~）と、行の中のコード（`…`）は触らない。
 * fn(line, info) は一行ずつ。info.inFence は囲みの中か
 */
export function mapOutsideCode(text, fn) {
  const lines = text.split('\n');
  let fence = null; // 開いた囲みの印（``` か ~~~ と長さ）
  return lines.map((line, i) => {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && /^\s{0,3}[`~]+\s*$/.test(line)) fence = null;
      return line;
    }
    if (m) { fence = m[1]; return line; }
    // 行の中のコードを避けて当てる
    const parts = line.split(/(`+[^`]*`+)/);
    return parts.map((s, k) => (k % 2 === 1 ? s : fn(s, { index: i }))).join('');
  }).join('\n');
}

/** 青空文庫式のルビ（｜漢字《かんじ》・|漢字《かんじ》・漢字《かんじ》）を VFM のルビ {漢字|かんじ} に */
export function aozoraRubyToVfm(s) {
  return s
    .replace(/[|｜]([^|｜《》\n]+?)《([^《》\n]+?)》/g, (_, base, rt) => `{${base}|${rt}}`)
    .replace(/([\p{Script=Han}々〆ヶ]+)《([^《》\n]+?)》/gu, (_, base, rt) => `{${base}|${rt}}`);
}

/** Obsidian の書き方（保管庫の原稿）を、組める形に */
export function obsidianToMd(s, { images = 'images' } = {}) {
  return s
    // 絵の埋め込み ![[絵.png|200]] → ![](images/絵.png)
    .replace(/!\[\[([^\]|#]+?)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, file, alt) => {
      const isImg = /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(file.trim());
      if (!isImg) return '';
      const a = alt && !/^\d+(x\d+)?$/.test(alt.trim()) ? alt.trim() : '';
      return `![${a}](${images}/${encodeURI(file.trim().split('/').pop())})`;
    })
    // ノートの間のリンク [[名前|見せる字]] → 見せる字、[[名前]] → 名前（紙では飛び先が無いので字だけ）
    .replace(/\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias ?? target.split('#')[0].split('/').pop())
    // コメント %%…%%（一行の中だけ）
    .replace(/%%.*?%%/g, '')
    // ハイライト ==字== → <mark>
    .replace(/==([^=\n]+?)==/g, '<mark>$1</mark>');
}

/** 青空文庫式の注記のうち、横書きでも意味のある物 */
export function aozoraNotesToHtml(s) {
  return s
    // ［＃地付き］その行を右へ寄せる（署名など）
    .replace(/^((?:>\s?)*)［＃地付き］(.*)$/, (_, q, t) => `${q}<span class="kh-chitsuki">${t}</span>`)
    .replace(/^［＃改ページ］\s*$/, '<div class="kh-page-break"></div>')
    .replace(/^［＃改丁］\s*$/, '<div class="kh-page-break kh-recto"></div>')
    // ［＃話者ここまで］名前だけの行で開いた吹き出しを、ここで閉じる
    .replace(/^［＃話者ここまで］\s*$/, '<div class="kh-speaker-end"></div>')
    .replace(/^\\newpage\s*$/, '<div class="kh-page-break"></div>');
}

/**
 * 原稿の本文（フロントマターを外した物）の前処理。行の数は変えない。
 * opts.obsidian: Obsidian の書き方を直すか（既定 true）
 */
export function preprocess(body, opts = {}) {
  let text = body.replace(/\r\n?/g, '\n');
  // Obsidian のコメントの塊（%% から %% まで、行をまたぐ）は、行の数を保って空にする
  text = text.replace(/%%[\s\S]*?%%/g, (m) => m.replace(/[^\n]/g, ''));
  text = mapOutsideCode(text, (s) => {
    let t = s;
    if (opts.obsidian !== false) t = obsidianToMd(t, opts);
    // 字下げを足すのは、記法を直す前の原稿の字で見る（注記・ルビの形に化ける前）
    if (opts.indentFill) t = fillIndent(t, opts.speakers);
    t = aozoraRubyToVfm(t);
    t = aozoraNotesToHtml(t);
    t = keepLeadingIdeographicSpace(t);
    return t;
  });
  return text;
}

/**
 * 字下げの無い地の文の行の頭に全角空白を一つ足す（本の設定 paragraph: "indent-fill"。小説の形で、
 * 原稿に字下げのある章と無い章が混じる本を揃える）。行の数は変えない（原稿の行の印がずれない）。
 * 足さない行：空行・もう空白で始まる行・会話（「『（）・見出し・引用・箇条書き・表・注記・HTML・話者の名前で始まる行
 */
export function fillIndent(s, speakers = null) {
  const names = (Array.isArray(speakers) ? speakers : []).map((x) => x?.name).filter(Boolean);
  return s.split('\n').map((line) => {
    if (!line || /^[\s　#>\-*+|`［「『（(\d<!\[：:=$%{｛〈《【―—…]/.test(line)) return line;
    if (names.some((n) => line.startsWith(n))) return line;
    return '　' + line;
  }).join('\n');
}

/**
 * 行頭の全角空白を守る。VFM（hardLineBreaks）は改行の後ろの全角空白を捨てるので、字の印で包む
 * （見本の本で毎回 preprocess に書いていた回避策 hardspace と同じ）
 */
export function keepLeadingIdeographicSpace(s) {
  return s.replace(/^((?:>\s?)*)(　+)/, (_, q, sp) => `${q}<span class="kh-sp">${sp}</span>`);
}

/**
 * rehype の差し込み：Obsidian の囲み（> [!note] 題）を <aside class="kh-callout kh-callout-note"> に。
 * 題が無ければ種類の名前（note・warning…）を題にはせず、題の行を出さない
 */
function rehypeCallouts() {
  return () => (tree) => {
    walk(tree, (node) => {
      if (node.type !== 'element' || node.tagName !== 'blockquote') return;
      const p = node.children?.find((c) => c.type === 'element');
      if (!p || p.tagName !== 'p') return;
      const t = p.children?.[0];
      if (t?.type !== 'text') return;
      const m = t.value.match(/^\[!([A-Za-z-]+)\][+-]?[ \t]*([^\n]*)/);
      if (!m) return;
      const kind = m[1].toLowerCase();
      const rest = t.value.slice(m[0].length).replace(/^\n/, '');
      // 題の行の後ろ（<br> の後ろ）は中身
      const brAt = p.children.findIndex((c) => c.type === 'element' && c.tagName === 'br');
      let titleNodes; let bodyNodes;
      if (rest) { titleNodes = m[2] ? [{ type: 'text', value: m[2] }] : []; bodyNodes = [{ type: 'text', value: rest }, ...p.children.slice(1)]; }
      else if (brAt > 0) { titleNodes = [{ type: 'text', value: m[2] }, ...p.children.slice(1, brAt)]; bodyNodes = p.children.slice(brAt + 1); }
      else { titleNodes = [{ type: 'text', value: m[2] }, ...p.children.slice(1)]; bodyNodes = []; }
      if (bodyNodes[0]?.type === 'text') bodyNodes[0] = { ...bodyNodes[0], value: bodyNodes[0].value.replace(/^\n/, '') };
      const kids = [];
      if (titleNodes.some((n) => n.type !== 'text' || n.value.trim())) kids.push({ type: 'element', tagName: 'p', properties: { className: ['kh-callout-title'] }, children: titleNodes, position: p.position });
      if (bodyNodes.some((n) => n.type !== 'text' || n.value.trim())) kids.push({ ...p, children: bodyNodes });
      node.tagName = 'aside';
      node.properties = { ...(node.properties ?? {}), className: ['kh-callout', `kh-callout-${kind}`] };
      node.children = [...kids, ...node.children.slice(node.children.indexOf(p) + 1)];
    });
  };
}

/** rehype の差し込み：短いコードの塊（15 行まで）に印 kh-pre-short（紙で頁をまたがせない）。題つきの塊は包みの figure にも */
function rehypeShortCode(max = 15) {
  const textOf = (n) => (n.type === 'text' ? n.value : (n.children ?? []).map(textOf).join(''));
  const mark = (n) => { n.properties ??= {}; n.properties.className = [...[].concat(n.properties.className ?? []), 'kh-pre-short']; };
  return () => (tree) => {
    walk(tree, (node, parent) => {
      if (node.type !== 'element' || node.tagName !== 'pre') return;
      const lines = textOf(node).replace(/\n$/, '').split('\n').length;
      if (lines > max) return;
      mark(node);
      if (parent?.type === 'element' && parent.tagName === 'figure') mark(parent);
    });
  };
}

/**
 * rehype の差し込み：昔の本で原稿に手で書いた HTML の型を、道具の型に付け替える
 * （aside.callout(-note|-warning…) → kh-callout、div.page-break → kh-page-break）。
 * あわせて、行頭の全角空白で始まる段落に kh-lead-sp（字下げを道具が足さない印）
 */
function rehypeLegacyClasses() {
  const MAP = { callout: 'kh-callout', 'page-break': 'kh-page-break' };
  return () => (tree) => {
    walk(tree, (node) => {
      if (node.type !== 'element') return;
      const cls = [].concat(node.properties?.className ?? []).map(String);
      if (cls.length) {
        const add = [];
        for (const c of cls) {
          if (MAP[c]) add.push(MAP[c]);
          const m = /^callout-([\w-]+)$/.exec(c);
          if (m) add.push(`kh-callout-${m[1]}`);
        }
        if (add.length) node.properties.className = [...new Set([...cls, ...add])];
      }
      if (node.tagName === 'p') {
        const first = node.children?.[0];
        const sp = first?.type === 'element' && first.tagName === 'span' && [].concat(first.properties?.className ?? []).includes('kh-sp');
        const txt = first?.type === 'text' && /^[　]/.test(first.value);
        if (sp || txt) node.properties.className = [...[].concat(node.properties.className ?? []), 'kh-lead-sp'];
      }
    });
  };
}

/** hast の木を歩く */
function walk(node, fn, parent = null) {
  fn(node, parent);
  if (node.children) for (const c of node.children) walk(c, fn, node);
}

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'table', 'pre', 'figure', 'div', 'dl', 'hr', 'math', 'aside']);

/**
 * rehype の差し込み：段落などの塊に、原稿の行の印を付ける（data-kh-src="章id:始まりの行"、data-kh-src-end="終わりの行"）。
 * li・blockquote の中の p にも付ける（いちばん内側の塊を押した時、その行へ）
 */
function markSource({ srcId, lineOffset }) {
  return () => (tree) => {
    walk(tree, (node) => {
      if (node.type !== 'element' || !BLOCKS.has(node.tagName) || !node.position?.start) return;
      if (node.tagName === 'math' && node.properties?.display !== 'block') return;
      node.properties ??= {};
      node.properties.dataKhSrc = `${srcId}:${lineOffset + node.position.start.line - 1}`;
      if (node.position.end) node.properties.dataKhSrcEnd = String(lineOffset + node.position.end.line - 1);
    });
  };
}

/**
 * Markdown → HTML の断片（<section> の並び）。
 * opts: { srcId, lineOffset, hardLineBreaks, math, footnote, obsidian, images }
 */
export function markdownToHtml(body, opts = {}) {
  const md = preprocess(body, opts);
  const vfmOpts = {
    partial: true,
    hardLineBreaks: opts.hardLineBreaks ?? true,
    math: opts.math ?? true,
    mathRenderer: 'mathml',
    disableFormatHtml: true,
    captionlessImagePolicy: 'figure',
    footnote: opts.footnote ?? 'gcpm',
  };
  const extra = [[rehypeCallouts()], [rehypeShortCode()], [rehypeLegacyClasses()]];
  if (opts.speakers?.length) extra.push([rehypeSpeakers(opts.speakers, { iconHref: opts.iconHref, faces: opts.speakerFaces })]);
  if (opts.srcId) extra.push([markSource({ srcId: opts.srcId, lineOffset: opts.lineOffset ?? 0 })]);
  vfmOpts.editPlugins = (p) => ({ ...p, hastPlugins: [...p.hastPlugins, ...extra] });
  try {
    return String(stringify(md, vfmOpts));
  } catch (e) {
    // editPlugins の形が合わない版の VFM なら、印なしで組む
    if (/editPlugins|hastPlugins|not iterable/.test(String(e?.message))) {
      delete vfmOpts.editPlugins;
      return String(stringify(md, vfmOpts));
    }
    throw e;
  }
}

/** 原稿の頭の見出し（# 一つ）を探す。章の題として使い、二重に出さないため */
export function leadingH1(body) {
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    const m = line.match(/^#\s+(.+?)\s*#*\s*$/);
    return m ? m[1] : null;
  }
  return null;
}

export { escapeHtml };
