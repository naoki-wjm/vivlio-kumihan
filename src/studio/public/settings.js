// 本の設定の画面。八つの値を出し、手を止めたら「入るか」をサーバーに確かめ（書かない）、ボタンで book.json に書く。
(() => {
  const $ = (id) => document.getElementById(id);
  const BASE = (location.pathname.match(/^\/b\/[^/]+/) ?? [''])[0];
  const API = BASE + '/api/settings';
  const ui = {
    lead: $('lead'), form: $('form'), title: $('book-title'),
    trim: $('trim'), trimCustom: $('trim-custom'), trimW: $('trim-w'), trimH: $('trim-h'),
    fontSize: $('font-size'), pitch: $('pitch'),
    lines: $('lines'), chars: $('chars'), charsLabel: $('chars-label'), fontNote: $('font-note'),
    mTop: $('m-top'), mInner: $('m-inner'), restNote: $('rest-note'),
    font: $('font'), fontCustom: $('font-custom'), fontCustomLabel: $('font-custom-label'),
    showTitles: $('show-titles'), brk: $('break'), sep: $('sep'), sepLabel: $('sep-label'),
    runLeft: $('run-left'), runRight: $('run-right'),
    author: $('author'), partCovers: $('part-covers'), blankAfterFig: $('blank-after-fig'), lastNoRun: $('last-no-run'),
    problems: $('problems'), save: $('save'), reset: $('reset'), state: $('state'),
  };
  $('to-spread').href = BASE + '/';
  $('to-list').href = BASE + '/maki';

  let choices = null;
  let saved = null; // 書いてある値（「元に戻す」で戻る先）
  let okToSave = false;
  let pitchTouched = false; // 行送りの欄を自分で直したか

  const option = (value, label) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    return o;
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ---- 横書きの本の欄（行数・字数を持たない。src/yoko/settings.js と組） ----
  const Y = {
    on: false, images: [],
    fontSize: $('y-font-size'), line: $('y-line'), mTop: $('y-m-top'), mBottom: $('y-m-bottom'), mInner: $('y-m-inner'), mOuter: $('y-m-outer'), note: $('y-note'),
    folio: $('y-folio'), runLeft: $('y-run-left'), runRight: $('y-run-right'),
    para: $('y-para'), epubPara: $('y-epub-para'), align: $('y-align'), chapterStart: $('y-chapter-start'),
    chapterLabel: $('y-chapter-label'), partLabel: $('y-part-label'), toc: $('y-toc'), partCovers: $('y-part-covers'),
    font: $('y-font'), headFont: $('y-head-font'), codeFont: $('y-code-font'), accent: $('y-accent'), accentPick: $('y-accent-pick'),
    speakers: $('y-speakers'), spAdd: $('y-sp-add'), faces: $('y-faces'),
  };
  /** 書体の選び：選びにある物は id、無い物は「その他」として名前のまま持つ */
  function setFont(sel, value) {
    const f = choices.fonts.find((x) => x.value === value);
    [...sel.options].filter((o) => o.dataset.custom).forEach((o) => o.remove());
    if (!value) sel.value = 'none';
    else if (f) sel.value = f.id;
    else { const o = option(value, `その他：${value}`); o.dataset.custom = '1'; sel.append(o); sel.value = value; }
  }
  const fontOf = (sel) => (sel.value === 'none' ? '' : choices.fonts.find((x) => x.id === sel.value)?.value ?? sel.value);

  function speakerRow(s = { name: '', side: 'left', color: '', accent: '', icon: '', label: true, faces: [] }) {
    const row = document.createElement('div');
    row.className = 'sp-row';
    row.dataset.orig = s.name;
    const name = Object.assign(document.createElement('input'), { type: 'text', value: s.name, placeholder: '名前', className: 'sp-name', spellcheck: false });
    const side = document.createElement('select');
    side.className = 'sp-side';
    side.append(...choices.side.map((x) => option(x.id, x.label)));
    side.value = s.side;
    const mk = (cls, val, ph) => Object.assign(document.createElement('input'), { type: 'text', value: val, placeholder: ph, className: cls, spellcheck: false, size: 8 });
    const color = mk('sp-color', s.color, '地の色 #e6f2f8');
    const accent = mk('sp-accent', s.accent, '線の色');
    const icon = document.createElement('select');
    icon.className = 'sp-icon';
    icon.append(option('', '絵なし'), ...Y.images.map((n) => option(`images/${n}`, n)));
    if (s.icon && ![...icon.options].some((o) => o.value === s.icon)) icon.append(option(s.icon, s.icon));
    icon.value = s.icon;
    const label = document.createElement('label');
    label.className = 'check';
    const lab = Object.assign(document.createElement('input'), { type: 'checkbox', checked: s.label !== false, className: 'sp-label' });
    label.append(lab, ' 名前の字を出す');
    const del = Object.assign(document.createElement('button'), { type: 'button', textContent: '外す' });
    del.addEventListener('click', () => { row.remove(); ui.form.dispatchEvent(new Event('input')); });
    row.append(name, side, color, accent, icon, label, del);
    if (s.faces?.length) row.append(Object.assign(document.createElement('span'), { className: 'hint', textContent: `表情：${s.faces.join('・')}` }));
    return row;
  }

  function fillYoko(v) {
    const t = choices.trims.find((x) => same(x.size, v.trim));
    ui.trim.value = t ? t.id : 'custom';
    ui.trimW.value = v.trim[0];
    ui.trimH.value = v.trim[1];
    Y.fontSize.value = v.fontSize;
    Y.line.value = v.lineHeight;
    Y.mTop.value = v.marginTop; Y.mBottom.value = v.marginBottom; Y.mInner.value = v.marginInner; Y.mOuter.value = v.marginOuter;
    Y.folio.value = v.folio;
    Y.runLeft.value = v.runningHead.left;
    Y.runRight.value = v.runningHead.right;
    Y.para.value = v.paragraph; Y.epubPara.value = v.epubParagraph; Y.align.value = v.textAlign; Y.chapterStart.value = v.chapterStart;
    Y.chapterLabel.value = v.chapterLabel; Y.partLabel.value = v.partLabel; Y.toc.value = String(v.tocDepth);
    Y.partCovers.checked = !!v.showPartCovers;
    setFont(Y.font, v.fontFamily);
    setFont(Y.headFont, v.headingFontFamily);
    Y.codeFont.value = v.codeFontFamily;
    Y.accent.value = v.accentColor;
    Y.accentPick.value = /^#[0-9a-f]{6}$/i.test(v.accentColor) ? v.accentColor : "#5b8a9c"; // 空の時はテーマの差し色を見本に
    Y.faces.checked = !!v.speakerFaces;
    Y.speakers.replaceChildren(...v.speakers.map(speakerRow));
    ui.author.value = v.author;
    sync();
  }

  function readYoko() {
    const t = choices.trims.find((x) => x.id === ui.trim.value);
    return {
      trim: t ? t.size : [Number(ui.trimW.value), Number(ui.trimH.value)],
      fontSize: Number(Y.fontSize.value),
      lineHeight: Number(Y.line.value),
      marginTop: Number(Y.mTop.value), marginBottom: Number(Y.mBottom.value), marginInner: Number(Y.mInner.value), marginOuter: Number(Y.mOuter.value),
      folio: Y.folio.value,
      runningHead: { left: Y.runLeft.value, right: Y.runRight.value },
      paragraph: Y.para.value, epubParagraph: Y.epubPara.value, textAlign: Y.align.value, chapterStart: Y.chapterStart.value,
      tocDepth: Number(Y.toc.value),
      chapterLabel: Y.chapterLabel.value.trim(), partLabel: Y.partLabel.value.trim(),
      fontFamily: fontOf(Y.font), headingFontFamily: fontOf(Y.headFont), codeFontFamily: Y.codeFont.value.trim(),
      accentColor: Y.accent.value.trim(),
      author: ui.author.value.trim(),
      showPartCovers: Y.partCovers.checked,
      speakerFaces: Y.faces.checked,
      speakers: [...Y.speakers.querySelectorAll('.sp-row')].map((row) => ({
        orig: row.dataset.orig,
        name: row.querySelector('.sp-name').value.trim(),
        side: row.querySelector('.sp-side').value,
        color: row.querySelector('.sp-color').value.trim(),
        accent: row.querySelector('.sp-accent').value.trim(),
        icon: row.querySelector('.sp-icon').value,
        label: row.querySelector('.sp-label').checked,
      })),
    };
  }

  /** 横書きの欄に、道具が出した数字（版面の大きさと、一行の字数・一頁の行数の目安） */
  function showYoko(r) {
    const c = r.computed;
    Y.note.textContent = `版面 ${c.bodyWidth}×${c.bodyHeight}mm（字 ${c.fontMm}mm・行送り ${c.pitchMm}mm）。目安：一行 約${c.charsPerLine}字・一頁 約${c.linesPerPage}行（表・コード・数式で変わるので、決めはしません）`;
  }

  Y.spAdd.addEventListener('click', () => { Y.speakers.append(speakerRow()); Y.speakers.lastElementChild.querySelector('.sp-name').focus(); });
  Y.accentPick.addEventListener('input', () => { Y.accent.value = Y.accentPick.value; ui.form.dispatchEvent(new Event('input')); });

  function fill(v) {
    if (Y.on) return fillYoko(v);
    const t = choices.trims.find((x) => same(x.size, v.trim));
    ui.trim.value = t ? t.id : 'custom';
    ui.trimW.value = v.trim[0];
    ui.trimH.value = v.trim[1];
    ui.fontSize.value = v.fontSize;
    ui.pitch.value = v.linePitch;
    ui.lines.value = v.linesPerPage;
    ui.chars.value = v.charsPerLine;
    ui.mTop.value = v.marginTop;
    ui.mInner.value = v.marginInner;
    const f = choices.fonts.find((x) => x.value === v.fontFamily);
    ui.font.value = v.fontFamily === '' ? 'none' : f ? f.id : 'custom';
    ui.fontCustom.value = v.fontFamily;
    ui.showTitles.checked = !!v.showEpisodeTitles;
    ui.brk.value = v.episodeBreak;
    ui.sep.value = v.episodeSeparator;
    ui.runLeft.value = v.runningHead.left;
    ui.runRight.value = v.runningHead.right;
    ui.author.value = v.author;
    ui.partCovers.checked = !!v.showPartCovers;
    ui.blankAfterFig.checked = !!v.blankAfterFigure;
    ui.lastNoRun.checked = !!v.lastPageNoRunning;
    sync();
  }

  /** 選びに合わせて、出す欄を切り替える */
  function sync() {
    ui.trimCustom.hidden = ui.trim.value !== 'custom';
    ui.fontCustomLabel.hidden = ui.font.value !== 'custom';
    ui.sepLabel.hidden = ui.brk.value !== 'run-in';
  }

  function read() {
    if (Y.on) return readYoko();
    const t = choices.trims.find((x) => x.id === ui.trim.value);
    const f = choices.fonts.find((x) => x.id === ui.font.value);
    return {
      trim: t ? t.size : [Number(ui.trimW.value), Number(ui.trimH.value)],
      fontSize: Number(ui.fontSize.value),
      linePitch: Number(ui.pitch.value),
      linesPerPage: Number(ui.lines.value),
      charsPerLine: Number(ui.chars.value),
      marginTop: Number(ui.mTop.value),
      marginInner: Number(ui.mInner.value),
      fontFamily: ui.font.value === 'none' ? '' : f ? f.value : ui.fontCustom.value,
      showEpisodeTitles: ui.showTitles.checked,
      episodeBreak: ui.brk.value,
      episodeSeparator: ui.sep.value,
      runningHead: { left: ui.runLeft.value, right: ui.runRight.value },
      author: ui.author.value.trim(),
      showPartCovers: ui.partCovers.checked,
      blankAfterFigure: ui.blankAfterFig.checked,
      lastPageNoRunning: ui.lastNoRun.checked,
    };
  }

  function show(r) {
    const c = r.computed;
    if (Y.on) {
      showYoko(r);
      ui.problems.replaceChildren(...r.problems.map((p) => Object.assign(document.createElement('li'), { textContent: p })));
      ui.problems.hidden = !r.problems.length;
      return;
    }
    ui.fontNote.textContent = '字の大きさ ' + c.fontMm + 'mm・行送り ' + c.pitchMm + 'mm';
    // 行送りを倍率で持つ本は、字の大きさを変えると行送りも付いて来る。行送りの欄を触っていなければ、出た数字を写す
    if (document.activeElement !== ui.pitch && !pitchTouched) ui.pitch.value = r.values.linePitch;
    ui.restNote.textContent = `残りから出る余白：地 ${c.marginBottom}mm・小口 ${c.marginOuter}mm`;
    ui.problems.replaceChildren(...r.problems.map((p) => {
      const li = document.createElement('li');
      li.textContent = p;
      return li;
    }));
    ui.problems.hidden = !r.problems.length;
  }

  const setState = (text, bad = false) => {
    ui.state.textContent = text;
    ui.state.classList.toggle('bad', bad);
  };

  async function post(body) {
    const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error ?? res.statusText);
    return j;
  }

  /** 今の欄の数字が判型に入るかを確かめる（書かない） */
  let seq = 0;
  async function check() {
    const mine = ++seq;
    const values = read();
    try {
      const r = await post({ values, dry: true });
      if (mine !== seq) return;
      show(r);
      // 話者の行の元の名前の控え（orig）と表情の一覧（faces）は、比べる時は見ない
      const norm = (v) => (v?.speakers ? { ...v, speakers: v.speakers.map(({ orig, faces, ...s }) => s) } : v);
      const changed = !same(norm(values), norm(saved));
      okToSave = !r.problems.length && changed;
      setState(r.problems.length ? 'この数字は判型に入りません（書けません）' : changed ? 'まだ書いていません' : '', !!r.problems.length);
    } catch (e) {
      if (mine !== seq) return;
      okToSave = false;
      setState(e.message, true);
    }
    ui.save.disabled = !okToSave;
  }

  let timer = 0;
  ui.form.addEventListener('input', () => {
    // 判型を選びから変えた時は、数字の欄にも写しておく（「その他」に切り替えた時の出発点）
    const t = choices.trims.find((x) => x.id === ui.trim.value);
    if (t) { ui.trimW.value = t.size[0]; ui.trimH.value = t.size[1]; }
    sync();
    ui.save.disabled = true;
    clearTimeout(timer);
    timer = setTimeout(check, 400);
  });

  ui.pitch.addEventListener('input', () => { pitchTouched = true; });
  ui.reset.addEventListener('click', () => { pitchTouched = false; fill(saved); check(); });

  ui.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearTimeout(timer);
    ui.save.disabled = true;
    setState('書いています…');
    try {
      const r = await post({ values: read() });
      show(r);
      if (r.problems.length) return setState('この数字は判型に入りません（書いていません）', true);
      saved = r.values;
      pitchTouched = false;
      fill(saved);
      setState(r.saved ? '書きました。見開き・巻物を開き直すと、新しい設定で組み直します。' : '変わった所はありません');
    } catch (err) {
      setState(`書けません: ${err.message}`, true);
    }
  });

  (async () => {
    try {
      const res = await fetch(API);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      choices = j.choices;
      ui.title.textContent = `本の設定：${j.title}`;
      document.title = `本の設定：${j.title} — ビブリオ組版`;
      ui.trim.append(...choices.trims.map((t) => option(t.id, `${t.label} ${t.size[0]}×${t.size[1]}mm`)), option('custom', 'その他（数字で書く）'));
      ui.font.append(option('none', '指定なし（テーマの書体）'), ...choices.fonts.map((f) => option(f.id, f.label)), option('custom', 'その他（名前で書く）'));
      ui.brk.append(...(choices.breaks ?? []).map((b) => option(b.id, b.label)));
      for (const s of [ui.runLeft, ui.runRight]) s.append(...choices.runnings.map((r) => option(r.id, r.label)));
      ui.charsLabel.hidden = !j.vertical;
      if (j.yoko) {
        // 横書きの本：縦書きだけの欄を隠し、横書きの欄を出す
        Y.on = true;
        document.body.classList.add('yoko');
        for (const f of document.querySelectorAll('.vert-only')) f.hidden = true;
        for (const f of document.querySelectorAll('.yoko-only')) f.hidden = false;
        Y.folio.append(...choices.folio.map((x) => option(x.id, x.label)));
        for (const s of [Y.runLeft, Y.runRight]) s.append(...choices.runnings.map((x) => option(x.id, x.label)));
        Y.para.append(...choices.paragraph.map((x) => option(x.id, x.label)));
        Y.epubPara.append(...choices.epubParagraph.map((x) => option(x.id, x.label)));
        Y.align.append(...choices.textAlign.map((x) => option(x.id, x.label)));
        Y.chapterStart.append(...choices.chapterStart.map((x) => option(x.id, x.label)));
        Y.toc.append(...choices.tocDepth.map((x) => option(String(x.id), x.label)));
        for (const s of [Y.font, Y.headFont]) s.append(option('none', '指定なし（テーマの書体）'), ...choices.fonts.map((f) => option(f.id, f.label)));
        try { Y.images = ((await fetch(BASE + '/api/pictures').then((r) => r.json())).images ?? []).map((x) => x.name); } catch { Y.images = []; }
      }
      saved = j.values;
      fill(saved);
      show(j);
      ui.save.disabled = true;
      ui.lead.textContent = j.vertical
        ? '数字を変えると、判型に入るかをその場で確かめます。入る時だけ書けます。'
        : 'この本は横書き（左綴じ）です。決めるのは字の大きさ・行送り・四方の余白で、一行の字数・一頁の行数は決めません。';
      ui.form.hidden = false;
      if (j.problems.length) setState('今書いてある数字は判型に入りません', true);
    } catch (e) {
      ui.lead.textContent = `設定が読めません: ${e.message}`;
    }
  })();

  // ---- 絵：images/ の一覧・足す・表紙／書名の扉／章扉に当てる（選ぶとすぐ book.json に書く） ----
  const pics = { box: $('pics'), file: $('pic-file'), state: $('pic-state'), list: $('pic-list'), slots: $('pic-slots') };
  const imgUrl = (name) => `${BASE}/img/${encodeURIComponent(name)}`;

  function drawPictures(d) {
    pics.box.hidden = false;
    const z = d.drawSize;
    if (z) {
      $('pic-size').textContent = `表紙・扉・章扉を描く大きさ：仕上がり ${z.trim[0]}×${z.trim[1]}mm に塗り足し ${z.bleed}mm を四方に足して ${z.mm[0]}×${z.mm[1]}mm。`
        + `カラー・グレーは 350dpi で ${z.px350[0]}×${z.px350[1]} 画素、白黒の線画は 600dpi で ${z.px600[0]}×${z.px600[1]} 画素。`
        + `塗り足しの ${z.bleed}mm は断ち落とされるので、字や顔は内側に。縦横比が違う絵は白地の真ん中に収めます。`;
    }
    pics.list.replaceChildren(...d.images.map((im) => {
      const f = document.createElement('figure');
      const img = document.createElement('img');
      img.src = imgUrl(im.name);
      img.alt = im.name;
      img.loading = 'lazy';
      const c = document.createElement('figcaption');
      c.textContent = im.name + (im.width ? `（${im.width}×${im.height}）` : '');
      f.append(img, c);
      return f;
    }));
    if (!d.images.length) {
      const p = document.createElement('p');
      p.className = 'hint';
      p.textContent = 'まだ絵がありません。';
      pics.list.append(p);
    }
    const slot = (label, current, body, note) => {
      const row = document.createElement('div');
      row.className = 'pic-slot';
      const view = document.createElement('img');
      view.alt = '';
      if (current) view.src = imgUrl(current); else view.style.visibility = 'hidden';
      const name = document.createElement('span');
      name.className = 'slot-name';
      name.textContent = label;
      const sel = document.createElement('select');
      sel.append(option('', '（絵なし）'));
      for (const im of d.images) sel.append(option(im.name, im.name));
      if (current && !d.images.some((im) => im.name === current)) sel.append(option(current, `${current}（見つかりません）`));
      sel.value = current ?? '';
      sel.addEventListener('change', () => setPicture({ ...body, file: sel.value || null }));
      row.append(view, name, sel);
      if (note) row.title = note;
      return row;
    };
    const rows = [
      slot('カバー（表）', d.cover, { kind: 'cover' }, '読む用 PDF の 1 頁目と、電子書籍の表紙に使います（入稿用の PDF には入りません）'),
      slot('表紙', d.board, { kind: 'board' }, '読む用 PDF のカバーの次の頁と、コピー本の外側の一枚に使います。カバー（表）が無ければ、電子書籍の表紙にも使います'),
      slot('裏表紙', d.boardBack, { kind: 'boardBack' }, '読む用 PDF のカバー（裏）の前の頁と、コピー本の外側の一枚に使います'),
      slot('カバー（裏）', d.backCover, { kind: 'back' }, '読む用 PDF の最後の頁に使います'),
      slot('書名の扉', d.titleImage, { kind: 'title' }, '扉の頁いっぱいに敷きます（無ければ字の扉）'),
      ...d.parts.filter((p) => !p.colophon && p.coverShown !== false).map((p) => slot(`章扉：${p.title}`, p.cover, { kind: 'part', id: p.id }, '章扉の頁いっぱいに敷きます（章扉を出さない部では使いません）')),
    ];
    pics.slots.replaceChildren(...rows);
  }

  async function loadPictures() {
    const r = await fetch(BASE + '/api/pictures', { cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? r.statusText);
    drawPictures(j);
  }

  async function setPicture(body) {
    pics.state.textContent = '書いています…';
    try {
      const r = await fetch(BASE + '/api/pictures', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      drawPictures(j.pictures);
      pics.state.textContent = '書きました（見開き・巻物を開き直すと組み直します）';
    } catch (e) {
      pics.state.textContent = `書けません: ${e.message}`;
    }
  }

  pics.file.addEventListener('change', async () => {
    const files = [...pics.file.files];
    if (!files.length) return;
    let last = null;
    for (const [i, f] of files.entries()) {
      pics.state.textContent = `送っています… ${i + 1}/${files.length}`;
      try {
        const r = await fetch(`${BASE}/api/images?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? r.statusText);
        last = j;
      } catch (e) {
        pics.state.textContent = `${f.name} を足せません: ${e.message}`;
        pics.file.value = '';
        if (last) drawPictures(last.pictures);
        return;
      }
    }
    pics.file.value = '';
    drawPictures(last.pictures);
    pics.state.textContent = files.length === 1 ? `足しました: ${last.image.name}` : `${files.length} 枚足しました`;
  });

  loadPictures().catch((e) => { pics.box.hidden = false; pics.state.textContent = `絵の一覧が読めません: ${e.message}`; });

  // ---- 組んで見る：一冊まるごと組み、出来た PDF・EPUB を開く ----
  const outs = { box: $('outs'), go: $('out-go'), state: $('out-state'), list: $('out-list'), logBox: $('out-log-box'), log: $('out-log'), pdf: $('out-pdf'), booklet: $('out-booklet'), epub: $('out-epub') };
  let outTimer = null;
  const sizeText = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
  const timeText = (ms) => {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  function drawOutputs(s) {
    outs.box.hidden = false;
    outs.go.disabled = !!s.running;
    if (s.running) outs.state.textContent = `組んでいます…（${Math.round((Date.now() - s.startedAt) / 1000)} 秒）`;
    else if (s.code === 0) outs.state.textContent = `出来ました（${Math.round((s.endedAt - s.startedAt) / 1000)} 秒）`;
    else if (s.code != null) outs.state.textContent = '止まりました。下の「組んだ時の知らせ」を見てください';
    else outs.state.textContent = '';
    outs.list.replaceChildren(...(s.files ?? []).map((f) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `${BASE}/out/${encodeURIComponent(f.name)}`;
      a.textContent = f.label;
      if (f.kind !== 'epub') a.target = '_blank';
      const meta = document.createElement('span');
      meta.className = 'out-meta';
      meta.textContent = `${sizeText(f.size)}・${timeText(f.mtime)}`;
      li.append(a, meta);
      return li;
    }));
    if (!(s.files ?? []).length) {
      const li = document.createElement('li');
      li.className = 'hint';
      li.textContent = 'まだ組んだ物がありません。';
      outs.list.append(li);
    }
    outs.logBox.hidden = !(s.log ?? []).length;
    outs.log.textContent = (s.log ?? []).join('\n');
    clearTimeout(outTimer);
    if (s.running) outTimer = setTimeout(() => loadOutputs().catch(() => {}), 1500);
  }

  async function loadOutputs() {
    const r = await fetch(BASE + '/api/outputs', { cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? r.statusText);
    drawOutputs(j);
  }

  outs.pdf.addEventListener('change', () => { outs.booklet.disabled = !outs.pdf.checked; });
  outs.go.addEventListener('click', async () => {
    outs.go.disabled = true;
    outs.state.textContent = '組み始めます…';
    try {
      const r = await fetch(BASE + '/api/outputs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pdf: outs.pdf.checked, epub: outs.epub.checked, booklet: outs.pdf.checked && outs.booklet.checked }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      drawOutputs(j);
    } catch (e) {
      outs.go.disabled = false;
      outs.state.textContent = `組めません: ${e.message}`;
    }
  });

  loadOutputs().catch((e) => { outs.box.hidden = false; outs.state.textContent = `出来た物が読めません: ${e.message}`; });
})();
