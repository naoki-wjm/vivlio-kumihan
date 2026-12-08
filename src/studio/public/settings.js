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

  function fill(v) {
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
      const changed = !same(values, saved);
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
      ui.brk.append(...choices.breaks.map((b) => option(b.id, b.label)));
      for (const s of [ui.runLeft, ui.runRight]) s.append(...choices.runnings.map((r) => option(r.id, r.label)));
      ui.charsLabel.hidden = !j.vertical;
      saved = j.values;
      fill(saved);
      show(j);
      ui.save.disabled = true;
      ui.lead.textContent = j.vertical
        ? '数字を変えると、判型に入るかをその場で確かめます。入る時だけ書けます。'
        : 'この本は横書きです。横書きの本は、まだ道具の升目で組めないので、数字は確かめるだけになります。';
      ui.form.hidden = false;
      if (j.problems.length) setState('今書いてある数字は判型に入りません', true);
    } catch (e) {
      ui.lead.textContent = `設定が読めません: ${e.message}`;
    }
  })();
})();
