// 対談の話者：本の設定 speakers の名簿にある名前で始まる行を、吹き出しに包む（rehype の差し込み。VFM が HTML にした後の木を直す）。
// 見本の本で使われていた書き方を両方拾う：
//   **名**　セリフ        … 名前を太字にして全角空白（名簿の label が false なら名前は隠し、アイコンで示す）
//   **名**               … 名前だけの行。次の話者の行・章の中の大きな見出し（# と ##）・区切りの線まで、続く段落・箇条書き・見出しも同じ吹き出し
//   名「セリフ」／名（心の声）／名「（こそこそ）」 … 名前ごと字のまま、吹き出しに包む
// 名簿の形（本の設定）：
//   "speakers": [ { "name": "わたし", "icon": "images/me.png", "side": "right", "color": "#e6f2f8", "accent": "#6fa8c8", "label": false }, … ]
//   side: "left"（既定）/"right"。color: 吹き出しの地の色。accent: 左（右）の線の色。label: 名前の字を出すか（アイコンが無ければ必ず出す）
// 一行の中の改行（hardLineBreaks の <br>）で区切られた行ごとに見るので、空行で区切らず続けて書いた対談でも一行ずつ包む。

const el = (tagName, properties = {}, children = []) => ({ type: 'element', tagName, properties, children });
const text = (value) => ({ type: 'text', value });

function textOf(node) {
  if (node.type === 'text') return node.value;
  return (node.children ?? []).map(textOf).join('');
}

/** 名簿を整える（名前の長い順。前の名前が後ろの名前の頭に当たらないよう） */
export function normalizeSpeakers(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((s) => s && typeof s.name === 'string' && s.name.trim())
    .map((s, i) => ({ ...s, name: s.name.trim(), index: i + 1, side: s.side === 'right' ? 'right' : 'left' }))
    .sort((a, b) => b.name.length - a.name.length);
}

/**
 * 一行（ノードの並び）が話者の行か。
 * 返り値：{ sp, kind: 'bold'|'bold-only'|'bracket', mood: ''|'thought'|'whisper', rest: 名前の後ろのノード }
 */
const FACE = /^(.*?)(?:［([^＃］]+)］)?$/;
function speakerOfLine(nodes, speakers) {
  const first = nodes.find((n) => !(n.type === 'text' && !n.value.trim()));
  if (!first) return null;
  // **名**　…（表情の札 **名［笑］** も。札は太字の中でも、太字のすぐ後ろでもよい）
  if (first.type === 'element' && first.tagName === 'strong') {
    const m = FACE.exec(textOf(first).trim().replace(/[：:]$/, ''));
    const sp = speakers.find((s) => s.name === m[1]);
    if (!sp) return null;
    let face = m[2] ?? null;
    const after = nodes.slice(nodes.indexOf(first) + 1);
    if (!face && after[0]?.type === 'text') {
      const f = /^［([^＃］]+)］/.exec(after[0].value);
      if (f) { face = f[1]; after[0] = text(after[0].value.slice(f[0].length)); }
    }
    // 名前の後ろの全角空白・コロンを外す
    if (after[0]?.type === 'text') after[0] = text(after[0].value.replace(/^[\s　：:]+/, ''));
    const only = after.every((n) => n.type === 'text' && !n.value.trim());
    return { sp, kind: only ? 'bold-only' : 'bold', mood: '', face, rest: only ? [] : after };
  }
  // 名「…」・名（…）（表情の札 名［笑］「…」 も。札は紙に出さない）
  if (first.type === 'text') {
    const lead = /^\s*/.exec(first.value)[0];
    const v = first.value.slice(lead.length);
    for (const sp of speakers) {
      if (!v.startsWith(sp.name)) continue;
      let after = v.slice(sp.name.length);
      const f = /^［([^＃］]+)］/.exec(after);
      if (f) after = after.slice(f[0].length);
      const c = after.slice(0, 2);
      if (!/^[「（(『]/.test(c)) continue;
      const mood = c.startsWith('「（') ? 'whisper' : /^[（(]/.test(c) ? 'thought' : '';
      const rest = f ? [text(lead + sp.name + after), ...nodes.slice(nodes.indexOf(first) + 1)] : nodes;
      return { sp, kind: 'bracket', mood, face: f ? f[1] : null, rest };
    }
  }
  return null;
}

/** p の中身を <br> で行に分ける（br は捨てる。行の位置は最初のノードから） */
function splitLines(p) {
  const lines = [[]];
  for (const c of p.children) {
    if (c.type === 'element' && c.tagName === 'br') { lines.push([]); continue; }
    // <br> の後ろの改行の字（"\n"）は捨てる
    if (c.type === 'text' && lines[lines.length - 1].length === 0) {
      const v = c.value.replace(/^\n/, '');
      if (!v) continue;
      lines[lines.length - 1].push(v === c.value ? c : { ...c, value: v });
      continue;
    }
    lines[lines.length - 1].push(c);
  }
  return lines.filter((l) => l.length);
}



/**
 * 表情の札（名［笑］）：名簿の faces: { "笑": "images/…" } にその表情の絵があればそれ、無ければふだんの icon。
 * 本の設定 speakerFaces: false の本は、札を読んでもふだんの icon のまま（表情を付けない本）。札は紙に出さない
 */
function bubble(sp, mood, opts, face = null) {
  const cls = ['kh-speaker', `kh-speaker-${sp.index}`, `kh-side-${sp.side}`];
  if (mood) cls.push(`kh-${mood}`);
  const icon = (opts.faces !== false && face && sp.faces?.[face]) || sp.icon;
  if (icon) cls.push('kh-has-icon');
  const style = [sp.color ? `--kh-sp-bg: ${sp.color}` : '', sp.accent ? `--kh-sp-accent: ${sp.accent}` : ''].filter(Boolean).join('; ');
  const children = [];
  if (icon) children.push(el('img', { className: ['kh-speaker-icon'], src: opts.iconHref ? opts.iconHref(icon) : icon, alt: face ? `${sp.name}（${face}）` : sp.name }));
  const speech = el('div', { className: ['kh-speech'] }, []);
  children.push(speech);
  return { node: el('div', { className: cls, dataKhSpeaker: sp.name, ...(face ? { dataKhFace: face } : {}), ...(style ? { style } : {}) }, children), speech };
}

/** 名前の札（label が false でアイコンのある話者は、紙では隠し、電子の字だけで読む人のために残す） */
function nameTag(sp) {
  const hidden = sp.label === false && sp.icon;
  return el('span', { className: ['kh-speaker-name', ...(hidden ? ['kh-hidden-name'] : [])] }, [text(sp.name)]);
}

/** rehype の差し込みを作る */
export function rehypeSpeakers(list, opts = {}) {
  const speakers = normalizeSpeakers(list);
  return () => (tree) => {
    if (!speakers.length) return;
    const visit = (parent) => {
      if (!parent.children) return;
      const out = [];
      let open = null; // 名前だけの行で開いた吹き出し（続く塊を入れる）
      let last = null; // 直前に作った吹き出し（同じ段落の続きの行を入れる）
      // 鍵括弧が閉じないまま段落が終わった発言は、閉じるまで後ろの段落も同じ吹き出しへ（depth＝開いたままの数）
      let depth = 0;
      const bracketDelta = (nodes) => {
        const t = nodes.map(textOf).join('');
        return (t.match(/[「『]/g) ?? []).length - (t.match(/[」』]/g) ?? []).length;
      };
      for (const node of parent.children) {
        if (node.type !== 'element') {
          (open ? open.speech.children : out).push(node);
          continue;
        }
        // 塊の区切り：大きな見出しと区切りの線で、名前だけの行の吹き出しは閉じる
        // 名前だけの行の吹き出しの中の小さな見出し（### 以下。VFM は見出しごとに section で包む）は、節ごと吹き出しへ
        if (open && node.tagName === 'section' && !/level[12]\b/.test(String(node.properties?.className ?? ''))) {
          open.speech.children.push(node);
          continue;
        }
        // 区切りの線（---）は、名前だけの行で開いた吹き出しの中では、その発言の中の区切りとして入れる（閉じない）
        if (open && node.tagName === 'hr') { open.speech.children.push(node); continue; }
        // 書き手がはっきり閉じる印（［＃話者ここまで］）：閉じて、印は捨てる
        if (node.tagName === 'div' && [].concat(node.properties?.className ?? []).includes('kh-speaker-end')) { open = null; last = null; depth = 0; continue; }
        if (/^h[12]$/.test(node.tagName) || node.tagName === 'hr' || node.tagName === 'section') {
          open = null; last = null;
          if (node.tagName === 'section') visit(node);
          out.push(node);
          continue;
        }
        if (node.tagName !== 'p') {
          if (['blockquote', 'div', 'aside'].includes(node.tagName) && !open) visit(node);
          if (open) open.speech.children.push(node); else { out.push(node); last = null; }
          continue;
        }
        const lines = splitLines(node);
        const hits = lines.map((l) => speakerOfLine(l, speakers));
        if (!hits.some(Boolean)) {
          if (open) {
            open.speech.children.push(node);
            if (open.quoted) { depth += bracketDelta(node.children); if (depth <= 0) { open = null; depth = 0; } }
          } else { out.push(node); last = null; }
          continue;
        }
        // 行ごとに吹き出しへ。話者の行でない行は、直前の吹き出し（無ければ素の段落）へ続ける
        let plain = null;
        lines.forEach((line, k) => {
          const hit = hits[k];
          // 行の位置：字の位置が無ければ、段落の始まり＋何行目（<br> 一つが原稿の一行）
          const position = line.find((n) => n.position?.start)?.position
            ?? (node.position ? { start: { line: node.position.start.line + k }, end: { line: node.position.start.line + k } } : undefined);
          if (hit) {
            open = null;
            plain = null;
            depth = hit.kind === 'bold-only' ? 0 : Math.max(0, bracketDelta(hit.rest));
            const b = bubble(hit.sp, hit.mood, opts, hit.face);
            out.push(b.node);
            last = b;
            if (hit.kind === 'bold-only') {
              b.speech.children.push(el('p', { className: ['kh-speaker-label'] }, [nameTag(hit.sp)]));
              b.speech.children[0].position = position;
              open = b;
            } else if (hit.kind === 'bold') {
              // 名前を隠す話者は、名前の後ろの空白も紙には出さない（隠した名前の札の中に入れる）
              const tag = nameTag(hit.sp);
              if (tag.properties.className.includes('kh-hidden-name')) tag.children[0].value += '　';
              const p = el('p', {}, tag.properties.className.includes('kh-hidden-name') ? [tag, ...hit.rest] : [tag, text('　'), ...hit.rest]);
              p.position = position;
              b.speech.children.push(p);
            } else {
              const p = el('p', {}, hit.rest);
              p.position = position;
              b.speech.children.push(p);
            }
            b.node.position = position;
            return;
          }
          const target = open ?? last;
          if (target) {
            const p = el('p', {}, line);
            p.position = position;
            target.speech.children.push(p);
            if (depth > 0) depth = Math.max(0, depth + bracketDelta(line));
          } else {
            if (!plain) { plain = el('p', {}, []); plain.position = position; out.push(plain); }
            else plain.children.push(el('br'));
            plain.children.push(...line);
          }
        });
        // 段落の終わり＝空行。名前だけの行で開いた吹き出しは続くが、一行の発言の吹き出しには、次の段落を入れない
        // （鍵括弧が開いたままなら、閉じるまで続ける）
        if (!open && last && depth > 0) { open = last; open.quoted = true; }
        last = null;
      }
      parent.children = out;
    };
    // VFM は見出しごとに <section> で包むが、名前だけの行の吹き出しは見出しをまたいで続くので、話者のある本では包みを外して平らにする
    const flatten = (node) => {
      if (!node.children) return;
      node.children = node.children.flatMap((c) => (c.type === 'element' && c.tagName === 'section' && /\blevel\d\b/.test([].concat(c.properties?.className ?? []).join(' ')) ? (flatten(c), c.children) : (flatten(c), [c])));
    };
    flatten(tree);
    visit(tree);
    // 中身が三つまでの吹き出しに印 kh-short（紙で頁をまたがせない。長い物は割ってよい）
    const mark = (node) => {
      for (const c of node.children ?? []) {
        if (c.type !== 'element') continue;
        const cls = [].concat(c.properties?.className ?? []);
        if (cls.includes('kh-speaker')) {
          const speech = c.children.find((x) => x.type === 'element' && [].concat(x.properties?.className ?? []).includes('kh-speech'));
          if ((speech?.children ?? []).filter((x) => x.type === 'element').length <= 3) c.properties.className = [...cls, 'kh-short'];
        } else mark(c);
      }
    };
    mark(tree);
  };
}
