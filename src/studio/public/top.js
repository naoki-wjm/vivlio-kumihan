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
        a.href = hrefOf(b.slug);
        a.append(title);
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
