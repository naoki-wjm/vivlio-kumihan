// 組版に渡す HTML を作る。CSS はここでは書かず、Vivliostyle の theme で後から足す。
import { episodeTitleShown } from './fixed.js';
import { escapeHtml } from './ruby.js';
import { episodeBreakOf, breakClass } from './fixed.js';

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

export function titlePageHtml(book) {
  return page({
    lang: book.language,
    title: book.title,
    htmlClass: 'kh-front kh-title-page',
    body: `<section class="kh-title">
<h1 class="kh-book-title">${escapeHtml(book.title)}</h1>
${book.author ? `<p class="kh-book-author">${escapeHtml(book.author)}</p>` : ''}
</section>`,
  });
}

/** 目次。紙では編だけ（頁番号つき）、電子では話まで入れ子で見せる */
export function tocHtml(book, parts, hrefOf) {
  const items = parts
    .map((p) => {
      const eps = p.episodes
        .filter((ep) => String(ep.title ?? '') !== '') // 題を持たない話（前付けの頁など）は目次に出さない
        .map((ep) => `<li class="kh-toc-episode"><a href="${hrefOf.episode(ep)}">${escapeHtml(ep.title)}</a></li>`)
        .join('\n');
      return `<li class="kh-toc-part"><a href="${hrefOf.part(p)}">${escapeHtml(p.title)}</a>
<ol>
${eps}
</ol>
</li>`;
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
  return `<section class="kh-episode" id="ep-${ep.id}" aria-label="${escapeHtml(ep.title)}">
${separator ? `<p class="kh-separator" aria-hidden="true">${escapeHtml(separator)}</p>\n` : ''}${showTitle ? `<h2 class="kh-episode-title" data-kh-title="episode:${ep.id}">${escapeHtml(ep.title)}</h2>\n` : ''}${paras.join('\n')}
</section>`;
}

/**
 * 一編の本文を一つの文書にする。
 * episodeBreak: "page" なら話ごとに改頁（見出し付き向け）、"recto" なら改丁（奇数頁から）、"verso" なら見開きの右（偶数頁から）、
 * "run-in" なら追い込みで区切り記号を挟む。
 */
export function partBodyHtml(book, part, episodes) {
  const runIn = episodeBreakOf(book) === 'run-in';
  const sections = episodes.map(({ ep, paragraphs }, i) =>
    episodeSection(book, ep, paragraphs, { separator: runIn && i > 0 ? book.episodeSeparator ?? '＊' : null }));
  return page({
    lang: book.language,
    title: part.title,
    htmlClass: `kh-body part-${part.id} ${breakClass(book)}`,
    body: `<div class="kh-body part-${part.id} ${breakClass(book)}">
${sections.join('\n')}
</div>`,
  });
}
