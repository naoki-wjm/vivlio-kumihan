// 工房で作った本を、Obsidian の保管庫へ持って行く形で書き出す（out/<本>/hokanko/）。保管庫そのものには書かない。
//   <書名>.md           目次ノートの下書き（「本文」の見出しの下に、読む順のリンク）
//   <書名>/<話>.md      話ごとのノート（題入りのファイル名。フロントマターは tags・created・modified だけ）
// 書き出したフォルダを人が見て、保管庫へ写す。公開の印（publish）は付けない（公開は持ち主が自分で決める）。
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './build.js';
import { loadManuscripts } from './manuscript.js';
import { resolveSourceDir } from './source.js';
import { NO_TITLE } from './contents.js';

/** ファイル名に使えない字（Windows と、Obsidian のリンクで困る字）を全角などへ逃がす */
const FULL = { '\\': '＼', '/': '／', ':': '：', '*': '＊', '?': '？', '"': '”', '<': '＜', '>': '＞', '|': '｜', '#': '＃', '^': '＾', '[': '［', ']': '］' };
export const safeName = (s) => String(s).replace(/[\\/:*?"<>|#^[\]]/g, (c) => FULL[c]).replace(/[\r\n\t]+/g, ' ').replace(/[. ]+$/, '').trim();

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const frontmatter = (tags, day) => `---\ntags:\n${tags.map((t) => `  - ${t}`).join('\n')}\ncreated: ${day}\nmodified: ${day}\n---\n`;
/** タグに使える形（空白は詰める。記号だけになる物は付けない） */
const tagOf = (s) => String(s).replace(/[\s#,[\]"'`]+/g, '');

/**
 * @returns {{ dir:string, toc:string, files:{ name:string, from:string }[], notes:string[] }}
 */
export function exportForVault(book, opts = {}) {
  if (!book.native) throw new Error('保管庫向けに書き出せるのは、工房で作った本だけです（保管庫から読んでいる本は、元が保管庫にあります）');
  const src = resolveSourceDir(book, opts.source ?? 'auto');
  const { parts } = loadManuscripts(book, () => {}, src.dir);
  const day = today();
  const title = safeName(book.title);
  const outRoot = path.join(ROOT, 'out', book.slug, 'hokanko');
  const epDir = path.join(outRoot, title);
  // 前に書き出した物は消してから（題を変えた話の、古い名前のファイルが残らないように）。消すのは out の中のこのフォルダだけ
  fs.rmSync(outRoot, { recursive: true, force: true });
  fs.mkdirSync(epDir, { recursive: true });

  const named = parts.filter((p) => p.title !== NO_TITLE);
  const many = parts.length > 1;
  const notes = [];
  const files = [];
  const toc = [];
  const used = new Set();
  const pad = (n, len) => String(n).padStart(len, '0');
  for (const part of parts) {
    if (many) toc.push('', `### ${part.title}`, '');
    const len = Math.max(2, String(part.episodes.length).length);
    for (const ep of part.episodes) {
      // ファイル名：<書名>・<番号>・<題>。部が二つ以上なら番号は「部-話」
      const num = many ? `${part.index}-${pad(ep.index, len)}` : pad(ep.index, len);
      let name = safeName(`${book.title}・${num}・${ep.title}`);
      if (used.has(name)) name = `${name}（${ep.name}）`;
      used.add(name);
      if (ep.title === NO_TITLE) notes.push(`題がまだ無い話があります: ${num}（原稿 ${ep.name}）`);
      const tags = ['創作', tagOf(book.title), ...(many && part.title !== NO_TITLE ? [tagOf(part.title)] : []), '本文'].filter(Boolean);
      const body = ep.body.replace(/^\n+/, '');
      fs.writeFileSync(path.join(epDir, `${name}.md`), `${frontmatter(tags, day)}${body}${body.endsWith('\n') ? '' : '\n'}`);
      files.push({ name, from: ep.name });
      toc.push(`- [[${name}]]`);
    }
  }
  if (many && named.length < parts.length) notes.push('名前がまだ無い部があります');
  const tocFile = path.join(outRoot, `${title}.md`);
  fs.writeFileSync(tocFile, `${frontmatter(['創作', tagOf(book.title), '小説'].filter(Boolean), day)}# ${book.title}\n\n## 本文\n${many ? '' : '\n'}${toc.join('\n')}\n`);
  return { dir: outRoot, toc: tocFile, files, notes };
}
