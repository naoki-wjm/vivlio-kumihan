/**
 * 本ごとの CSS（横書きの本）。テーマの後ろに重ねるので、テーマの決まりを本ごとに上書きできる。
 *
 * 読む物：本の設定 css（本のフォルダからの道筋。一つか配列）。書いていなければ、本のフォルダの book.css があればそれ。
 * 組む時は一つにつないで html/book-own.css に置く（絵の url(images/…) が本文の HTML と同じ所から引けるように）。
 * 画面で直すのは book.css だけ（本の設定 css に別の名前を書いた本は、その一つ目）。書く前の中身は book.css.bak に控える。
 */
import fs from 'node:fs';
import path from 'node:path';

export const OWN_CSS_NAME = 'book-own.css';

/** 本の CSS の道筋（絶対）。並びは重ねる順 */
export function bookCssFiles(book) {
  const dir = book.configDir;
  const listed = book.css == null ? null : [].concat(book.css).filter((s) => typeof s === 'string' && s.trim());
  if (listed) return listed.map((s) => path.resolve(dir, s));
  const def = path.join(dir, 'book.css');
  return fs.existsSync(def) ? [def] : [];
}

/** 画面で直す CSS の道筋（本の設定 css の一つ目。無ければ book.css） */
export function editableCssPath(book) {
  const listed = book.css == null ? [] : [].concat(book.css).filter((s) => typeof s === 'string' && s.trim());
  const p = path.resolve(book.configDir, listed[0] ?? 'book.css');
  // 本のフォルダの外には書かない
  const base = path.resolve(book.configDir);
  if (p !== base && !p.startsWith(base + path.sep)) throw new Error('本の CSS は本のフォルダの中に置いてください');
  return p;
}

/** つないだ中身（無ければ null）。読めない物は warn に出して飛ばす */
export function joinBookCss(book, warn = () => {}) {
  const files = bookCssFiles(book);
  if (!files.length) return null;
  const out = [];
  for (const f of files) {
    if (!fs.existsSync(f)) { warn('missing-file', `本の CSS が見つかりません: ${path.basename(f)}`); continue; }
    out.push(`/* ---- ${path.basename(f)} ---- */\n${fs.readFileSync(f, 'utf8').replace(/^﻿/, '')}`);
  }
  return out.length ? out.join('\n\n') + '\n' : null;
}

export function readBookCss(book) {
  const p = editableCssPath(book);
  const exists = fs.existsSync(p);
  return { name: path.relative(book.configDir, p).replace(/\\/g, '/'), exists, text: exists ? fs.readFileSync(p, 'utf8').replace(/^﻿/, '') : '' };
}

/** 書く。expected が今の中身と違えば断る（他所で直された時に上書きしない） */
export function writeBookCss(book, text, expected = null) {
  const p = editableCssPath(book);
  const now = fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/^﻿/, '') : '';
  if (expected != null && expected !== now) {
    const e = new Error('本の CSS が他所で直されています。開き直してください');
    e.code = 'CONFLICT';
    throw e;
  }
  if (now === text) return { saved: false };
  if (fs.existsSync(p)) fs.copyFileSync(p, p + '.bak');
  fs.writeFileSync(p, text);
  return { saved: true };
}
