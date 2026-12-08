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

/** 次の原稿のファイル名（今ある番号の次。消した番号は使い回さない事になるよう、目録の中の番号とゴミ箱も見る） */
function nextName(dir, contents) {
  const trash = path.join(path.dirname(dir), 'trash');
  const names = (d) => (fs.existsSync(d) ? fs.readdirSync(d).map((f) => f.replace(/\.md$/i, '')) : []);
  const used = [
    ...names(dir),
    ...names(trash),
    ...(contents.order ?? []).flatMap((o) => o.episodes ?? []),
    ...(contents.trash ?? []).map((t) => t.name),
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

const sameSet = (a, b) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/**
 * 並べ替え：部の並びと、どの部にどの話がどの順で入るか。今と同じ部・同じ話の入れ替えだけを受ける
 * （足す・消すはそれぞれの口で）。部が空になってもよい
 * @param {{ part: string, episodes: string[] }[]} order
 */
export function reorderBook(book, order) {
  const c = readContentsAt(book.configDir);
  assertNative(c);
  if (!Array.isArray(order)) throw new Error('並びの形が違います');
  const next = order.map((o) => ({ part: String(o?.part ?? ''), episodes: (Array.isArray(o?.episodes) ? o.episodes : []).map(String) }));
  if (!sameSet(next.map((o) => o.part), c.order.map((o) => String(o.part)))) throw new Error('部の顔ぶれが今と違います（画面を開き直してください）');
  if (!sameSet(next.flatMap((o) => o.episodes), c.order.flatMap((o) => (o.episodes ?? []).map(String)))) throw new Error('話の顔ぶれが今と違います（画面を開き直してください）');
  c.order = next;
  writeContents(book.configDir, c);
  applyContents(book);
}

/**
 * 話をゴミ箱へ：並びから外し、原稿を本のフォルダの trash/ へ移す（消さない）。題の控えは残す。
 * 本の最後の一話は消せない
 */
export function trashEpisode(book, name) {
  const c = readContentsAt(book.configDir);
  assertNative(c);
  const part = c.order.find((o) => (o.episodes ?? []).includes(name));
  if (!part) throw new Error('話が見つかりません');
  if (c.order.flatMap((o) => o.episodes ?? []).length <= 1) throw new Error('本の最後の一話は消せません');
  const from = path.join(book.configDir, 'manuscript', `${name}.md`);
  const toDir = path.join(book.configDir, 'trash');
  const to = path.join(toDir, `${name}.md`);
  fs.mkdirSync(toDir, { recursive: true });
  if (fs.existsSync(to)) throw new Error(`ゴミ箱に同じ名前の原稿があります: ${name}`);
  if (fs.existsSync(from)) fs.renameSync(from, to);
  part.episodes = part.episodes.filter((n) => n !== name);
  c.trash = [...(c.trash ?? []).filter((t) => t.name !== name), { name, part: String(part.part), at: new Date().toISOString() }];
  writeContents(book.configDir, c);
  applyContents(book);
}

/** ゴミ箱から戻す：原稿を manuscript/ へ戻し、元の部（無くなっていれば最後の部）の終わりに入れる */
export function restoreEpisode(book, name) {
  const c = readContentsAt(book.configDir);
  assertNative(c);
  const t = (c.trash ?? []).find((x) => x.name === name);
  if (!t) throw new Error('ゴミ箱に見つかりません');
  const from = path.join(book.configDir, 'trash', `${name}.md`);
  const to = path.join(book.configDir, 'manuscript', `${name}.md`);
  if (fs.existsSync(to)) throw new Error(`原稿の側に同じ名前があります: ${name}`);
  if (fs.existsSync(from)) fs.renameSync(from, to);
  else fs.writeFileSync(to, '', { flag: 'wx' }); // 原稿が見当たらない時は、空の話として戻す
  const part = c.order.find((o) => String(o.part) === t.part) ?? c.order[c.order.length - 1];
  part.episodes.push(name);
  c.trash = c.trash.filter((x) => x.name !== name);
  if (!c.trash.length) delete c.trash;
  writeContents(book.configDir, c);
  applyContents(book);
}

/** 空の部を消す（話の入った部は消せない。最後の一部も消せない）。部の名前の控えも外す */
export function removePart(book, partId) {
  const c = readContentsAt(book.configDir);
  assertNative(c);
  const part = c.order.find((o) => String(o.part) === String(partId));
  if (!part) throw new Error('部が見つかりません');
  if ((part.episodes ?? []).length) throw new Error('話の入った部は消せません（先に話を他の部へ移すか、ゴミ箱へ）');
  if (c.order.length <= 1) throw new Error('最後の一部は消せません');
  c.order = c.order.filter((o) => o !== part);
  if (c.parts) { delete c.parts[String(partId)]; if (!Object.keys(c.parts).length) delete c.parts; }
  writeContents(book.configDir, c);
  applyContents(book);
}

/**
 * 扉と目次の間に頁（注意書きなど）を一つ足す。原稿は写しの置き場（copyDir）に空で作り、本の設定の frontPages の終わりに足す。
 * 保管庫から読む本でも、作るのは写しの側だけ（元の原稿の場所には書かない）。book.json の前の中身は book.json.bak に控える
 * @param {string} copyDir 写しの置き場
 * @returns {string} 原稿のファイル名（拡張子なし）
 */
export function addFrontPage(book, copyDir) {
  const file = path.join(book.configDir, 'book.json');
  const before = fs.readFileSync(file, 'utf8');
  const raw = JSON.parse(before);
  const list = Array.isArray(raw.frontPages) ? raw.frontPages.map(String) : [];
  let n = 1;
  while (list.includes(`notice-${n}`) || fs.existsSync(path.join(copyDir, `notice-${n}.md`))) n++;
  const name = `notice-${n}`;
  fs.mkdirSync(copyDir, { recursive: true });
  fs.writeFileSync(path.join(copyDir, `${name}.md`), '', { flag: 'wx' });
  raw.frontPages = [...list, name];
  fs.writeFileSync(file + '.bak', before);
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n');
  book.frontPages = raw.frontPages;
  return name;
}

/**
 * 扉と目次の間の頁を一つ外す。本の設定の frontPages から外し、原稿は本のフォルダの trash/ へ移す（消さない。
 * 戻す時は、手で manuscript へ戻して frontPages に名前を足す）。book.json の前の中身は book.json.bak に控える
 */
export function removeFrontPage(book, copyDir, name) {
  const file = path.join(book.configDir, 'book.json');
  const before = fs.readFileSync(file, 'utf8');
  const raw = JSON.parse(before);
  const list = Array.isArray(raw.frontPages) ? raw.frontPages.map((n) => String(n).replace(/\.md$/i, '')) : [];
  if (!list.includes(name)) throw new Error('その頁は本の設定にありません');
  const from = path.join(copyDir, `${name}.md`);
  if (fs.existsSync(from)) {
    const toDir = path.join(book.configDir, 'trash');
    fs.mkdirSync(toDir, { recursive: true });
    let to = path.join(toDir, `${name}.md`);
    for (let k = 2; fs.existsSync(to); k++) to = path.join(toDir, `${name}-${k}.md`);
    fs.renameSync(from, to);
  }
  raw.frontPages = list.filter((n) => n !== name);
  if (!raw.frontPages.length) delete raw.frontPages;
  fs.writeFileSync(file + '.bak', before);
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n');
  book.frontPages = raw.frontPages;
}

/** ゴミ箱の中身（題は目録の控えから） */
export function trashList(book) {
  const c = readContentsAt(book.configDir);
  return (c.trash ?? []).map((t) => ({ name: t.name, part: t.part, title: c.episodes?.[t.name] ?? '', at: t.at ?? null }));
}
