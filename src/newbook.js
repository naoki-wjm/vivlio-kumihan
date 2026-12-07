// 工房で新しく作る本。本棚に本のフォルダを作り、話と部を足す。
//   原稿は <本>/manuscript/ に、番号だけのファイル名（0001.md …）で置く。題は付けても変えてもファイル名は動かない。
//   並び順（どの部にどの話が、どの順で入るか）と題は、目録（contents.json）に持つ。
//   新しく作る原稿にフロントマターは付けない（公開の印 publish も付けない）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readContentsAt, contentsFileAt, applyContents } from './contents.js';

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** テンプレートの一覧（templates/*.json）。ready でない物は、まだ組めない形（選べない） */
export function listTemplates() {
  if (!fs.existsSync(TEMPLATES)) return [];
  return fs.readdirSync(TEMPLATES)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ id: f.replace(/\.json$/, ''), ...JSON.parse(fs.readFileSync(path.join(TEMPLATES, f), 'utf8')) }))
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
}

const writeContents = (dir, c) => fs.writeFileSync(contentsFileAt(dir), JSON.stringify(c, null, 2) + '\n');

/** 次の原稿のファイル名（今ある番号の次。消した番号は使い回さない事になるよう、目録の中の番号も見る） */
function nextName(dir, contents) {
  const used = [
    ...(fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => f.replace(/\.md$/i, '')) : []),
    ...(contents.order ?? []).flatMap((o) => o.episodes ?? []),
  ].filter((n) => /^\d+$/.test(n)).map(Number);
  return String(Math.max(0, ...used) + 1).padStart(4, '0');
}

/**
 * 本棚に新しい本を作る。部が一つ・話が一つ（どちらも題はまだ無い）から始まる。
 * @returns {string} 本のフォルダ名
 */
export function createBook(shelfDir, { title, slug, template }) {
  const name = String(title ?? '').replace(/[\r\n]+/g, '').trim();
  if (!name) throw new Error('書名を入れてください');
  if (!SLUG_RE.test(String(slug ?? ''))) throw new Error('フォルダ名は、半角の英小文字・数字・ハイフンで 40 字まで（頭は英数字）にしてください');
  const tpl = listTemplates().find((t) => t.id === template);
  if (!tpl) throw new Error('テンプレートを選んでください');
  if (!tpl.ready || !tpl.book) throw new Error(`このテンプレートは、まだ組めません: ${tpl.label}`);
  const dir = path.join(shelfDir, slug);
  if (fs.existsSync(dir)) throw new Error(`同じフォルダ名の本が、もうあります: ${slug}`);
  fs.mkdirSync(path.join(dir, 'manuscript'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'book.json'), JSON.stringify({ title: name, template: tpl.id, ...tpl.book }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'manuscript', '0001.md'), '', { flag: 'wx' });
  writeContents(dir, { order: [{ part: 'p1', episodes: ['0001'] }] });
  return slug;
}

const assertNative = (c) => { if (!Array.isArray(c.order)) throw new Error('話や部を足せるのは、工房で作った本だけです'); };

/** 部の終わりに、空の話を一つ足す。@returns {string} 原稿のファイル名（拡張子なし） */
export function addEpisode(book, partId) {
  const c = readContentsAt(book.configDir);
  assertNative(c);
  const part = c.order.find((o) => String(o.part) === String(partId));
  if (!part) throw new Error('部が見つかりません');
  const dir = path.resolve(book.configDir, 'manuscript');
  const name = nextName(dir, c);
  fs.writeFileSync(path.join(dir, `${name}.md`), '', { flag: 'wx' });
  part.episodes.push(name);
  writeContents(book.configDir, c);
  applyContents(book);
  return name;
}

/** 本の終わりに、部を一つ足す（空の話を一つ入れて）。@returns {string} 部の id */
export function addPart(book) {
  const c = readContentsAt(book.configDir);
  assertNative(c);
  const n = Math.max(0, ...c.order.map((o) => Number(String(o.part).replace(/^p/, '')) || 0)) + 1;
  const id = `p${n}`;
  c.order.push({ part: id, episodes: [] });
  writeContents(book.configDir, c);
  applyContents(book);
  addEpisode(book, id);
  return id;
}
