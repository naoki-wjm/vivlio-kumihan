// 横書きの本の HTML：扉・目次・部の扉・章。CSS は themes/yoko/ と、本ごとに作る yoko-print-layout.css が後ろから足す。
import { escapeHtml } from '../ruby.js';

/** 段落の形（本の設定 paragraph）："spaced"＝段落の間を空け字下げなし（既定）/ "indent"＝詰めて字下げは原稿の全角空白 / "indent-auto"＝詰めて一字下げ */
export function paragraphClass(book) {
  const c = [{ indent: 'kh-para-indent', 'indent-fill': 'kh-para-indent', 'indent-auto': 'kh-para-indent-auto' }[book.paragraph] ?? ''];
  // 揃え（本の設定 textAlign: "left" で両端揃えをやめる）
  if (book.textAlign === 'left') c.push('kh-align-left');
  return c.filter(Boolean).join(' ');
}

function page({ lang, title, htmlClass = '', body }) {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}" class="kh-yoko${htmlClass ? ` ${htmlClass}` : ''}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
</head>
<body>
${body}
</body>
</html>
`;
}

/** 扉。imageSrc があれば絵の扉（紙は頁の背景に敷き、書名の字は隠す） */
export function yokoTitlePageHtml(book, imageSrc = null) {
  const has = imageSrc ? ' has-image' : '';
  return page({
    lang: book.language,
    title: book.title,
    htmlClass: `yk-front yk-title-page${has}`,
    body: `<section class="yk-title${has}">
<h1 class="yk-book-title">${escapeHtml(book.title).replace(/\n/g, '<br>')}</h1>
${book.subtitle ? `<p class="yk-book-subtitle">${escapeHtml(book.subtitle)}</p>\n` : ''}${book.author ? `<p class="yk-book-author">${escapeHtml(book.author)}</p>` : ''}${imageSrc ? `\n<img class="yk-title-image" src="${escapeHtml(imageSrc)}" alt="${escapeHtml(book.title)}">` : ''}
</section>`,
  });
}

/**
 * 目次。章ごとに一行（頁番号は紙では target-counter）。部があれば部の名前の行の下に章。
 * opts.depth: 2 なら章の中の見出し（##）も載せる（本の設定 tocDepth）
 */
export function yokoTocHtml(book, parts, hrefOf, { depth = 1 } = {}) {
  const multi = parts.length > 1;
  const epItem = (ep) => {
    const subs = depth >= 2 && ep.headings?.length
      ? `\n<ol class="yk-toc-sub">${ep.headings.map((h) => `<li><a href="${escapeHtml(hrefOf.chapter(ep))}#${escapeHtml(h.id)}">${h.html}</a></li>`).join('')}</ol>`
      : '';
    return `<li class="yk-toc-chapter"><a href="${escapeHtml(hrefOf.chapter(ep))}">${ep.titleHtml ?? escapeHtml(ep.title)}</a>${subs}</li>`;
  };
  const items = parts.map((p) => {
    const eps = p.episodes.filter((ep) => !ep.front && !ep.colophon && String(ep.title ?? '') !== '' && ep.inToc !== false);
    // 名前の無い部（プロローグ・エピローグを部の外に置く時など）は、部の行を作らず章だけ並べる
    if (!multi || String(p.title ?? '').trim() === '') return eps.map(epItem).join('\n');
    const head = p.hasCover ?`<a href="${escapeHtml(hrefOf.part(p))}">${escapeHtml(p.title)}</a>` : `<span>${escapeHtml(p.title)}</span>`;
    return `<li class="yk-toc-part">${head}\n<ol>\n${eps.map(epItem).join('\n')}\n</ol></li>`;
  }).join('\n');
  return page({
    lang: book.language,
    title: book.tocTitle ?? '目次',
    htmlClass: 'yk-front yk-toc-page',
    body: `<nav id="toc" role="doc-toc">
<h1 class="yk-toc-title">${escapeHtml(book.tocTitle ?? '目次')}</h1>
<ol class="yk-toc">
${items}
</ol>
</nav>`,
  });
}

/** 部の扉 */
export function yokoPartCoverHtml(book, part, imageSrc = null) {
  const has = imageSrc ? ' has-image' : '';
  return page({
    lang: book.language,
    title: part.title,
    htmlClass: `yk-part-cover-page${has}`,
    body: `<section class="yk-part-cover${has}" data-yk-part="${escapeHtml(part.id)}">
${part.labelHtml ?? ''}<h1 class="yk-part-title">${escapeHtml(part.title).replace(/\n/g, '<br>')}</h1>${imageSrc ? `\n<img class="yk-part-cover-image" src="${escapeHtml(imageSrc)}" alt="${escapeHtml(part.title)}">` : ''}
</section>`,
  });
}

/**
 * 章。一つの原稿が一つの HTML（紙では章ごとに頁を改める。始まりを奇数頁に寄せるかは本の設定 chapterStart）。
 * html: markdownToHtml の結果。headingHtml: 原稿に # の見出しが無い時に道具が足す章の題（無ければ null）
 */
export function yokoChapterHtml(book, part, ep, html, { headingHtml = null, kind = 'chapter' } = {}) {
  const cls = ['yk-chapter', `yk-part-${part.id}`, kind !== 'chapter' ? `yk-${kind}` : '', ep.start ? `yk-start-${ep.start}` : '', paragraphClass(book),
    // 扉と目次の間の頁（献辞など）は、本の設定 frontPageAlign が "top" でなければ頁の真ん中に
    kind === 'front-page' && book.frontPageAlign !== 'top' ? 'yk-front-center' : ''].filter(Boolean).join(' ');
  return page({
    lang: book.language,
    title: ep.title || book.title,
    htmlClass: cls,
    body: chapterArticle(part, ep, html, headingHtml),
  });
}

function chapterArticle(part, ep, html, headingHtml, extraClass = '') {
  // 題の行の印は「章id:title」（押すと題を直す欄へ）
  // 書き手（ep.credit）は題の下に一行。原稿に # の題がある章は、build の側で題の後ろに入れてある
  const credit = headingHtml != null && ep.credit ? `<p class="kh-credit">${escapeHtml(ep.credit)}</p>\n` : '';
  const head = headingHtml != null ? `<h1 class="yk-chapter-title" data-kh-title="episode:${escapeHtml(ep.id)}">${headingHtml}</h1>\n${credit}` : '';
  // 柱の章の題（string-set kh-chapter）。見出しの字（ルビ・強調つき）ではなく、目録の題の字で
  const running = `<div class="yk-running" data-yk-running="${escapeHtml(ep.runningTitle ?? ep.title ?? '')}"></div>`;
  return `<article class="yk-body${extraClass}" id="ch-${escapeHtml(ep.id)}" data-yk-part="${escapeHtml(part.id)}" data-kh-ep="${escapeHtml(ep.id)}">
${running}
${head}${html}
</article>`;
}

/**
 * 画面（見開き）用：部の章をまとめて一枚に（章ごとに頁を改める）。紙・電子は章ごとの HTML（yokoChapterHtml）を使う。
 * chapters: [{ ep, html, headingHtml }]
 */
export function yokoPartBodyHtml(book, part, chapters) {
  const cls = ['yk-chapter', 'yk-part-body', `yk-part-${part.id}`, paragraphClass(book)].filter(Boolean).join(' ');
  return page({
    lang: book.language,
    title: part.title || book.title,
    htmlClass: cls,
    body: chapters.map(({ ep, html, headingHtml }) => chapterArticle(part, ep, html, headingHtml, `${ep.kind && ep.kind !== 'chapter' ? ` yk-${ep.kind}` : ''} yk-start-${ep.start ?? 'page'}`)).join('\n'),
  });
}
