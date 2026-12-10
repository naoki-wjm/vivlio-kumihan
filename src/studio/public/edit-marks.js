// 原稿の字をそのまま打つ欄（textarea）に、飾りの記号を入れる。巻物の横書きの欄・見開きの右の欄・紙面に直に打つ欄で使う。
// 縦書きの本と横書きの本で、使える記法が違う（縦は src/linebreak.js、横は src/yoko/markdown.js が読む物）。
// 入れ方：
//   wrap   選んだ字を前後で包む（選んでいなければ記号の対だけ入れ、間にカーソル）
//   note   選んだ字の後ろに注記（縦書きの傍点・傍線・縦中横。選ぶのは要る）
//   ruby   選んだ字を親字にして読みの所を空けて入れ、読みの所にカーソル
//   line   カーソルの行（選んだ行みな）の頭に記号
//   own    その記号だけの行を、カーソルの行の後ろに足す
// 打つのは document.execCommand('insertText') なので、打ったのと同じく input が出て、取り消しも効く。
(function () {
  const TATE = [
    { id: 'ruby', label: 'ルビ', title: '選んだ字にルビ（｜親字《読み》）', type: 'ruby', make: (t) => [`｜${t}《`, '》'] },
    { id: 'tcy', label: '縦中横', title: '選んだ字（1〜4 字）を縦中横に', type: 'note', max: 4, make: (t) => `［＃「${t}」は縦中横］` },
    { id: 'bouten', label: '傍点', title: '選んだ字に傍点', type: 'note', make: (t) => `［＃「${t}」に傍点］` },
    { id: 'bousen', label: '傍線', title: '選んだ字に傍線', type: 'note', make: (t) => `［＃「${t}」に傍線］` },
    { id: 'bold', label: '太字', title: '選んだ字を太字に（**…**）', type: 'wrap', before: '**', after: '**' },
    { id: 'italic', label: '斜体', title: '選んだ字を斜体に（*…*）', type: 'wrap', before: '*', after: '*' },
  ];
  const YOKO = [
    { id: 'bold', label: '太字', title: '選んだ字を太字に（**…**）', type: 'wrap', before: '**', after: '**' },
    { id: 'italic', label: '斜体', title: '選んだ字を斜体に（*…*）', type: 'wrap', before: '*', after: '*' },
    { id: 'strike', label: '打消', title: '選んだ字に打ち消し線（~~…~~）', type: 'wrap', before: '~~', after: '~~' },
    { id: 'mark', label: '印', title: '選んだ字に蛍光ペンの印（==…==）', type: 'wrap', before: '==', after: '==' },
    { id: 'ruby', label: 'ルビ', title: '選んだ字にルビ（{親字|読み}）', type: 'ruby', make: (t) => [`{${t}|`, '}'] },
    { id: 'code', label: 'コード', title: '選んだ字をコードの字に（`…`）', type: 'wrap', before: '`', after: '`' },
    { id: 'fence', label: 'コード枠', title: '選んだ行をコードの枠で囲む（``` から ``` まで）。選んでいなければ空の枠を足す', type: 'fence' },
    { id: 'h2', label: '見出し', title: 'この行を節の見出しに（## ）', type: 'line', prefix: '## ' },
    { id: 'h3', label: '小見出し', title: 'この行を項の見出しに（### ）', type: 'line', prefix: '### ' },
    { id: 'ul', label: '箇条', title: 'この行を箇条書きに（- ）', type: 'line', prefix: '- ' },
    { id: 'ol', label: '番号', title: 'この行を番号つきの箇条書きに（1. ）', type: 'line', prefix: '1. ' },
    { id: 'quote', label: '引用', title: 'この行を引用に（> ）', type: 'line', prefix: '> ' },
    { id: 'callout', label: '囲み', title: 'この行を囲みに（> [!note] ）', type: 'line', prefix: '> [!note] ' },
    { id: 'chitsuki', label: '地付き', title: 'この行を右へ寄せる（［＃地付き］）', type: 'line', prefix: '［＃地付き］' },
    { id: 'memo', label: 'メモ', title: '本に出ないメモ（%%…%%）', type: 'wrap', before: '%%', after: '%%' },
    { id: 'pagebreak', label: '改ページ', title: 'この行の後ろで頁を改める（［＃改ページ］）', type: 'own', text: '［＃改ページ］' },
  ];

  /** 欄の今の選択を text で置き換え、カーソル（または選択）を from〜to（置き換えた所の頭から数えて）に置く */
  function put(ta, s, e, text, from, to = from) {
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(s, e);
    // insertText が効かない時（古いブラウザ）は setRangeText にして、input を自分で出す
    if (!document.execCommand('insertText', false, text)) {
      ta.setRangeText(text, s, e, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    ta.setSelectionRange(s + from, s + to);
  }

  /** 飾りを一つ当てる。うまく行かない時は、わけを文で返す（呼ぶ側が知らせる） */
  function apply(ta, item) {
    const v = ta.value;
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const t = v.slice(s, e);
    switch (item.type) {
      case 'wrap': {
        if (t.includes('\n')) return '一行の中の字を選んでください';
        // 選んだ端の空白は外に出す（**太字 ** は太字にならない）
        const lead = t.match(/^[\s　]*/)[0];
        const trail = t.slice(lead.length).match(/[\s　]*$/)[0];
        const body = t.slice(lead.length, t.length - trail.length);
        const text = lead + item.before + body + item.after + trail;
        if (!body) put(ta, s, e, text, lead.length + item.before.length);
        else put(ta, s, e, text, text.length);
        return null;
      }
      case 'note': {
        if (!t) return `${item.label}にする字を選んでください`;
        // 太字・斜体の記号（*）をまたぐと、記号の対が崩れる
        if (/[\n「」［］＃《》|｜*]/.test(t)) return 'ルビ・注記・太字や斜体の記号の無い、一行の中の字を選んでください';
        if (item.max && [...t].length > item.max) return `${item.label}は ${item.max} 字までにしてください`;
        const text = t + item.make(t);
        put(ta, s, e, text, text.length);
        return null;
      }
      case 'ruby': {
        if (t.includes('\n')) return '一行の中の字を選んでください';
        const [a, b] = item.make(t);
        put(ta, s, e, a + b, a.length);
        return null;
      }
      case 'line': {
        // 選んだ行みなの頭に（もう付いていれば付けない）
        const start = v.lastIndexOf('\n', s - 1) + 1;
        let end = v.indexOf('\n', Math.max(s, e - (e > s && v[e - 1] === '\n' ? 1 : 0)));
        if (end < 0) end = v.length;
        const lines = v.slice(start, end).split('\n');
        const out = lines.map((l) => (l.startsWith(item.prefix) ? l : item.prefix + l)).join('\n');
        const added = item.prefix.length * lines.filter((l) => !l.startsWith(item.prefix)).length;
        const caret = e - start + added;
        put(ta, start, end, out, caret);
        return null;
      }
      case 'fence': {
        const start = v.lastIndexOf('\n', s - 1) + 1;
        let end = v.indexOf('\n', Math.max(s, e - (e > s && v[e - 1] === '\n' ? 1 : 0)));
        if (end < 0) end = v.length;
        const lines = v.slice(start, end);
        if (s === e) {
          // 空の行ならその行を枠に、字のある行ならその後ろに空の枠を足す。カーソルは枠の中
          if (!lines.trim()) { put(ta, start, end, '```\n\n```', 4); return null; }
          put(ta, end, end, '\n```\n\n```', 5);
          return null;
        }
        const text = `\`\`\`\n${lines}\n\`\`\``;
        put(ta, start, end, text, text.length);
        return null;
      }
      case 'own': {
        // カーソルの行の終わりに、改行してその記号だけの行
        let end = v.indexOf('\n', e);
        if (end < 0) end = v.length;
        const text = `\n${item.text}`;
        put(ta, end, end, text, text.length);
        return null;
      }
      default:
        return null;
    }
  }

  /** 本の向きの飾りの並び */
  const itemsFor = (yoko) => (yoko ? YOKO : TATE);

  /**
   * 飾りのボタンを box に並べる。押した時の打つ欄は target() で決める（紙面に直に打つ欄と右の欄を持ち替えるため）。
   * ボタンを押しても欄のカーソル・選択が消えないよう、mousedown は止める
   */
  function buildButtons(box, yoko, target, onError) {
    box.replaceChildren();
    for (const item of itemsFor(yoko)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = item.label;
      b.title = item.title;
      b.dataset.mark = item.id;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        const ta = target();
        if (!ta || ta.disabled || ta.readOnly) return;
        const err = apply(ta, item);
        if (err) onError?.(err);
      });
      box.append(b);
    }
  }

  window.KhMarks = { TATE, YOKO, itemsFor, apply, buildButtons };
})();
