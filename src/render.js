// 組版に渡す HTML を作る。CSS はここでは書かず、Vivliostyle の theme で後から足す。
import { episodeTitleShown } from './fixed.js';
import { escapeHtml } from './ruby.js';
import { episodeBreakOf, breakClass } from './fixed.js';
import { runningUses } from './layout.js';

function page({ lang, title, htmlClass = '', bodyClass = '', body }) {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}"${htmlClass ? ` class="${htmlClass}"` : ''}>
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
${body}
</body>
</html>
`;
}

/**
 * 扉。imageSrc（本の設定 titleImage の絵を写した所。HTML からの道筋）があれば、絵の扉（紙は頁の背景に敷き、書名の字は隠す）
 */
export function titlePageHtml(book, imageSrc = null) {
  const has = imageSrc ? ' has-image' : '';
  return page({
    lang: book.language,
    title: book.title,
    htmlClass: `kh-front kh-title-page${has}`,
    body: `<section class="kh-title${has}">
<h1 class="kh-book-title">${escapeHtml(book.title)}</h1>
${book.author ? `<p class="kh-book-author">${escapeHtml(book.author)}</p>` : ''}${imageSrc ? `\n<img class="kh-title-image" src="${escapeHtml(imageSrc)}" alt="${escapeHtml(book.title)}">` : ''}
</section>`,
  });
}

/**
 * 扉と目次の間に置く頁（本の設定 frontPages の原稿。扉の裏の注意書きなど）。柱・ノンブルは出さず、奇数・偶数に合わせない（扉の次の頁から）
 * paragraphs: bodyToHtml の段落
 */
export function frontPageHtml(book, fp, paragraphs) {
  return page({
    lang: book.language,
    title: book.title,
    htmlClass: 'kh-front-page',
    body: `<section class="kh-front-page" id="${escapeHtml(fp.id)}">
${paragraphs.join('\n')}
</section>`,
  });
}

/**
 * 絵の頁の HTML（本文の中の絵の注記）。
 * reg: build.js の絵の控え { cls: 'kh-fig-<番号>', src: HTML からの道筋, exists, file, caption }
 * src: 原稿の「話id:行」（data-kh-src）
 * opts.fixed: 自前の折り返しの頁（.kh-pg）として。それ以外は電子とブラウザ任せの紙の <figure>
 * 絵が無い時は、枠とファイル名だけの頁（組むのは止めない）
 */
export function figurePageHtml(reg, src, { fixed = false } = {}) {
  const at = src ? ` data-kh-src="${escapeHtml(src)}"` : '';
  const data = ` data-kh-fig="${escapeHtml(reg.file)}"`;
  const missing = `<div class="kh-fig-frame"><p class="kh-fig-missing-name">絵がありません：${escapeHtml(reg.file)}</p></div>`;
  if (fixed) {
    return reg.exists
      ? `<div class="kh-pg kh-pg-fig ${reg.cls}"${at}${data}>\n<p class="kh-ln kh-blank"></p>\n</div>`
      : `<div class="kh-pg kh-pg-fig kh-fig-missing"${at}${data}>\n${missing}\n</div>`;
  }
  return reg.exists
    ? `<figure class="kh-figure ${reg.cls}"${at}${data}><img class="kh-figure-image" src="${escapeHtml(reg.src)}" alt="${escapeHtml(reg.caption || '')}"></figure>`
    : `<figure class="kh-figure kh-fig-missing"${at}${data}>${missing}</figure>`;
}

/** 目次。紙では編だけ（頁番号つき）、電子では話まで入れ子で見せる */
export function tocHtml(book, parts, hrefOf) {
  const items = parts
    .filter((p) => !p.colophon) // 奥付の部は目次に載せない
    .map((p) => {
      const titled = p.episodes.filter((ep) => String(ep.title ?? '') !== ''); // 題を持たない話（前付けの頁など）は目次に出さない
      // 話が一つだけで、題が部の名前と同じ部（あとがき・既刊紹介など）は、話の行を重ねて出さない
      const same = (a, b) => String(a ?? '').replace(/\s/g, '') === String(b ?? '').replace(/\s/g, '');
      const shown = titled.length === 1 && same(titled[0].title, p.title) ? [] : titled;
      const eps = shown
        .map((ep) => `<li class="kh-toc-episode"><a href="${hrefOf.episode(ep)}">${escapeHtml(ep.title)}</a></li>`)
        .join('\n');
      // 中の話が無い部は入れ子を付けない（空の ol は電子書籍の目次の決まりに反する）
      return `<li class="kh-toc-part"><a href="${hrefOf.part(p)}">${escapeHtml(p.title)}</a>${eps ? `
<ol>
${eps}
</ol>
` : ''}</li>`;
    })
    .join('\n');
  return page({
    lang: book.language,
    title: book.tocTitle ?? '目次',
    htmlClass: 'kh-front kh-toc-page',
    body: `<nav id="toc" role="doc-toc">
<h2>${escapeHtml(book.tocTitle ?? '目次')}</h2>
<ol>
${items}
</ol>
</nav>`,
  });
}

export function partCoverHtml(book, part, coverSrc) {
  const img = coverSrc
    ? `<img class="kh-part-cover-image" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(part.title)}">`
    : '';
  return page({
    lang: book.language,
    title: part.title,
    htmlClass: `kh-part-cover part-${part.id}${coverSrc ? ' has-image' : ''}`,
    body: `<section class="kh-part-cover part-${part.id}${coverSrc ? ' has-image' : ''}">
<h1 class="kh-part-title" data-kh-title="part:${escapeHtml(String(part.id))}">${escapeHtml(part.title)}</h1>
${img}
</section>`,
  });
}

/** 一話ぶんの section。最初の段落に印（data-kh-ep-start）を付け、頁・行の測定に使う */
function episodeSection(book, ep, paragraphs, { separator }) {
  const paras = [...paragraphs];
  const first = paras.findIndex((p) => /^<p[ >]/.test(p) && !p.startsWith('<p class="blank"'));
  if (first >= 0) paras[first] = paras[first].replace(/^<p/, `<p data-kh-ep-start="${ep.id}"`);
  // 題の行を出すか：本の決まりで出す本でも、題を持たない話と、本文の頭が見出しの注記の話には出さない（自前の折り返しと同じ決まり）
  const showTitle = episodeTitleShown(book, ep);
  // 柱に話の題を出す本だけ（themes/print.css の string-set が拾う）
  const run = runningUses(book, 'episode') ? ` data-kh-running="${escapeHtml(String(ep.title ?? ''))}"` : '';
  return `<section class="kh-episode" id="ep-${ep.id}" aria-label="${escapeHtml(ep.title)}"${run}>
${separator ? `<p class="kh-separator" aria-hidden="true">${escapeHtml(separator)}</p>\n` : ''}${showTitle ? `<h2 class="kh-episode-title" data-kh-title="episode:${ep.id}">${escapeHtml(ep.title)}</h2>\n` : ''}${paras.join('\n')}
</section>`;
}

/**
 * 一編の本文を一つの文書にする。
 * episodeBreak: "page" なら話ごとに改頁（見出し付き向け）、"recto" なら改丁（奇数頁から）、"verso" なら見開きの右（偶数頁から）、
 * "run-in" なら追い込みで区切り記号を挟む。
 * extraClass: 章扉を出さない本の編の頭の印（kh-part-start。紙は偶数頁から）
 */
export function partBodyHtml(book, part, episodes, { extraClass = '' } = {}) {
  const runIn = episodeBreakOf(book) === 'run-in';
  const sections = episodes.map(({ ep, paragraphs }, i) =>
    episodeSection(book, ep, paragraphs, { separator: runIn && i > 0 ? book.episodeSeparator ?? '＊' : null }));
  return page({
    lang: book.language,
    title: part.title,
    htmlClass: `kh-body part-${part.id} ${breakClass(book)}${extraClass ? ` ${extraClass}` : ''}`,
    body: `<div class="kh-body part-${part.id} ${breakClass(book)}${extraClass ? ` ${extraClass}` : ''}">
${sections.join('\n')}
</div>`,
  });
}
