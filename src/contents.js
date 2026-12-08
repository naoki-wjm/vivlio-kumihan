// 目録（<本の設定フォルダ>/contents.json）：書名・部の名前・話の題の「直し」を控える所。
// 原稿のファイル名と本の設定（book.json）は書き換えない。控えが無い題は、今まで通り設定とファイル名から決まる。
// 工房で作った本では、並び順も持つ: "order": [ { "part": "<部の id>", "episodes": [ "<原稿のファイル名>", … ] }, … ]
// 形: { "title": "書名", "parts": { "<部の id>": "部の名前" }, "episodes": { "<原稿のファイル名（拡張子なし）>": "話の題" } }
import fs from 'node:fs';
import path from 'node:path';

export const contentsFileAt = (configDir) => path.join(configDir, 'contents.json');

export function readContentsAt(configDir) {
  try {
    const c = JSON.parse(fs.readFileSync(contentsFileAt(configDir), 'utf8'));
    return c && typeof c === 'object' ? c : {};
  } catch {
    return {};
  }
}

const partKey = (p, i) => String(p.id ?? i);
/** 工房で作った本の、名前をまだ付けていない部・話の題 */
export const NO_TITLE = '（無題）';

/** 目録の直しを本に重ねる（設定に書いてある元の題は book.baseTitles に取っておく）。何度呼んでもよい */
export function applyContents(book) {
  const c = readContentsAt(book.configDir);
  book.contents = c;
  if (Array.isArray(c.order)) {
    // 工房で作った本：部の並びは目録が持つ（本の設定には部を書かない）。名前を付けるまでは「（無題）」
    book.native = true;
    book.parts = c.order.map((o) => ({ id: String(o.part), title: NO_TITLE }));
    book.baseTitles = { title: book.baseTitles?.title ?? book.title, parts: Object.fromEntries(book.parts.map((p) => [p.id, NO_TITLE])) };
  }
  book.baseTitles ??= { title: book.title, parts: Object.fromEntries((book.parts ?? []).map((p, i) => [partKey(p, i), p.title])) };
  book.title = c.title ?? book.baseTitles.title;
  (book.parts ?? []).forEach((p, i) => {
    const k = partKey(p, i);
    // 柱の名前（部の設定 running）が元の部の名前と同じなら、名前を直した時に柱も一緒に直す（違う字の柱はそのまま）
    if (p.running === p.title && p.running === book.baseTitles.parts[k]) p.baseRunning ??= p.running;
    p.title = c.parts?.[k] ?? book.baseTitles.parts[k];
    if (p.baseRunning != null) p.running = p.title;
  });
  return book;
}

/**
 * 題の直しを一つ控える。kind: 'book'｜'part'｜'episode'、key: 部の id か原稿のファイル名（'book' の時は使わない）。
 * 空の題、または元と同じ題は「直しを外す」（控えから消す）。工房で作った本の話だけは、空の題を「題を持たない話」として控える
 */
export function setTitle(book, kind, key, text, base) {
  const c = readContentsAt(book.configDir);
  const t = String(text ?? '').replace(/[\r\n]+/g, '').trim();
  const put = (obj, k) => {
    if (!t || t === base) delete obj[k];
    else obj[k] = t;
  };
  // 工房で作った本の話は、元の題（ファイル名から）を持たない。空にしたら「題を持たない話」として控える（紙面に題の行を出さない）
  const native = Array.isArray(c.order);
  if (kind === 'book') put(c, 'title');
  else if (kind === 'part') { c.parts ??= {}; put(c.parts, key); }
  else if (kind === 'episode') { c.episodes ??= {}; if (native && !t) c.episodes[key] = ''; else put(c.episodes, key); }
  else throw new Error(`題の種類が分かりません: ${kind}`);
  for (const k of ['parts', 'episodes']) if (c[k] && !Object.keys(c[k]).length) delete c[k];
  const file = contentsFileAt(book.configDir);
  if (Object.keys(c).length) fs.writeFileSync(file, JSON.stringify(c, null, 2) + '\n');
  else if (fs.existsSync(file)) fs.rmSync(file);
  applyContents(book);
}
