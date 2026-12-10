// 横書きの本の部品の名前と、本の CSS（book.css）に書く時の見本。
// 見開きの CSS の欄で使う：紙面を押すとその部品の名前が出て（find）、一覧（GROUPS）から見本を差し込める。
// 見本の数字は横書きのテーマ（themes/yoko/common.css）の今の値。テーマを直したらここも揃える。
// 書き方（sel）は、本の CSS に書いた時にテーマより強くなり、ほかの部品に効き過ぎない物を選んである。
(() => {
  const GROUPS = [
    {
      name: '本全体',
      parts: [
        {
          id: 'root', name: '差し色・字の色・書体', sel: ':root',
          note: '差し色は章の題・節の線・部の番号に効きます。書体は字の大きさと同じく「設定」でも選べます',
          body: [
            '--kh-accent: #5b8a9c;   /* 差し色 */',
            '--kh-text: #2a2a2a;     /* 字の色 */',
            '/* --kh-heading-font-family: var(--kh-sans);   見出しをゴシックに */',
          ],
        },
        {
          id: 'running', name: '柱とノンブル', sel: '@page', match: '[data-vivliostyle-page-margin-box]',
          note: '置き場所と中身は「設定」の柱で。ここでは色だけ変える見本です（小口の下に置いた時）',
          text: '@page :left { @bottom-left { color: #888; } }\n@page :right { @bottom-right { color: #888; } }',
        },
      ],
    },
    {
      name: '章',
      parts: [
        {
          id: 'chapter-title', name: '章の題', sel: '.yk-chapter-title', match: '.yk-chapter-title',
          body: [
            'font-size: 1.8em;',
            'margin: 0 0 1.5em;',
            'padding: 1.5em 0 0.8em;',
            'border-top: 6px double var(--kh-accent);   /* 上の二重線 */',
            'border-bottom: 1px solid var(--kh-accent); /* 下の線 */',
            'color: var(--kh-accent);',
            'text-align: center;',
          ],
        },
        {
          id: 'chapter-label', name: '章の番号（第1章）', sel: '.yk-chapter-title .kh-chapter-label', match: '.yk-chapter-title .kh-chapter-label',
          body: ['font-size: 0.5em;   /* 章の題に対する大きさ */', 'letter-spacing: 0.15em;', 'color: var(--kh-muted);', 'margin-bottom: 0.5em;'],
        },
        { id: 'credit', name: '書き手（文・名前）', sel: '.kh-credit', match: '.kh-credit', body: ['text-align: right;', 'font-size: 0.85em;', 'color: #555;'] },
        { id: 'h2', name: '節の題（##）', sel: 'h2', match: 'h2', body: ['font-size: 1.2em;', 'margin: 2em 0 1em;', 'padding-left: 0.5em;', 'border-left: 4px solid var(--kh-accent);   /* 左の線 */'] },
        { id: 'h3', name: '項の題（###）', sel: 'h3', match: 'h3', body: ['font-size: 1.08em;', 'margin: 1.6em 0 0.6em;', 'padding-left: 0.4em;', 'border-left: 2px solid var(--kh-accent);'] },
        {
          id: 'h1-in', name: '原稿の中の # の題', sel: 'section > h1', match: 'section > h1',
          note: '章の題とは別の、本文の途中に書いた # の題です',
          body: ['font-size: 1.8em;', 'border-top: 6px double var(--kh-accent);', 'border-bottom: 1px solid var(--kh-accent);'],
        },
        { id: 'h4', name: '小さな題（####）', sel: 'h4', match: 'h4', body: ['font-size: 1em;', 'margin: 1.4em 0 0.4em;', 'color: #444;', 'border-bottom: 1px dotted #999;'] },
      ],
    },
    {
      name: '本文',
      parts: [
        {
          id: 'p', name: '段落', sel: 'p', match: 'p',
          note: '字下げの形の本（「設定」の段落）では、段落の間は設定の方が強く効きます',
          body: ['margin: 0.4em 0;   /* 段落の上下の間 */', 'text-align: justify;   /* 両端揃え。left で左揃え */'],
        },
        { id: 'strong', name: '太字', sel: 'strong', match: 'strong', body: ['font-weight: bold;', '/* color: var(--kh-accent);   差し色にする */'] },
        { id: 'em', name: '斜体', sel: 'em', match: 'em', body: ['font-style: italic;'] },
        { id: 'mark', name: '印（==…==）', sel: 'mark', match: 'mark', body: ['background: #fff1a8;   /* 印の色 */'] },
        { id: 'del', name: '打消（~~…~~）', sel: 'del', match: 'del, s', body: ['text-decoration: line-through;'] },
        { id: 'rt', name: 'ルビ', sel: 'ruby rt', match: 'ruby', body: ['font-size: 0.5em;'] },
        { id: 'chitsuki', name: '地付き', sel: '.kh-chitsuki', match: '.kh-chitsuki', body: ['text-align: right;'] },
        { id: 'list', name: '箇条書き・番号', sel: 'ul, ol', match: 'ul:not(.yk-toc, .yk-toc *), ol:not(.yk-toc, .yk-toc *)', body: ['margin: 0.5em 0;', 'padding-left: 1.8em;   /* 頭の字下げ */'] },
        { id: 'hr', name: '区切りの線（---）', sel: 'hr', match: 'hr', body: ['border-top: 1px solid #ccc;', 'margin: 1.6em 0;'] },
        { id: 'footnote', name: '脚注', sel: '.footnote', match: '.footnote', body: ['font-size: 0.8em;'] },
      ],
    },
    {
      name: '囲み・コード・表・絵',
      parts: [
        {
          id: 'blockquote', name: '引用（>）', sel: 'blockquote', match: 'blockquote:not(.kh-callout)',
          body: ['padding: 0.4em 0.9em;', 'border: 1px dashed #b5b0a3;', 'border-radius: 6px;   /* 角の丸み */', 'background: #f6f5f1;', 'font-size: 0.94em;'],
        },
        {
          id: 'callout', name: '囲み（> [!note]）', sel: '.kh-callout', match: '.kh-callout',
          note: '囲みの色は種類ごと。.kh-callout-note（note）・-tip・-warning・-danger など',
          body: ['border-left-width: 4px;', 'border-radius: 4px;', 'padding: 0.5em 0.9em;', 'font-size: 0.94em;'],
          more: { name: 'note の色', sel: '.kh-callout-note', body: ['--kh-callout-bg: #e6edf5;      /* 地の色 */', '--kh-callout-border: #6a8caf;  /* 線の色 */'] },
        },
        { id: 'callout-title', name: '囲みの題', sel: '.kh-callout-title', match: '.kh-callout-title', body: ['font-weight: bold;'] },
        {
          id: 'pre', name: 'コード枠（```）', sel: 'pre', match: 'pre',
          body: ['font-size: 0.82em;', 'line-height: 1.5;', 'background: #eef1f4;', 'border: 1px solid #c3ccd6;', 'border-left: 3px solid #8a9ba8;'],
        },
        { id: 'code', name: '文中のコード（`）', sel: ':not(pre) > code', match: ':not(pre) > code', body: ['font-size: 0.88em;', 'background: #f1f1ec;'] },
        { id: 'table', name: '表', sel: 'table', match: 'table', body: ['font-size: 0.92em;', 'margin: 1em auto;   /* auto で真ん中 */'] },
        { id: 'cell', name: '表の升', sel: 'th, td', match: 'th, td', body: ['border: 1px solid #999;', 'padding: 0.3em 0.6em;'], more: { name: '見出しの升', sel: 'th', body: ['background: #eef2f5;'] } },
        { id: 'figcaption', name: '絵の説明', sel: 'figcaption', match: 'figcaption', body: ['font-size: 0.85em;', 'color: var(--kh-muted);'] },
      ],
    },
    {
      name: '対談',
      parts: [
        {
          id: 'speaker', name: '吹き出し', sel: '.kh-speaker', match: '.kh-speaker',
          speaker: true,
          body: ['padding: 0.35em 0.6em;', 'border-radius: 7px;   /* 角の丸み */', 'background: var(--kh-sp-bg, #efefef);   /* 地の色（話者ごとの色が先） */'],
        },
        { id: 'speech-p', name: '吹き出しの中の段落', sel: '.kh-speech p', match: '.kh-speech p', body: ['margin: 0;'] },
        { id: 'speaker-icon', name: '話者のアイコン', sel: '.kh-speaker-icon', match: '.kh-speaker-icon', body: ['width: 2.2em;', 'height: 2.2em;', 'border-radius: 50%;   /* 50% で丸。0 で四角 */'] },
        { id: 'speaker-name', name: '話者の名前', sel: '.kh-speaker-name', match: '.kh-speaker-name', body: ['font-weight: bold;'] },
        { id: 'thought', name: '心の声（名（…））', sel: '.kh-speaker.kh-thought', match: '.kh-thought', body: ['font-style: italic;', 'color: #555;'] },
      ],
    },
    {
      name: '扉・目次・部・奥付',
      parts: [
        { id: 'book-title', name: '扉の書名', sel: '.yk-title h1', match: '.yk-title h1', body: ['font-size: 2em;'] },
        { id: 'book-subtitle', name: '扉の副題', sel: '.yk-book-subtitle', match: '.yk-book-subtitle', body: ['font-size: 1.1em;'] },
        { id: 'book-author', name: '扉の作者名', sel: '.yk-book-author', match: '.yk-book-author', body: ['margin-top: 3em;', 'font-size: 1.15em;'] },
        { id: 'toc-title', name: '目次の題', sel: '.yk-toc-title', match: '.yk-toc-title', body: ['font-size: 1.8em;'] },
        { id: 'toc-part', name: '目次の部の名前', sel: '.yk-toc-part > span, .yk-toc-part > a', match: '.yk-toc-part > span, .yk-toc-part > a, .yk-toc-part', body: ['font-weight: bold;', 'margin-top: 0.9em;'] },
        { id: 'toc-sub', name: '目次の節', sel: '.yk-toc-sub', match: '.yk-toc-sub', body: ['font-size: 0.9em;'] },
        { id: 'toc-chapter', name: '目次の章', sel: '.yk-toc-chapter', match: '.yk-toc-chapter', body: ['margin: 0.35em 0;   /* 行の間 */'] },
        { id: 'toc', name: '目次の並び', sel: 'ol.yk-toc', match: '.yk-toc', body: ['margin: 0;', 'padding: 0;'] },
        { id: 'part-label', name: '部の番号', sel: '.yk-part-label', match: '.yk-part-label', body: ['font-size: 1.5em;', 'letter-spacing: 0.2em;', 'color: var(--kh-accent);'] },
        { id: 'part-title', name: '部の名前（部の扉）', sel: '.yk-part-cover h1', match: '.yk-part-cover h1', body: ['font-size: 2.1em;', 'border-top: 3px double var(--kh-accent);', 'border-bottom: 3px double var(--kh-accent);'] },
        { id: 'colophon-title', name: '奥付の題', sel: '.yk-colophon h1', match: '.yk-colophon h1', body: ['font-size: 1.1em;'] },
        { id: 'colophon-p', name: '奥付の行', sel: '.yk-colophon p', match: '.yk-colophon p', body: ['margin: 0.5em 0;'] },
      ],
    },
  ];

  const ALL = GROUPS.flatMap((g) => g.parts);
  const byId = new Map(ALL.map((p) => [p.id, p]));

  // 部品の見本の字（sel を差し替えられる）
  function ruleText(part, sel = part.sel) {
    if (part.text) return part.text;
    return `${sel} {\n${part.body.map((l) => `  ${l}`).join('\n')}\n}`;
  }

  // 細かい物を先に：名前（class）で当てる部品 → 要素の名前だけで当てる部品（p・h2 など）
  const hasClass = (p) => /[.\[]/.test(p.match.replace(/:not\([^)]*\)/g, ''));
  const MATCH_ORDER = [...ALL.filter((p) => p.match && hasClass(p)), ...ALL.filter((p) => p.match && !hasClass(p))];
  function matches(el, sel) {
    try { return el.matches(sel); } catch { return false; }
  }
  // 押した所から外へ向かって、名前の付いた部品を探す。{ part, el, sel, label }（無ければ null）
  function find(target, stopAt) {
    for (let el = target; el && el !== stopAt && el.nodeType === 1; el = el.parentElement) {
      // 二つに当たる所は、こちらを先に（奥付の題は章の題より、吹き出しの中の段落は段落より、扉・部の扉の題は # の題より）
      for (const id of ['colophon-title', 'colophon-p', 'speech-p', 'book-title', 'part-title']) {
        const p = byId.get(id);
        if (matches(el, p.match)) return hit(p, el);
      }
      for (const p of MATCH_ORDER) if (matches(el, p.match)) return hit(p, el);
    }
    return null;
  }
  function hit(part, el) {
    const r = { part, el, choices: [{ label: part.name, sel: part.sel }] };
    if (part.speaker) {
      const sp = el.closest('.kh-speaker');
      const n = [...(sp?.classList ?? [])].find((c) => /^kh-speaker-\d+$/.test(c));
      if (n) r.choices.push({ label: `この話者（${n.slice(11)} 人目）だけ`, sel: `.${n}` });
      if (sp?.classList.contains('kh-thought')) r.choices.push({ label: '心の声だけ', sel: '.kh-speaker.kh-thought' });
    }
    if (part.more) r.choices.push({ label: part.more.name, sel: part.more.sel, part: { ...part.more, id: part.id } });
    return r;
  }

  window.KhCssParts = { GROUPS, find, ruleText, byId };
})();
