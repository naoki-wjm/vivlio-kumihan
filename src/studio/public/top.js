// トップ：本の一覧。本を選ぶと、広い画面（PC）は見開き、スマホの形の画面は巻物が開く。
// 見分けは画面の寸法と向きだけ（端末の名前では決めない。見開きの画面が形を変える時と同じ線引き）。
(() => {
  'use strict';
  const list = document.getElementById('books');
  const lead = document.getElementById('lead');

  /** スマホの形の画面か：縦に持って幅が 700 以下、または横に持って高さが 500 以下 */
  const phoneLike = () => (innerWidth <= 700 && innerHeight > innerWidth) || (innerHeight <= 500 && innerWidth > innerHeight);
  const hrefOf = (slug) => `/b/${encodeURIComponent(slug)}/${phoneLike() ? 'maki' : ''}`;

  function render(books) {
    list.replaceChildren();
    if (!books.length) {
      const li = document.createElement('li');
      li.className = 'note';
      li.textContent = '本がまだありません。';
      list.append(li);
      return;
    }
    for (const b of books) {
      const li = document.createElement('li');
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = b.title;
      const meta = document.createElement('span');
      meta.className = 'meta';
      if (b.error) {
        const box = document.createElement('div');
        box.className = 'broken';
        meta.textContent = b.error;
        box.append(title, meta);
        li.append(box);
      } else {
        // 札は題だけ（版面の数字などの設定は、ここには出さない）
        const a = document.createElement('a');
        a.dataset.slug = b.slug;
        a.title = b.title; // 一行で切った題を、PC では指を置くと全部見せる
        a.href = hrefOf(b.slug);
        // 縦書き・横書きの印：紙に行が縦に三本／横に三本の小さな絵（字の ↕ は iPhone で絵文字になるので使わない）
        const dir = document.createElement('span');
        dir.className = 'dir';
        dir.title = b.yoko ? '横書き' : '縦書き';
        dir.setAttribute('role', 'img');
        dir.setAttribute('aria-label', dir.title);
        const lines = b.yoko
          ? '<path d="M5 6h10M5 10h10M5 14h7"/>'
          : '<path d="M14 5v10M10 5v10M6 5v7"/>';
        dir.innerHTML = `<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><rect x="2" y="2" width="16" height="16" rx="2"/>${lines}</svg>`;
        a.append(dir, title);
        li.append(a);
      }
      list.append(li);
    }
  }

  /** 開く先（見開きか巻物か）を、今の画面の形に合わせ直す */
  function retarget() {
    for (const a of list.querySelectorAll('a[data-slug]')) a.href = hrefOf(a.dataset.slug);
    lead.textContent = phoneLike() ? '本を選ぶと、巻物（書く紙面）が開きます。' : '本を選ぶと、見開きが開きます。';
  }
  addEventListener('resize', retarget);

  // ---- 新しい本を作る：書名・フォルダ名・テンプレートを決めると、本棚に本のフォルダが出来て、その本が開く ----
  const nf = {
    open: document.getElementById('new-open'), form: document.getElementById('new-form'),
    title: document.getElementById('new-title'), slug: document.getElementById('new-slug'),
    templates: document.getElementById('new-templates'), cancel: document.getElementById('new-cancel'), state: document.getElementById('new-state'),
  };
  let templatesLoaded = false;
  async function loadTemplates() {
    if (templatesLoaded) return;
    const j = await fetch('/api/templates').then((r) => r.json());
    nf.templates.replaceChildren();
    let first = true;
    for (const t of j.templates ?? []) {
      const label = document.createElement('label');
      label.className = t.ready ? '' : 'off';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'template';
      radio.value = t.id;
      radio.disabled = !t.ready;
      if (t.ready && first) { radio.checked = true; first = false; }
      label.append(radio, ` ${t.label}`);
      if (t.note) {
        const note = document.createElement('span');
        note.className = 'tnote';
        note.textContent = `（${t.note}）`;
        label.append(note);
      }
      nf.templates.append(label);
    }
    templatesLoaded = true;
  }
  nf.open.addEventListener('click', async () => {
    nf.state.textContent = '';
    try { await loadTemplates(); } catch (e) { nf.state.textContent = `テンプレートが読めません: ${e.message}`; }
    nf.form.hidden = false;
    nf.open.hidden = true;
    nf.title.focus();
  });
  nf.cancel.addEventListener('click', () => { nf.form.hidden = true; nf.open.hidden = false; });
  nf.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const template = nf.form.querySelector('input[name="template"]:checked')?.value;
    nf.state.textContent = '作っています…';
    try {
      const res = await fetch('/api/books', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: nf.title.value, slug: nf.slug.value.trim(), template }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? res.statusText);
      // 新しい本は、話の一覧（巻物の側）から始める。話を足す・題を付けるのはそこ
      location.href = `/b/${encodeURIComponent(j.slug)}/maki`;
    } catch (err) {
      nf.state.textContent = err.message;
    }
  });

  fetch('/api/books')
    .then((r) => r.json())
    .then((j) => { render(j.books ?? []); retarget(); })
    .catch((e) => {
      list.replaceChildren();
      const li = document.createElement('li');
      li.className = 'note';
      li.textContent = `本の一覧が読めません: ${e.message}`;
      list.append(li);
    });
})();
