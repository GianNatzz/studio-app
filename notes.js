'use strict';
/* ---------- Appunti: il file che scrivi tu, per materia ----------
   Due modalità, come nel PDF:
   - ✍️ Scrivi: titoli, grassetto, colori, elenchi, tabelle, schemi, foto, "✨ Claude" che crea schemi e tabelle.
   - ✏️ Sottolinea: selezioni e diventa subito parola chiave (<mark class="kw" data-k>), che finisce in "Parole chiave".
   Tutto sta in d.html (ripulito da cleanNoteHtml). d.text = versione testo (con tabelle, schemi e testo delle foto)
   per flashcard, AI e chat. Le foto sono in IndexedDB (img:<docId>:<id>, elenco in d.imgs; testo letto in d.imgText). */

const NOTE_COLORS = [['red', 'Rosso'], ['orange', 'Arancione'], ['green', 'Verde'], ['blue', 'Blu'], ['purple', 'Viola']];
const NOTE_TAGS = new Set(['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'MARK', 'SPAN', 'H2', 'H3', 'UL', 'OL', 'LI',
  'BLOCKQUOTE', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'IMG', 'FIGURE']);
const NOTE_MODE = 'studio-note-mode';

/* ---------- Pulizia dell'HTML (solo ciò che l'editor sa fare) ---------- */
function cleanNoteHtml(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  let oldMark = 0;
  const walk = el => [...el.childNodes].forEach(n => {
    if (n.nodeType === 3) return;
    if (n.nodeType !== 1 || /^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|TEMPLATE|SVG|MATH)$/i.test(n.tagName)) { n.remove(); return; }
    if (n.tagName === 'FIGURE') {
      // Schema: tengo solo i dati (ricontrollati); il disegno lo rifà il codice.
      const data = schemaParse(n.getAttribute('data-schema'));
      if (!data) { n.remove(); return; }
      const f = doc.createElement('figure');
      f.className = 'schema';
      f.setAttribute('data-schema', JSON.stringify(data));
      n.replaceWith(f);
      return;
    }
    walk(n);
    if (!NOTE_TAGS.has(n.tagName)) { n.replaceWith(...n.childNodes); return; }
    const keep = {};
    if (n.tagName === 'MARK') keep['data-k'] = /^[a-z0-9]{1,20}$/.test(n.getAttribute('data-k') || '') ? n.getAttribute('data-k') : 'o' + (oldMark++);
    if (n.tagName === 'SPAN') {
      const c = (n.getAttribute('class') || '').match(/\btc-(red|orange|green|blue|purple|none)\b/);
      if (!c) { n.replaceWith(...n.childNodes); return; }
      keep.class = 'tc-' + c[1];
    }
    if (n.tagName === 'IMG') {
      const k = n.getAttribute('data-img') || '';
      if (!/^img:[a-z0-9]+:[a-z0-9]+$/.test(k)) { n.remove(); return; }
      keep['data-img'] = k;
      keep.class = 'note-img';
      if (/^[sml]$/.test(n.getAttribute('data-w') || '')) keep['data-w'] = n.getAttribute('data-w');
    }
    [...n.attributes].forEach(a => n.removeAttribute(a.name));
    if (n.tagName === 'MARK') n.className = 'kw';
    Object.entries(keep).forEach(([a, v]) => n.setAttribute(a, v));
  });
  walk(doc.body);
  return doc.body.innerHTML;
}

/* ---------- Testo per AI, chat e flashcard ---------- */
function noteHtmlToText(html, d) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const BLOCK = /^(P|DIV|H2|H3|LI|BLOCKQUOTE|TR|UL|OL|TABLE)$/;
  const out = [];
  const walk = n => {
    if (n.nodeType === 3) { out.push(n.data); return; }
    if (n.nodeType !== 1) return;
    const t = n.tagName;
    if (t === 'BR') { out.push('\n'); return; }
    if (t === 'HR') { out.push('\n---\n'); return; }
    if (t === 'FIGURE') { const s = schemaParse(n.getAttribute('data-schema')); if (s) out.push('\n' + schemaToText(s) + '\n'); return; }
    if (t === 'IMG') {
      const id = (n.getAttribute('data-img') || '').split(':')[2];
      const tx = d && d.imgText && d.imgText[id];
      out.push(`\n[Foto${tx ? ` — testo che si legge nella foto: ${tx}` : ''}]\n`);
      return;
    }
    if (BLOCK.test(t)) out.push('\n');
    if (t === 'H2') out.push('## ');
    if (t === 'H3') out.push('### ');
    if (t === 'LI') out.push('- ');
    [...n.childNodes].forEach(walk);
    if (t === 'TD' || t === 'TH') out.push(' | ');
    if (BLOCK.test(t)) out.push('\n');
  };
  [...doc.body.childNodes].forEach(walk);
  return out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Parole chiave degli appunti: [{k, text, ctx (frase/blocco), head (titolo sopra)}] in ordine.
function noteKeywords(d) {
  const doc = new DOMParser().parseFromString(`<body>${cleanNoteHtml(d.html || '')}</body>`, 'text/html');
  const groups = new Map();
  let head = '';
  const all = doc.body.querySelectorAll('h2, h3, mark.kw');
  all.forEach(el => {
    if (el.tagName !== 'MARK') { head = el.textContent.trim(); return; }
    const k = el.dataset.k;
    const block = el.closest('p, li, td, th, h2, h3, blockquote, div') || el.parentElement;
    if (!groups.has(k)) groups.set(k, { k, parts: [], ctx: block ? block.textContent.trim() : '', head });
    groups.get(k).parts.push(el.textContent);
  });
  return [...groups.values()].map(g => ({ k: g.k, text: g.parts.join('').trim(), ctx: g.ctx, head: g.head })).filter(g => g.text);
}
function noteKwCount(d) { return d.html && d.html.includes('kw') ? noteKeywords(d).length : 0; }

/* ---------- Avvolgere il testo selezionato (colori e sottolineature) ---------- */
function textNodesIn(range, root) {
  const base = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentNode;
  const w = document.createTreeWalker(base, NodeFilter.SHOW_TEXT);
  const out = [];
  let n;
  if (base.nodeType === 3) return [base];
  while ((n = w.nextNode())) {
    if (!range.intersectsNode(n) || !n.data.length) continue;
    if (n.parentElement.closest('figure') || !root.contains(n)) continue;
    out.push(n);
  }
  if (!out.length && range.startContainer.nodeType === 3) out.push(range.startContainer);
  return out;
}
// Avvolge ogni pezzo di testo della selezione in un elemento nuovo (make()); skip(n) = pezzo da saltare.
function wrapRange(range, root, make, skip) {
  const nodes = textNodesIn(range, root);
  const made = [];
  nodes.forEach(tn => {
    const s = tn === range.startContainer ? range.startOffset : 0;
    const e = tn === range.endContainer ? range.endOffset : tn.data.length;
    if (e <= s) return;
    if (!tn.data.slice(s, e).trim() && /^(UL|OL|TABLE|TBODY|THEAD|TR|DIV)$/.test(tn.parentElement.tagName)) return;
    if (skip && skip(tn)) return;
    let mid = tn;
    if (e < tn.data.length) tn.splitText(e);
    if (s > 0) mid = tn.splitText(s);
    const el = make();
    mid.parentNode.insertBefore(el, mid);
    el.appendChild(mid);
    made.push(el);
  });
  return made;
}
function unwrap(el) { el.replaceWith(...el.childNodes); }
// Unisce elementi uguali vicini (es. due <span class="tc-red"> di fila).
function mergeSiblings(root, sel, same) {
  root.querySelectorAll(sel).forEach(el => {
    const p = el.previousSibling;
    if (p && p.nodeType === 1 && p.matches(sel) && same(p, el)) { while (el.firstChild) p.appendChild(el.firstChild); el.remove(); }
  });
  root.normalize();
}

function applyNoteColor(ed, color) {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed || !ed.contains(sel.getRangeAt(0).commonAncestorContainer)) { toast('Seleziona prima il testo da colorare'); return false; }
  const r = sel.getRangeAt(0);
  // I colori già messi dentro la selezione vengono sostituiti.
  [...ed.querySelectorAll('span[class^="tc-"]')].filter(s => r.intersectsNode(s) && rangeContains(r, s)).forEach(unwrap);
  wrapRange(r, ed, () => { const s = document.createElement('span'); s.className = 'tc-' + color; return s; });
  // "Automatico" dentro un pezzo colorato: tc-none torna al colore normale.
  ed.querySelectorAll('span.tc-none').forEach(s => { if (!s.parentElement.closest('span[class^="tc-"]')) unwrap(s); });
  mergeSiblings(ed, 'span[class^="tc-"]', (a, b) => a.className === b.className);
  sel.removeAllRanges();
  return true;
}
function rangeContains(r, node) {
  const nr = document.createRange(); nr.selectNodeContents(node);
  return r.compareBoundaryPoints(Range.START_TO_START, nr) <= 0 && r.compareBoundaryPoints(Range.END_TO_END, nr) >= 0;
}

/* ---------- Schemi: mappa (riquadri e frecce), albero, passaggi ---------- */
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
function schemaParse(raw) {
  let s;
  try { s = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
  if (!s || typeof s !== 'object') return null;
  const title = clip(s.title, 120);
  if (s.type === 'steps') {
    const items = (Array.isArray(s.items) ? s.items : []).map(t => clip(t, 300)).filter(Boolean).slice(0, 40);
    return items.length ? { type: 'steps', title, items } : null;
  }
  if (s.type === 'tree') {
    let count = 0;
    const node = (n, depth) => {
      if (!n || count > 150 || depth > 8) return null;
      count++;
      return { t: clip(n.t, 200), c: (Array.isArray(n.c) ? n.c : []).map(x => node(x, depth + 1)).filter(Boolean) };
    };
    const root = node(s.root, 0);
    return root && (root.t || root.c.length) ? { type: 'tree', title, root } : null;
  }
  if (s.type === 'map') {
    const nodes = (Array.isArray(s.nodes) ? s.nodes : []).slice(0, 80).map(n => ({
      id: clip(n.id, 20).replace(/[^a-z0-9]/gi, '') || uid(), t: clip(n.t, 200),
      x: Math.max(0, Math.min(4000, Math.round(+n.x || 0))), y: Math.max(0, Math.min(4000, Math.round(+n.y || 0)))
    }));
    const ids = new Set(nodes.map(n => n.id));
    const edges = (Array.isArray(s.edges) ? s.edges : []).filter(e => e && ids.has(e.a) && ids.has(e.b) && e.a !== e.b)
      .slice(0, 200).map(e => ({ a: e.a, b: e.b, t: clip(e.t, 80) }));
    return nodes.length ? { type: 'map', title, nodes, edges } : null;
  }
  return null;
}
function schemaToText(s) {
  const head = s.title ? s.title + '\n' : '';
  if (s.type === 'steps') return 'Schema a passaggi: ' + head + s.items.join(' → ');
  if (s.type === 'tree') {
    const lines = [];
    const rec = (n, d) => { lines.push('  '.repeat(d) + '- ' + n.t); n.c.forEach(c => rec(c, d + 1)); };
    rec(s.root, 0);
    return 'Schema ad albero: ' + head + lines.join('\n');
  }
  const name = Object.fromEntries(s.nodes.map(n => [n.id, n.t]));
  return 'Mappa concettuale: ' + head + s.nodes.map(n => '[' + n.t + ']').join(' ') + '\n' +
    s.edges.map(e => `${name[e.a]} →${e.t ? ' (' + e.t + ')' : ''} ${name[e.b]}`).join('\n');
}
function schemaInner(s) {
  const title = s.title ? `<figcaption>${esc(s.title)}</figcaption>` : '';
  if (s.type === 'steps') {
    return title + `<div class="sch-steps">${s.items.map((t, i) => `${i ? '<span class="sch-arrow" aria-hidden="true">→</span>' : ''}<div class="sch-box"><span class="sch-n">${i + 1}</span>${esc(t)}</div>`).join('')}</div>`;
  }
  if (s.type === 'tree') {
    const rec = n => `<li><div class="sch-box">${esc(n.t)}</div>${n.c.length ? `<ul>${n.c.map(rec).join('')}</ul>` : ''}</li>`;
    return title + `<div class="sch-tree"><ul>${rec(s.root)}</ul></div>`;
  }
  return title + `<div class="sch-map-wrap"><div class="sch-map">${s.nodes.map(n =>
    `<div class="sch-box" data-id="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px">${esc(n.t) || '&nbsp;'}</div>`).join('')}<svg class="sch-lines"></svg></div></div>`;
}
// Disegna (o ridisegna) gli schemi dentro root.
function renderSchemas(root, editable) {
  root.querySelectorAll('figure.schema').forEach(f => {
    const s = schemaParse(f.getAttribute('data-schema'));
    if (!s) { f.remove(); return; }
    f.setAttribute('contenteditable', 'false');
    f.dataset.type = s.type;
    if (editable) f.title = 'Tocca per modificare lo schema';
    f.innerHTML = schemaInner(s);
    if (s.type === 'map') layoutMap(f.querySelector('.sch-map-wrap'), s);
    // Albero più largo dello schermo: parto dal centro (dove c'è il concetto principale).
    if (s.type === 'tree') requestAnimationFrame(() => { f.scrollLeft = (f.scrollWidth - f.clientWidth) / 2; });
  });
}
// Mappa: misuro i riquadri, disegno le frecce e la rimpicciolisco se è più larga dello spazio.
function layoutMap(wrap, s) {
  const map = wrap.querySelector('.sch-map'), svg = map.querySelector('.sch-lines');
  const draw = () => {
    if (!wrap.isConnected) return;
    const box = {};
    let W = 0, H = 0;
    map.querySelectorAll('.sch-box').forEach(b => {
      const r = { x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight };
      box[b.dataset.id] = r;
      W = Math.max(W, r.x + r.w); H = Math.max(H, r.y + r.h);
    });
    W += 16; H += 16;
    map.style.width = W + 'px'; map.style.height = H + 'px';
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const edge = (r, tx, ty) => { // punto sul bordo del riquadro r verso (tx,ty)
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = tx - cx, dy = ty - cy;
      if (!dx && !dy) return [cx, cy];
      const k = Math.min(Math.abs((r.w / 2 + 3) / (dx || 1e-9)), Math.abs((r.h / 2 + 3) / (dy || 1e-9)));
      return [cx + dx * k, cy + dy * k];
    };
    svg.innerHTML = `<defs><marker id="sch-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="sch-ah"/></marker></defs>` +
      s.edges.map(e => {
        const A = box[e.a], B = box[e.b];
        if (!A || !B) return '';
        const [x1, y1] = edge(A, B.x + B.w / 2, B.y + B.h / 2), [x2, y2] = edge(B, A.x + A.w / 2, A.y + A.h / 2);
        const lbl = e.t ? `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 5}" text-anchor="middle" class="sch-lbl">${esc(e.t)}</text>` : '';
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" marker-end="url(#sch-ah)"/>${lbl}`;
      }).join('');
    // Sul telefono rimpicciolisco fino al 60%, poi si scorre di lato.
    const avail = wrap.clientWidth || W;
    const k = Math.max(0.6, Math.min(1, avail / W));
    map.style.transform = k < 1 ? `scale(${k})` : '';
    wrap.style.height = Math.ceil(H * k) + 'px';
  };
  draw();
  requestAnimationFrame(draw);
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => { if (!wrap.isConnected) ro.disconnect(); else draw(); });
    ro.observe(wrap);
  }
  wrap._redraw = draw;
}
// Disposizione automatica di una mappa senza coordinate (quella fatta da Claude): a livelli dall'alto.
function autoLayoutMap(nodes, edges) {
  const inc = new Map(nodes.map(n => [n.id, 0]));
  edges.forEach(e => inc.set(e.b, (inc.get(e.b) || 0) + 1));
  const level = new Map();
  const roots = nodes.filter(n => !inc.get(n.id));
  const queue = (roots.length ? roots : nodes.slice(0, 1)).map(n => { level.set(n.id, 0); return n.id; });
  while (queue.length) {
    const id = queue.shift();
    edges.filter(e => e.a === id).forEach(e => { if (!level.has(e.b)) { level.set(e.b, level.get(id) + 1); queue.push(e.b); } });
  }
  nodes.forEach(n => { if (!level.has(n.id)) level.set(n.id, 0); });
  const rows = [];
  nodes.forEach(n => { const l = level.get(n.id); (rows[l] = rows[l] || []).push(n); });
  // Ogni riga ordinata sotto i propri "genitori" (meno frecce che si incrociano).
  for (let l = 1; l < rows.length; l++) {
    const prev = new Map((rows[l - 1] || []).map((n, i) => [n.id, i]));
    const score = n => { const ps = edges.filter(e => e.b === n.id && prev.has(e.a)).map(e => prev.get(e.a)); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 1e3; };
    if (rows[l]) rows[l].sort((a, b) => score(a) - score(b));
  }
  const widest = Math.max(...rows.map(r => (r || []).length));
  const COLW = 210, ROWH = 130;
  rows.forEach((r, l) => (r || []).forEach((n, i) => {
    n.x = Math.round((widest - r.length) * COLW / 2 + i * COLW) + 10;
    n.y = l * ROWH + 10;
  }));
  return nodes;
}
function newSchema(type) {
  if (type === 'steps') return { type, title: '', items: ['Primo passaggio', 'Secondo passaggio', 'Terzo passaggio'] };
  if (type === 'tree') return { type, title: '', root: { t: 'Concetto principale', c: [{ t: 'Idea 1', c: [] }, { t: 'Idea 2', c: [] }] } };
  return { type: 'map', title: '', nodes: [{ id: 'a', t: 'Concetto', x: 220, y: 10 }, { id: 'b', t: 'Idea collegata', x: 20, y: 140 }, { id: 'c', t: 'Altra idea', x: 420, y: 140 }],
    edges: [{ a: 'a', b: 'b', t: '' }, { a: 'a', b: 'c', t: '' }] };
}
const SCHEMA_NAMES = { map: '🗺️ Mappa', tree: '🌳 Albero', steps: '➡️ Passaggi' };

// Albero ↔ testo rientrato (2 spazi o tab per livello; "-" o "•" all'inizio facoltativi).
function treeToOutline(root) {
  const lines = [];
  const rec = (n, d) => { lines.push('  '.repeat(d) + n.t); n.c.forEach(c => rec(c, d + 1)); };
  rec(root, 0);
  return lines.join('\n');
}
function outlineToTree(text) {
  const lines = text.split('\n').map(l => {
    const m = l.replace(/\t/g, '  ').match(/^(\s*)(?:[-•*]\s*)?(.*)$/);
    return { d: Math.floor(m[1].length / 2), t: m[2].trim() };
  }).filter(l => l.t);
  if (!lines.length) return null;
  const root = { t: lines[0].t, c: [] };
  const stack = [{ d: -1, n: { c: [root] } }, { d: lines[0].d, n: root }];
  lines.slice(1).forEach(l => {
    while (stack.length > 1 && stack[stack.length - 1].d >= l.d) stack.pop();
    const n = { t: l.t, c: [] };
    stack[stack.length - 1].n.c.push(n);
    stack.push({ d: l.d, n });
  });
  // Più righe al primo livello: le metto tutte sotto la prima.
  return root;
}

// Finestra per creare o modificare uno schema. onDone(schema | null = elimina).
function openSchemaEditor(s, onDone, isNew) {
  s = JSON.parse(JSON.stringify(s));
  openModal(body => {
    body.closest('.modal-box').classList.add('schema-modal');
    const foot = `<div class="row sch-foot">
      <button class="primary" id="se-ok">✓ ${isNew ? 'Inserisci' : 'Fatto'}</button>
      <button id="se-x">Annulla</button>
      ${isNew ? '' : '<button class="link danger" id="se-del">🗑 Elimina schema</button>'}</div>`;
    const titleIn = `<label for="se-title">Titolo (facoltativo)</label><input type="text" id="se-title" value="${esc(s.title)}" placeholder="es. Le fonti del diritto">`;
    if (s.type === 'map') {
      body.innerHTML = `${titleIn}
        <div class="sch-tools row">
          <button type="button" id="se-add">＋ Riquadro</button>
          <button type="button" id="se-link" disabled>🔗 Collega</button>
          <button type="button" id="se-delnode" disabled>🗑 Riquadro</button>
          <span class="muted small" id="se-hint">Trascina i riquadri per spostarli. Toccane uno per scriverci.</span>
        </div>
        <div class="sch-edit-area"><figure class="schema sch-editing" data-type="map"></figure></div>
        <div id="se-sel" class="sch-selbox hidden"></div>${foot}`;
      wireMapEditor(body, s);
    } else {
      const isTree = s.type === 'tree';
      body.innerHTML = `${titleIn}
        <label for="se-text">${isTree ? 'Scrivi un concetto per riga. Per metterlo <b>sotto</b> a quello sopra, inizia la riga con due spazi (o Tab) in più.' : 'Un passaggio per riga, nell\'ordine.'}</label>
        <textarea id="se-text" class="big" rows="8" spellcheck="true">${esc(isTree ? treeToOutline(s.root) : s.items.join('\n'))}</textarea>
        ${isTree ? '<div class="row" style="margin:6px 0"><button type="button" id="se-in">→ Sposta sotto</button><button type="button" id="se-out">← Sposta su</button><span class="muted small">sulla riga dove sei</span></div>' : ''}
        <p class="muted small" style="margin:8px 0 4px">Anteprima</p>
        <figure class="schema sch-preview"></figure>${foot}`;
      const ta = body.querySelector('#se-text'), pv = body.querySelector('.sch-preview');
      const upd = () => {
        if (isTree) { const r = outlineToTree(ta.value); if (r) s.root = r; } else s.items = ta.value.split('\n').map(t => t.trim()).filter(Boolean);
        pv.setAttribute('data-schema', JSON.stringify(s));
        renderSchemas(pv.parentElement);
      };
      ta.addEventListener('input', upd);
      ta.addEventListener('keydown', e => {
        if (e.key === 'Tab' && isTree) { e.preventDefault(); shiftLine(ta, e.shiftKey ? -1 : 1); upd(); }
      });
      if (isTree) {
        body.querySelector('#se-in').onclick = () => { shiftLine(ta, 1); upd(); ta.focus(); };
        body.querySelector('#se-out').onclick = () => { shiftLine(ta, -1); upd(); ta.focus(); };
      }
      upd();
    }
    body.querySelector('#se-ok').onclick = () => {
      s.title = body.querySelector('#se-title').value.trim();
      const ok = schemaParse(s);
      if (!ok) { toast('Lo schema è vuoto'); return; }
      closeModal(); onDone(ok);
    };
    body.querySelector('#se-x').onclick = closeModal;
    const del = body.querySelector('#se-del');
    if (del) del.onclick = () => { closeModal(); onDone(null); };
  }, isNew ? 'Nuovo schema: ' + SCHEMA_NAMES[s.type] : 'Modifica schema');
}
function shiftLine(ta, dir) {
  const v = ta.value, p = ta.selectionStart;
  const a = v.lastIndexOf('\n', p - 1) + 1;
  if (dir > 0) { ta.value = v.slice(0, a) + '  ' + v.slice(a); ta.selectionStart = ta.selectionEnd = p + 2; }
  else {
    const n = v.slice(a, a + 2) === '  ' ? 2 : v[a] === ' ' ? 1 : 0;
    ta.value = v.slice(0, a) + v.slice(a + n); ta.selectionStart = ta.selectionEnd = Math.max(a, p - n);
  }
}

// Editor visivo della mappa: trascina, tocca per scrivere, collega due riquadri.
function wireMapEditor(body, s) {
  const fig = body.querySelector('.sch-editing'), selBox = body.querySelector('#se-sel'), hint = body.querySelector('#se-hint');
  const bLink = body.querySelector('#se-link'), bDel = body.querySelector('#se-delnode');
  let sel = null, linking = false;
  const node = id => s.nodes.find(n => n.id === id);
  const draw = () => {
    fig.setAttribute('data-schema', JSON.stringify(s));
    fig.innerHTML = schemaInner(s);
    layoutMap(fig.querySelector('.sch-map-wrap'), s);
    fig.querySelector('.sch-map').style.transform = ''; // nell'editor niente rimpicciolimento: si scorre
    fig.querySelector('.sch-map-wrap').style.height = '';
    fig.querySelectorAll('.sch-box').forEach(b => b.classList.toggle('on', b.dataset.id === sel));
    bLink.disabled = bDel.disabled = !sel;
    bLink.classList.toggle('on', linking);
    hint.textContent = linking ? 'Tocca il riquadro da collegare (toccane uno già collegato per scollegarlo).' : 'Trascina i riquadri per spostarli. Toccane uno per scriverci.';
    showSel();
  };
  const showSel = () => {
    const n = sel && node(sel);
    selBox.classList.toggle('hidden', !n);
    if (!n) { selBox.innerHTML = ''; return; }
    const outs = s.edges.filter(e => e.a === n.id || e.b === n.id);
    selBox.innerHTML = `<label for="se-nt">Testo del riquadro</label><textarea id="se-nt" rows="2">${esc(n.t)}</textarea>
      ${outs.length ? `<div class="small muted" style="margin-top:6px">Frecce (scritta facoltativa):</div>${outs.map(e => {
        const i = s.edges.indexOf(e), other = node(e.a === n.id ? e.b : e.a);
        return `<div class="sch-edge-row"><span>${e.a === n.id ? '→' : '←'} ${esc(other ? other.t : '')}</span>
          <input type="text" data-ei="${i}" value="${esc(e.t)}" placeholder="scritta sulla freccia"><button type="button" class="link danger" data-ex="${i}" aria-label="Togli freccia">✕</button></div>`;
      }).join('')}` : ''}`;
    const nt = selBox.querySelector('#se-nt');
    nt.oninput = () => { n.t = nt.value.slice(0, 200); const b = fig.querySelector(`.sch-box[data-id="${n.id}"]`); if (b) { b.textContent = n.t || ' '; fig.querySelector('.sch-map-wrap')._redraw(); } };
    selBox.querySelectorAll('[data-ei]').forEach(inp => inp.oninput = () => { s.edges[+inp.dataset.ei].t = inp.value.slice(0, 80); fig.querySelector('.sch-map-wrap')._redraw(); });
    selBox.querySelectorAll('[data-ex]').forEach(x => x.onclick = () => { s.edges.splice(+x.dataset.ex, 1); draw(); });
  };
  body.querySelector('#se-add').onclick = () => {
    const from = sel && node(sel);
    const id = uid().slice(-8);
    const n = from ? { id, t: 'Nuova idea', x: from.x + 40 + Math.round(Math.random() * 120), y: from.y + 120 } : { id, t: 'Nuova idea', x: 20, y: Math.max(0, ...s.nodes.map(m => m.y)) + 120 };
    s.nodes.push(n);
    if (from) s.edges.push({ a: from.id, b: id, t: '' });
    sel = id; linking = false; draw();
    const nt = selBox.querySelector('#se-nt'); if (nt) { nt.focus(); nt.select(); }
  };
  bLink.onclick = () => { linking = !linking; draw(); };
  bDel.onclick = () => {
    s.nodes = s.nodes.filter(n => n.id !== sel);
    s.edges = s.edges.filter(e => e.a !== sel && e.b !== sel);
    sel = null; linking = false; draw();
  };
  // Trascinamento (in coordinate della mappa).
  let drag = null;
  fig.addEventListener('pointerdown', e => {
    const b = e.target.closest('.sch-box');
    if (!b) { if (e.target.closest('.sch-map')) { sel = null; linking = false; draw(); } return; }
    const id = b.dataset.id;
    if (linking && sel && id !== sel) {
      const i = s.edges.findIndex(x => (x.a === sel && x.b === id) || (x.a === id && x.b === sel));
      if (i >= 0) s.edges.splice(i, 1); else s.edges.push({ a: sel, b: id, t: '' });
      linking = false; draw(); return;
    }
    const n = node(id);
    drag = { id, n, sx: e.clientX, sy: e.clientY, x: n.x, y: n.y, moved: false, el: b };
    b.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  fig.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    drag.n.x = Math.max(0, Math.round(drag.x + dx)); drag.n.y = Math.max(0, Math.round(drag.y + dy));
    drag.el.style.left = drag.n.x + 'px'; drag.el.style.top = drag.n.y + 'px';
    fig.querySelector('.sch-map-wrap')._redraw();
  });
  const end = () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.moved) { sel = d.id; draw(); }
  };
  fig.addEventListener('pointerup', end);
  fig.addEventListener('pointercancel', end);
  draw();
}

/* ---------- Foto ---------- */
async function addNotePhotos(d, files, insert, onText) {
  for (const f of files) {
    if (!/^image\//.test(f.type)) continue;
    let url;
    try { url = await fileToDataUrl(f, 1600); } catch (e) { toast('Questa immagine non si apre'); continue; }
    const id = uid();
    await IDB.set(imgKey(d.id, id), url);
    const img = document.createElement('img');
    img.className = 'note-img'; img.dataset.img = imgKey(d.id, id); img.dataset.w = 'm'; img.src = url; img.alt = 'Foto';
    insert(img);
    readPhotoText(d, id, url, onText);
  }
}
// Leggo il testo della foto (lavagna, pagina, appunti) così Claude lo conosce anche col ponte.
async function readPhotoText(d, id, url, onText) {
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    onText && onText('Leggo il testo nella foto…');
    const words = await ocrCanvas(c);
    const text = words.map(w => w.t).join(' ').replace(/\s+/g, ' ').trim();
    if (!doc(d.id)) return;
    d.imgText = d.imgText || {};
    if (text.split(' ').length >= 3) d.imgText[id] = text.slice(0, 4000); else delete d.imgText[id];
    d.text = noteHtmlToText(d.html || '', d);
    if (typeof chatDocCache !== 'undefined') chatDocCache.delete(d.id);
    save({ undo: false });
    onText && onText(text.split(' ').length >= 3 ? '✓ Testo della foto letto' : '✓ Salvato');
  } catch (e) { console.warn('OCR foto', e); onText && onText('✓ Salvato'); }
}

/* ---------- La scheda Appunti ---------- */
function tabNote(d, $tab) {
  const mode = (() => { try { return sessionStorage.getItem(NOTE_MODE) === 'kw' ? 'kw' : 'write'; } catch (e) { return 'write'; } })();
  const tool = (cmd, label, title, arg) => `<button type="button" data-cmd="${cmd}"${arg ? ` data-arg="${arg}"` : ''} title="${title}" aria-label="${title}">${label}</button>`;
  $tab.innerHTML = `
    <div class="note-toolbar" role="toolbar" aria-label="Appunti">
      <div class="seg note-modes">
        <button type="button" data-mode="write" class="${mode === 'write' ? 'on' : ''}" title="Scrivi e formatta gli appunti">✍️ Scrivi</button>
        <button type="button" data-mode="kw" class="${mode === 'kw' ? 'on' : ''}" title="Seleziona parole: diventano parole chiave">✏️ Sottolinea</button>
      </div>
      <div class="note-tools-w ${mode === 'kw' ? 'hidden' : ''}">
        ${tool('formatBlock', 'Titolo', 'Titolo', 'H2')}${tool('formatBlock', 'Sottotitolo', 'Sottotitolo', 'H3')}${tool('formatBlock', 'Testo', 'Testo normale', 'P')}
        <span class="note-sep"></span>
        ${tool('bold', '<b>G</b>', 'Grassetto (Cmd+B)')}${tool('italic', '<i>C</i>', 'Corsivo (Cmd+I)')}${tool('underline', '<u>S</u>', 'Sottolineato (Cmd+U)')}
        <button type="button" data-pop="colors" title="Colore del testo" aria-label="Colore del testo">🎨</button>
        <span class="note-sep"></span>
        ${tool('insertUnorderedList', '• Elenco', 'Elenco puntato')}${tool('insertOrderedList', '1. Elenco', 'Elenco numerato')}
        <span class="note-sep"></span>
        <button type="button" data-ins="table" title="Inserisci una tabella">▦ Tabella</button>
        <button type="button" data-pop="schema" title="Inserisci uno schema">🧩 Schema</button>
        <button type="button" data-ins="photo" title="Inserisci foto">🖼 Foto</button>
        <button type="button" data-ins="ai" title="Claude ti crea uno schema o una tabella dai tuoi appunti">✨ Claude</button>
        ${tool('removeFormat', '⌫', 'Togli la formattazione')}
      </div>
      <span class="muted small note-hint ${mode === 'kw' ? '' : 'hidden'}">Seleziona parole o righe: diventano <b>parole chiave</b>. Tocca una parola chiave per toglierla.</span>
      <span class="muted small note-status" id="note-status"></span>
      <div class="note-pop hidden" id="pop-colors" role="menu">
        ${NOTE_COLORS.map(([c, l]) => `<button type="button" class="swatch tc-${c}" data-color="${c}" title="${l}" aria-label="${l}">A</button>`).join('')}
        <button type="button" data-color="none" title="Colore normale">Normale</button>
      </div>
      <div class="note-pop hidden" id="pop-schema" role="menu">
        <button type="button" data-schema="map">🗺️ Mappa (riquadri e frecce)</button>
        <button type="button" data-schema="tree">🌳 Albero</button>
        <button type="button" data-schema="steps">➡️ Passaggi</button>
      </div>
      <div class="tbl-tools hidden" id="tbl-tools">
        <span class="small muted">Tabella:</span>
        <button type="button" data-tbl="row">＋ Riga</button><button type="button" data-tbl="col">＋ Colonna</button>
        <button type="button" data-tbl="delrow">− Riga</button><button type="button" data-tbl="delcol">− Colonna</button>
        <button type="button" class="link danger" data-tbl="del">🗑 Tabella</button>
      </div>
    </div>
    <div class="card note-editor doc-scroll ${mode === 'kw' ? 'kw-mode' : ''}" id="note-ed" contenteditable="${mode === 'write'}" spellcheck="true" data-placeholder="Scrivi qui i tuoi appunti…"></div>
    <input type="file" id="note-photo" accept="image/*" multiple hidden>`;
  const ed = document.getElementById('note-ed'), st = document.getElementById('note-status'), bar = $tab.querySelector('.note-toolbar');
  ed.innerHTML = cleanNoteHtml(d.html || '');
  renderSchemas(ed, true);
  hydrateImgs(ed);
  fitToScreen(ed);
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) { /* ok */ }

  let timer = null;
  const store = (undoable) => {
    clearTimeout(timer); timer = null;
    const html = cleanNoteHtml(ed.innerHTML === '<br>' ? '' : ed.innerHTML);
    if (html === d.html) return;
    d.html = html;
    d.imgs = [...html.matchAll(/data-img="img:[a-z0-9]+:([a-z0-9]+)"/g)].map(m => m[1]);
    if (d.imgText) Object.keys(d.imgText).forEach(k => { if (!d.imgs.includes(k)) delete d.imgText[k]; });
    d.text = noteHtmlToText(html, d);
    if (typeof chatDocCache !== 'undefined') chatDocCache.delete(d.id); // la chat legge la versione nuova
    save({ undo: !!undoable });
    st.textContent = '✓ Salvato';
    updateTabCounts(d);
  };
  const changed = () => { st.textContent = 'Sto salvando…'; clearTimeout(timer); timer = setTimeout(store, 600); };
  ed.addEventListener('input', changed);
  ed.addEventListener('blur', () => { if (timer) store(); });
  window.addEventListener('pagehide', () => { if (timer) store(); }, { once: true });
  window.addEventListener('hashchange', () => { if (timer) store(); }, { once: true });

  // Incollo solo il testo (niente stili strani dalle pagine web); le immagini incollate diventano foto.
  ed.addEventListener('paste', e => {
    e.preventDefault();
    const cd = e.clipboardData || window.clipboardData;
    const imgs = [...(cd.files || [])].filter(f => /^image\//.test(f.type));
    if (imgs.length) { addNotePhotos(d, imgs, insertBlock, t => { st.textContent = t; }); return; }
    document.execCommand('insertText', false, cd.getData('text/plain'));
  });

  // Dove inserire tabelle, schemi e foto: dopo il paragrafo in cui eri.
  let lastRange = null, tblCell = null;
  const rememberRange = () => {
    const sel = window.getSelection();
    if (sel.rangeCount && ed.contains(sel.getRangeAt(0).commonAncestorContainer)) lastRange = sel.getRangeAt(0).cloneRange();
  };
  document.addEventListener('selectionchange', function onSel() {
    if (!ed.isConnected) { document.removeEventListener('selectionchange', onSel); return; }
    rememberRange();
    showTableTools();
  });
  function topBlock(node) {
    while (node && node.parentNode !== ed) node = node.parentNode;
    return node;
  }
  function insertBlock(el) {
    const after = lastRange && topBlock(lastRange.endContainer);
    if (after && after !== ed) {
      // Riga vuota: la sostituisco; altrimenti vado sotto.
      if (after.nodeType === 1 && /^(P|DIV)$/.test(after.tagName) && !after.textContent.trim() && !after.querySelector('img,figure')) after.replaceWith(el);
      else after.after(el);
    } else ed.appendChild(el);
    if (!el.nextElementSibling) { const p = document.createElement('p'); p.innerHTML = '<br>'; el.after(p); }
    if (el.tagName === 'FIGURE') renderSchemas(el.parentElement, true);
    const r = document.createRange();
    const next = el.nextElementSibling;
    if (next) { r.selectNodeContents(next); r.collapse(true); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); lastRange = r.cloneRange(); }
    store(true);
  }

  // Modalità Scrivi / Sottolinea.
  const setMode = m => {
    try { sessionStorage.setItem(NOTE_MODE, m); } catch (e) { /* ok */ }
    if (timer) store();
    tabNote(d, $tab);
  };
  bar.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  if (mode === 'kw') {
    currentReading = { el: ed, kind: 'note', doc: d, highlight: () => highlightNoteSelection(d, ed, () => store(true)), rerender: () => updateTabCounts(d) };
    ed.addEventListener('click', e => {
      const m = e.target.closest('mark.kw');
      if (m && window.getSelection().isCollapsed) {
        ed.querySelectorAll(`mark.kw[data-k="${m.dataset.k}"]`).forEach(unwrap);
        ed.normalize();
        store(true);
        return;
      }
      const img = e.target.closest('img.note-img');
      if (img && img.src) openModal(mm => { mm.innerHTML = `<img src="${img.src}" class="zoom-img" alt="">`; });
    });
    return;
  }
  currentReading = null;

  // Barra degli strumenti.
  bar.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); }); // non perdere la selezione
  const closePops = () => bar.querySelectorAll('.note-pop').forEach(p => p.classList.add('hidden'));
  bar.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.closest('[data-mode]')) return;
    if (b.dataset.pop) {
      const p = document.getElementById('pop-' + b.dataset.pop), was = !p.classList.contains('hidden');
      closePops();
      if (!was) {
        p.classList.remove('hidden');
        const br = b.getBoundingClientRect(), wr = bar.getBoundingClientRect();
        p.style.left = Math.max(0, Math.min(br.left - wr.left, bar.clientWidth - p.offsetWidth)) + 'px';
        p.style.top = (br.bottom - wr.top + 4) + 'px';
      }
      return;
    }
    closePops();
    if (b.dataset.color) {
      if (lastRange) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(lastRange); }
      if (applyNoteColor(ed, b.dataset.color)) store(true);
      return;
    }
    if (b.dataset.schema) {
      openSchemaEditor(newSchema(b.dataset.schema), s => { if (!s) return; const f = document.createElement('figure'); f.className = 'schema'; f.setAttribute('data-schema', JSON.stringify(s)); insertBlock(f); }, true);
      return;
    }
    if (b.dataset.ins === 'table') { insertBlock(makeTable(3, 3)); return; }
    if (b.dataset.ins === 'photo') { document.getElementById('note-photo').click(); return; }
    if (b.dataset.ins === 'ai') { if (timer) store(); openNoteAi(d, ed, lastRange, insertBlock); return; }
    if (b.dataset.tbl) { tableAction(b.dataset.tbl); return; }
    if (!b.dataset.cmd) return;
    ed.focus();
    document.execCommand(b.dataset.cmd, false, b.dataset.arg ? `<${b.dataset.arg}>` : null);
    changed();
  });
  document.addEventListener('pointerdown', function outside(e) {
    if (!bar.isConnected) { document.removeEventListener('pointerdown', outside); return; }
    if (!e.target.closest('.note-pop, [data-pop]')) closePops();
  });
  document.getElementById('note-photo').onchange = e => {
    const files = [...e.target.files]; e.target.value = '';
    addNotePhotos(d, files, insertBlock, t => { st.textContent = t; });
  };

  // Schemi e foto dentro il testo: tocco = modifica / misura.
  ed.addEventListener('click', e => {
    const f = e.target.closest('figure.schema');
    if (f) {
      const s = schemaParse(f.getAttribute('data-schema'));
      if (s) openSchemaEditor(s, ns => {
        if (!ns) f.remove(); else { f.setAttribute('data-schema', JSON.stringify(ns)); renderSchemas(ed, true); }
        store(true);
      });
      return;
    }
    const img = e.target.closest('img.note-img');
    if (img) photoPop(img);
  });
  function photoPop(img) {
    document.querySelectorAll('.photo-pop').forEach(p => p.remove());
    const p = document.createElement('div');
    p.className = 'note-pop photo-pop';
    p.innerHTML = `<button type="button" data-w="s">Piccola</button><button type="button" data-w="m">Media</button><button type="button" data-w="l">Grande</button>
      <button type="button" data-z>🔍</button><button type="button" class="link danger" data-x>🗑</button>`;
    document.body.appendChild(p);
    const r = img.getBoundingClientRect();
    p.style.position = 'fixed';
    p.style.left = Math.max(8, Math.min(window.innerWidth - p.offsetWidth - 8, r.left)) + 'px';
    p.style.top = Math.max(60, r.top + 8) + 'px';
    p.onmousedown = e => e.preventDefault();
    p.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.w) img.dataset.w = b.dataset.w;
      if (b.hasAttribute('data-z')) openModal(m => { m.innerHTML = `<img src="${img.src}" class="zoom-img" alt="">`; });
      if (b.hasAttribute('data-x')) img.remove();
      p.remove(); store(true);
    };
    setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!p.contains(e.target)) { p.remove(); document.removeEventListener('pointerdown', off); } }), 0);
  }

  // Tabelle.
  function curCell() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return null;
    const n = sel.getRangeAt(0).startContainer;
    const c = (n.nodeType === 1 ? n : n.parentElement).closest('td, th');
    return c && ed.contains(c) ? c : null;
  }
  function showTableTools() {
    if (mode !== 'write') return;
    const c = curCell();
    if (c) tblCell = c;
    const tt = document.getElementById('tbl-tools');
    if (tt) tt.classList.toggle('hidden', !c && !(tblCell && tblCell.isConnected && document.activeElement && bar.contains(document.activeElement)));
  }
  function tableAction(a) {
    const c = tblCell && tblCell.isConnected ? tblCell : null;
    if (!c) return;
    const tr = c.parentElement, table = c.closest('table'), idx = [...tr.children].indexOf(c);
    const rows = [...table.querySelectorAll('tr')];
    if (a === 'row') { const nr = document.createElement('tr'); [...tr.children].forEach(() => { const td = document.createElement('td'); td.innerHTML = '<br>'; nr.appendChild(td); }); tr.after(nr); placeIn(nr.children[idx]); }
    if (a === 'col') rows.forEach(r => { const ref = r.children[idx]; const n = document.createElement(ref && ref.tagName === 'TH' ? 'th' : 'td'); n.innerHTML = '<br>'; if (ref) ref.after(n); else r.appendChild(n); });
    if (a === 'delrow') { if (rows.length <= 1) table.remove(); else { const nx = tr.nextElementSibling || tr.previousElementSibling; tr.remove(); placeIn(nx && nx.children[Math.min(idx, nx.children.length - 1)]); } }
    if (a === 'delcol') { if (tr.children.length <= 1) table.remove(); else rows.forEach(r => r.children[idx] && r.children[idx].remove()); }
    if (a === 'del') table.remove();
    tblCell = null; showTableTools();
    store(true);
  }
  function placeIn(cell) {
    if (!cell) return;
    const r = document.createRange(); r.selectNodeContents(cell); r.collapse(true);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  if (!d.html) ed.focus();
}

function makeTable(cols, rows, data) {
  const t = document.createElement('table');
  const body = document.createElement('tbody');
  for (let r = 0; r < rows; r++) {
    const tr = document.createElement('tr');
    for (let c = 0; c < cols; c++) {
      const cell = document.createElement(r === 0 ? 'th' : 'td');
      const v = data && data[r] && data[r][c];
      if (v) cell.textContent = v; else cell.innerHTML = '<br>';
      tr.appendChild(cell);
    }
    body.appendChild(tr);
  }
  t.appendChild(body);
  return t;
}

// Sottolinea: la selezione diventa parola chiave (un gruppo data-k; si unisce a quelle che tocca).
function highlightNoteSelection(d, ed, done) {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return;
  const r = sel.getRangeAt(0);
  if (!ed.contains(r.commonAncestorContainer)) return;
  const k = uid().slice(-10);
  const touched = new Set([...ed.querySelectorAll('mark.kw')].filter(m => r.intersectsNode(m)).map(m => m.dataset.k));
  const made = wrapRange(r, ed, () => { const m = document.createElement('mark'); m.className = 'kw'; m.dataset.k = k; return m; },
    tn => !!tn.parentElement.closest('mark.kw'));
  if (!made.length && !touched.size) return;
  ed.querySelectorAll('mark.kw').forEach(m => { if (touched.has(m.dataset.k)) m.dataset.k = k; });
  mergeSiblings(ed, 'mark.kw', (a, b) => a.dataset.k === b.dataset.k);
  sel.removeAllRanges();
  done();
}

/* ---------- Scheda "Parole chiave" degli appunti (divisa per titolo) ---------- */
function tabNoteKeywords(d, $tab) {
  const kws = noteKeywords(d);
  if (!kws.length) {
    $tab.innerHTML = `<div class="empty">Nessuna parola chiave. Vai su <a href="#/doc/${d.id}/testo">Appunti</a>, scegli <b>✏️ Sottolinea</b> e seleziona le parole importanti.</div>`;
    return;
  }
  const groups = [];
  kws.forEach((w, i) => {
    let g = groups[groups.length - 1];
    if (!g || g.head !== w.head) groups.push(g = { head: w.head, items: [] });
    g.items.push({ ...w, i });
  });
  const ctxHtml = w => {
    const at = w.ctx.indexOf(w.text);
    return at < 0 ? esc(w.ctx) : esc(w.ctx.slice(0, at)) + `<mark>${esc(w.text)}</mark>` + esc(w.ctx.slice(at + w.text.length));
  };
  $tab.innerHTML = `
    <p class="muted small">Rileggi le parole chiave e prova a ricordare i concetti. Tocca una parola per vedere la frase in cui si trova.</p>
    <div class="row" style="margin-bottom:12px"><button id="all">Mostra tutte le frasi</button></div>
    ${groups.map(g => `${g.head ? `<h3 class="kw-head">${esc(g.head)}</h3>` : ''}
      ${g.items.map(w => `<div class="card" style="padding:12px">
        <span class="keyword" data-i="${w.i}">${esc(w.text)}</span>
        <div class="context hidden" id="ctx-${w.i}">${ctxHtml(w)}</div></div>`).join('')}`).join('')}`;
  $tab.querySelectorAll('.keyword').forEach(k => k.onclick = () => document.getElementById('ctx-' + k.dataset.i).classList.toggle('hidden'));
  let shown = false;
  document.getElementById('all').onclick = e => {
    shown = !shown;
    $tab.querySelectorAll('.context').forEach(c => c.classList.toggle('hidden', !shown));
    e.target.textContent = shown ? 'Nascondi le frasi' : 'Mostra tutte le frasi';
  };
}

/* ---------- ✨ Claude: schemi e tabelle su misura dai tuoi appunti ---------- */
function openNoteAi(d, ed, range, insertBlock) {
  if (!aiReady()) { toast('Per usare Claude collegalo in ⚙︎ Impostazioni'); return; }
  const picked = range && !range.collapsed ? range.toString().trim() : '';
  openModal(body => {
    body.innerHTML = `
      <p class="small muted" style="margin-top:0">Claude usa ${picked ? '<b>la parte che hai selezionato</b>' : '<b>tutti i tuoi appunti</b>'} e crea quello che chiedi. Poi lo puoi modificare.</p>
      <div class="seg ai-kind" role="group" aria-label="Cosa creare">
        <button type="button" data-k="table" class="on">▦ Tabella</button><button type="button" data-k="map">🗺️ Mappa</button>
        <button type="button" data-k="tree">🌳 Albero</button><button type="button" data-k="steps">➡️ Passaggi</button>
      </div>
      <label for="ai-wish">Cosa vuoi? (facoltativo)</label>
      <textarea id="ai-wish" rows="2" placeholder="es. confronta SpA e Srl per capitale, soci e responsabilità"></textarea>
      <div class="row" style="margin-top:10px"><button class="primary" id="ai-go">✨ Crea</button><span class="muted small" id="ai-st"></span></div>
      <div id="ai-out"></div>`;
    let kind = 'table', result = null;
    body.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
      kind = b.dataset.k; body.querySelectorAll('[data-k]').forEach(x => x.classList.toggle('on', x === b));
    });
    const st = body.querySelector('#ai-st'), out = body.querySelector('#ai-out'), go = body.querySelector('#ai-go');
    const run = async () => {
      go.disabled = true; out.innerHTML = ''; st.textContent = 'Claude sta leggendo i tuoi appunti…';
      try {
        result = await aiNoteVisual(d, kind, body.querySelector('#ai-wish').value.trim(), picked);
        st.textContent = '';
        out.innerHTML = `<p class="muted small" style="margin:12px 0 6px">Ecco la proposta:</p><div class="reading word-doc ai-preview"></div>
          <div class="row" style="margin-top:10px"><button class="primary" id="ai-ins">✓ Inserisci negli appunti</button><button id="ai-again">↻ Riprova</button></div>`;
        const pv = out.querySelector('.ai-preview');
        if (result.table) pv.appendChild(makeTable(result.table[0].length, result.table.length, result.table));
        else { const f = document.createElement('figure'); f.className = 'schema'; f.setAttribute('data-schema', JSON.stringify(result.schema)); pv.appendChild(f); renderSchemas(pv); }
        out.querySelector('#ai-again').onclick = run;
        out.querySelector('#ai-ins').onclick = () => {
          closeModal();
          if (result.table) {
            const t = makeTable(result.table[0].length, result.table.length, result.table);
            if (result.title) { const h = document.createElement('h3'); h.textContent = result.title; insertBlock(h); }
            insertBlock(t);
          } else {
            const f = document.createElement('figure'); f.className = 'schema'; f.setAttribute('data-schema', JSON.stringify(result.schema)); insertBlock(f);
          }
          toast('Inserito negli appunti');
        };
      } catch (e) {
        console.error(e);
        st.textContent = '✗ ' + aiErrorMessage(e);
      } finally { go.disabled = false; }
    };
    go.onclick = run;
  }, '✨ Claude crea per te');
}
