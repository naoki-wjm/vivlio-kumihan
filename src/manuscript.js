// 原稿フォルダを読み、並び順を決め、話ごとの中身を取り出す。
import { NO_TITLE } from './contents.js';
import fs from 'node:fs';
import path from 'node:path';
import { convertInline, CUT_RE, parseFigureNote, FIG_NOTE_ANY } from './ruby.js';

/** フロントマターを外し、簡単な YAML（スカラーと文字列の配列）だけ読む */
export function splitFrontmatter(raw) {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { meta: {}, body: text, bodyLine: 0 };
  const meta = {};
  let listKey = null;
  for (const line of m[1].split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) {
      meta[listKey].push(unquote(item[1]));
      continue;
    }
    const kv = line.match(/^([^:\s][^:]*):\s*(.*)$/);
    if (!kv) continue;
    const [, key, value] = kv;
    if (value === '') {
      meta[key] = [];
      listKey = key;
    } else {
      meta[key] = unquote(value);
      listKey = null;
    }
  }
  // bodyLine: 本文の 1 行目が、ファイルの何行目（0 始まり）に当たるか
  return { meta, body: text.slice(m[0].length), bodyLine: (m[0].match(/\n/g) ?? []).length };
}

function unquote(s) {
  const t = s.trim();
  if (/^".*"$/.test(t) || /^'.*'$/.test(t)) return t.slice(1, -1);
  return t;
}

/** [[link]] / [[path/link|alias]] から、拡張子なしのファイル名を取り出す */
function wikiTarget(s) {
  const target = s.split('|')[0].split('#')[0];
  return path.basename(target).replace(/\.md$/i, '');
}

/** 目次ノートの、指定の見出しの下（同格以上の見出しまで）にあるリンクを順に返す */
export function readTocNote(file, heading) {
  const { body } = splitFrontmatter(fs.readFileSync(file, 'utf8'));
  const lines = body.split('\n');
  const names = [];
  let level = 0;
  for (const line of lines) {
    const h = line.match(/^(#{1,6})\s+(.*?)\s*$/);
    if (h) {
      if (level && h[1].length <= level) break;
      if (!level && h[2] === heading) level = h[1].length;
      continue;
    }
    if (!level) continue;
    for (const m of line.matchAll(/(?<!!)\[\[([^\]]+)\]\]/g)) names.push(wikiTarget(m[1]));
  }
  if (!level) throw new Error(`目次ノートに見出し「${heading}」が見つかりません: ${file}`);
  return names;
}

function matchPart(part, file) {
  const { match } = part;
  if (!match) return true;
  if (match.tag && !(file.meta.tags ?? []).includes(match.tag)) return false;
  if (match.filename && !new RegExp(match.filename, 'u').test(file.name)) return false;
  return true;
}

/**
 * 本の設定から、編と話の一覧を作る。
 * 並び順: 設定の source.order → 目次ノートのリンク順 → ファイル名順
 */
export function loadManuscripts(book, warn, dir = book.source.dir) {
  const src = book.source;
  const all = fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .map((f) => {
      const full = path.join(dir, f);
      const raw = fs.readFileSync(full, 'utf8');
      const { meta, body, bodyLine } = splitFrontmatter(raw);
      return { name: f.replace(/\.md$/i, ''), path: full, meta, body, bodyLine };
    });
  const byName = new Map(all.map((f) => [f.name, f]));

  let order;
  let orderSource;
  // 工房で作った本：目録（contents.json）の並び順。どの部に入るかも目録が決める
  const native = Array.isArray(book.contents?.order) ? book.contents.order : null;
  const partOf = new Map((native ?? []).flatMap((o) => (o.episodes ?? []).map((n) => [n, String(o.part)])));
  if (native) {
    order = [...partOf.keys()];
    orderSource = '目録の並び順';
  } else if (Array.isArray(src.order) && src.order.length) {
    order = src.order.map((n) => n.replace(/\.md$/i, ''));
    orderSource = '設定の order';
  } else if (src.tocNote) {
    order = readTocNote(src.tocNote, src.tocHeading ?? '本文');
    orderSource = '目次ノートのリンク順';
  } else {
    order = all.map((f) => f.name).sort((a, b) => a.localeCompare(b, 'ja'));
    orderSource = 'ファイル名順';
  }

  const requireTags = src.requireTags ?? [];
  const parts = (book.parts?.length ? book.parts : [{ id: 'main', title: book.title }]).map((p) => ({ ...p, episodes: [] }));
  const seen = new Set();
  for (const name of order) {
    const file = byName.get(name);
    if (!file) {
      if (orderSource !== '目次ノートのリンク順') warn('missing-file', name);
      continue;
    }
    if (seen.has(name)) continue;
    if (!requireTags.every((t) => (file.meta.tags ?? []).includes(t))) continue;
    const part = native ? parts.find((p) => String(p.id) === partOf.get(name)) : parts.find((p) => matchPart(p, file));
    if (!part) continue;
    seen.add(name);
    part.episodes.push(file);
  }

  // prev: があれば、並び順と食い違っていないかを見るだけ見る
  const flat = parts.flatMap((p) => p.episodes);
  flat.forEach((ep, i) => {
    const prev = ep.meta.prev;
    if (!prev) return;
    const expected = i > 0 ? flat[i - 1].name : null;
    const got = wikiTarget(String(prev).replace(/^\[\[|\]\]$/g, ''));
    if (expected && got !== expected) warn('prev-mismatch', `${ep.name}: prev=${got} / 並び順の前=${expected}`);
  });

  const titleRe = src.titleFromFilename ? new RegExp(src.titleFromFilename, 'u') : null;
  let serial = 0;
  for (const [pi, part] of parts.entries()) {
    part.index = pi + 1;
    for (const [ei, ep] of part.episodes.entries()) {
      ep.partIndex = pi + 1;
      ep.index = ei + 1;
      ep.serial = ++serial;
      ep.id = `${String(pi + 1).padStart(2, '0')}-${String(ei + 1).padStart(2, '0')}`;
      const m = titleRe?.exec(ep.name);
      // 元の題（ファイル名から）と、目録に控えた直し
      ep.baseTitle = m ? m[1] : native ? NO_TITLE : ep.name;
      ep.title = book.contents?.episodes?.[ep.name] ?? ep.baseTitle;
    }
  }
  return { parts, orderSource };
}

/**
 * 本文を段落の配列（HTML 文字列）にする。
 * 空行は「段落の区切り」とみなして紙面では空けない（blankLines: "keep" なら空き行を残す）。
 * 空行のない原稿（一行一段落）も、行ごとに段落になる。
 * figure(fig, mark): 絵の注記の所に置く HTML を返す（無ければ改ページだけ）。fig は ruby.js の parseFigureNote の形、mark は段落の目印の属性
 */
export function bodyToHtml(body, { blankLines = 'collapse', combineMarks = false, srcId = null, lineOffset = 0, figure = null } = {}, warn = () => {}) {
  const out = [];
  let pendingBlank = false;
  body.split('\n').forEach((rawLine, i) => {
    const line = rawLine.replace(/[ \t\r]+$/, '');
    if (!line.trim()) {
      pendingBlank = out.length > 0;
      return;
    }
    if (pendingBlank && blankLines === 'keep') out.push('<p class="blank"></p>');
    pendingBlank = false;
    // 段落の目印: どの原稿の何行目（0 始まり、フロントマター込み）か。頁で分かれた断片の全部に写る
    const mark = srcId ? ` data-kh-src="${srcId}:${lineOffset + i}"` : '';
    const html = convertInline(line, warn, { combineMarks });
    // 切れ目：改ページ（組は undefined）と絵の注記（組は注記の字）が交互に入る
    const pieces = html.split(new RegExp(CUT_RE.source, 'gu'));
    for (let k = 0; k < pieces.length; k += 2) {
      if (k > 0) {
        const fig = pieces[k - 1] !== undefined ? parseFigureNote(pieces[k - 1]) : null;
        if (fig) out.push(figure ? figure(fig, mark) : `<div class="page-break"${mark}></div>`);
        else out.push(`<div class="page-break"${mark}></div>`);
      }
      if (pieces[k].trim()) out.push(`<p${mark}>${pieces[k]}</p>`);
    }
  });
  return out;
}

/** 本文の中の絵の注記を、出てくる順に（同じ絵が二度出ても一つずつ） */
export function figuresIn(body) {
  const out = [];
  for (const m of String(body ?? '').matchAll(new RegExp(FIG_NOTE_ANY, 'giu'))) out.push(parseFigureNote(m[0]));
  return out;
}
