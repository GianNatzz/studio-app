'use strict';

/* ---------- Dati ---------- */
const STORAGE_KEY = 'studio-app-v1';
// Il tuo metodo: stesso giorno, poi +1, +3, +7, +30 giorni dall'ultimo ripasso.
const INTERVALS = [0, 1, 3, 7, 30];
const STEP_LABELS = ['oggi', '+1 giorno', '+3 giorni', '+1 settimana', '+1 mese'];

function emptyDb() { return { version: 1, subjects: [], docs: [], cards: [] }; }

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyDb();
    const data = Object.assign(emptyDb(), JSON.parse(raw));
    data.docs.forEach(d => { d.kind = d.kind || 'text'; d.highlights = d.highlights || []; });
    return data;
  } catch (e) {
    console.error(e);
    return emptyDb();
  }
}
let db = load();

/* ---------- Annulla (torna indietro di un passo) ----------
   Prima di ogni salvataggio teniamo da parte lo stato precedente. */
const UNDO_LIMIT = 100;
const undoStack = [];
let lastSaved = JSON.stringify(db);
function save() {
  const now = JSON.stringify(db);
  if (now !== lastSaved) {
    undoStack.push(lastSaved);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    try { localStorage.setItem(STORAGE_KEY, now); lastSaved = now; }
    catch (e) { undoStack.pop(); alert('Impossibile salvare: ' + e.message); }
  }
  updateNav();
  updateUndo();
}
function updateUndo() {
  const b = document.getElementById('undo-btn');
  if (b) b.disabled = !undoStack.length;
}
function undo() {
  if (!undoStack.length) { toast('Niente da annullare'); return; }
  const prev = undoStack.pop();
  const restored = JSON.parse(prev);
  // Riuso gli oggetti dei documenti già aperti, così il PDF resta dov'era (niente salto in cima).
  const byId = Object.fromEntries(db.docs.map(d => [d.id, d]));
  restored.docs = restored.docs.map(r => {
    const cur = byId[r.id];
    if (!cur) return r;
    Object.keys(cur).forEach(k => { if (!(k in r)) delete cur[k]; });
    return Object.assign(cur, r);
  });
  db = Object.assign(emptyDb(), restored);
  db.docs.forEach(d => { d.kind = d.kind || 'text'; d.highlights = d.highlights || []; });
  localStorage.setItem(STORAGE_KEY, prev);
  lastSaved = prev;
  updateNav();
  updateUndo();
  if (currentReading && currentReading.kind === 'pdf' && doc(currentReading.doc.id)) {
    currentReading.viewer.redraw();
    updateTabCounts(currentReading.doc);
  } else {
    const y = window.scrollY;
    route();
    window.scrollTo(0, y);
  }
  toast('↶ Annullato');
}
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return; // lì Cmd+Z annulla la scrittura
    e.preventDefault();
    undo();
  }
});
let toastTimer;
function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
}
function updateNav() {
  const due = db.cards.filter(c => c.due && c.due <= todayStr()).length;
  document.getElementById('nav-review').textContent = due ? `Ripassa (${due})` : 'Ripassa';
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- Date (giorni locali, formato AAAA-MM-GG) ---------- */
function todayStr() { return dateStr(new Date()); }
function dateStr(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function addDays(str, n) {
  const [y, m, d] = str.split('-').map(Number);
  return dateStr(new Date(y, m - 1, d + n));
}
function prettyDate(str) {
  if (!str) return '';
  if (str === todayStr()) return 'oggi';
  if (str === addDays(todayStr(), 1)) return 'domani';
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
}

/* ---------- Helpers ---------- */
const $app = document.getElementById('app');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const subject = id => db.subjects.find(s => s.id === id);
const doc = id => db.docs.find(d => d.id === id);
const docsOf = subjectId => db.docs.filter(d => d.subjectId === subjectId);
const cardsOfDoc = docId => db.cards.filter(c => c.docId === docId);
const isDue = c => c.due && c.due <= todayStr();
const KIND_ICON = { pdf: '📕', word: '📘', text: '📝' };
function dueCards(filter) {
  return db.cards.filter(c => isDue(c) && (!filter || filter(c)))
    .sort((a, b) => a.due.localeCompare(b.due) || a.created.localeCompare(b.created));
}
function cardsOfSubject(subjectId) {
  const ids = new Set(docsOf(subjectId).map(d => d.id));
  return db.cards.filter(c => ids.has(c.docId));
}
/* I file di un documento eliminato non vengono cancellati subito (così "Annulla" può riportarlo indietro):
   li pulisco alla prossima apertura dell'app, quando non servono più a nessuno. */
async function cleanOrphanFiles() {
  try {
    const docs = new Set(db.docs.map(d => d.id));
    const hls = new Set(db.docs.flatMap(d => d.highlights.map(h => h.id)).filter(Boolean));
    for (const k of await IDB.keys()) {
      const [type, docId, extra] = String(k).split(':');
      if (!docs.has(docId) || (type === 'thumb' && !hls.has(extra))) await IDB.del(k);
    }
  } catch (e) { console.error(e); }
}

/* ---------- Router ---------- */
function route() {
  hideHighlightBtn();
  const [view, id, tab, extra, extra2] = location.hash.replace(/^#\/?/, '').split('/');
  updateNav();
  $app.classList.toggle('wide', view === 'doc');
  if (view === 'materia' && subject(id)) return viewSubject(id);
  if (view === 'doc' && doc(id)) return viewDoc(id, tab || 'testo', extra, extra2);
  if (view === 'ripasso') return viewReview(id, tab);
  if (view === 'backup') return viewBackup();
  return viewHome();
}
window.addEventListener('hashchange', route);
const go = h => { if (location.hash === h) route(); else location.hash = h; };

/* ---------- Home ---------- */
function viewHome() {
  const due = dueCards().length;
  const subjects = db.subjects.slice().sort((a, b) => a.name.localeCompare(b.name));
  $app.innerHTML = `
    <div class="card today">
      <div class="small">Da ripassare oggi</div>
      <div class="row" style="justify-content:space-between;margin-top:6px">
        <span class="big">${due}</span>
        <button class="primary" id="start" ${due ? '' : 'disabled'}>Inizia ripasso</button>
      </div>
    </div>
    <h2>Materie</h2>
    ${subjects.length ? `<ul class="list">${subjects.map(s => {
      const d = cardsOfSubject(s.id).filter(isDue).length;
      return `<li><a class="grow" href="#/materia/${s.id}">${esc(s.name)}</a>
        <span class="muted small">${docsOf(s.id).length} documenti</span>
        ${d ? `<span class="badge">${d}</span>` : ''}</li>`;
    }).join('')}</ul>` : `<div class="empty">Nessuna materia. Creane una qui sotto.</div>`}
    <form id="new-subject" class="row" style="margin-top:12px">
      <input type="text" name="name" placeholder="Nuova materia (es. Anatomia)" required style="flex:1">
      <button class="primary">Aggiungi</button>
    </form>`;
  document.getElementById('start').onclick = () => go('#/ripasso');
  document.getElementById('new-subject').onsubmit = e => {
    e.preventDefault();
    const name = e.target.name.value.trim();
    if (!name) return;
    db.subjects.push({ id: uid(), name, created: todayStr() });
    save(); route();
  };
}

/* ---------- Materia ---------- */
function viewSubject(id) {
  const s = subject(id);
  const docs = docsOf(id).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || b.created.localeCompare(a.created));
  const due = cardsOfSubject(id).filter(isDue).length;
  $app.innerHTML = `
    <a href="#/" class="small">← Materie</a>
    <h1>${esc(s.name)}</h1>
    <div class="row">
      <button class="primary" id="review" ${due ? '' : 'disabled'}>Ripassa questa materia (${due})</button>
    </div>
    <h2>Documenti</h2>
    ${docs.length ? `<ul class="list">${docs.map(d => {
      const n = cardsOfDoc(d.id).length;
      return `<li><a class="grow" href="#/doc/${d.id}">${KIND_ICON[d.kind] || ''} ${esc(d.title)}</a>
        <span class="muted small">${d.highlights.length} sottolineature · ${n} flashcard</span></li>`;
    }).join('')}</ul>` : `<div class="empty">Nessun documento. Carica un PDF o un Word, oppure incolla il testo.</div>`}
    <div class="card">
      <h2 style="margin-top:0">Carica un file</h2>
      <p class="muted small">PDF (anche scansionati) e Word si aprono così come sono: sottolinei direttamente sul file.</p>
      <div class="row">
        <label class="btn primary" style="margin:0">📎 Scegli PDF o Word
          <input type="file" id="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" hidden>
        </label>
        <span id="file-status" class="muted small"></span>
      </div>
    </div>
    <details class="card">
      <summary><b>Oppure incolla del testo</b></summary>
      <form id="new-doc">
        <label for="t">Titolo</label>
        <input id="t" type="text" name="title" placeholder="es. Appunti lezione 3" required>
        <label for="x">Testo</label>
        <textarea id="x" class="big" name="text" placeholder="Incolla qui il testo…" required></textarea>
        <div class="row" style="margin-top:12px"><button class="primary">Aggiungi testo</button></div>
      </form>
    </details>
    <div class="row" style="margin-top:24px">
      <button class="link" id="rename">Rinomina materia</button>
      <button class="link danger" id="del">Elimina materia</button>
    </div>`;
  document.getElementById('review').onclick = () => go('#/ripasso/materia/' + id);
  document.getElementById('file').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const $st = document.getElementById('file-status');
    $st.textContent = 'Carico "' + file.name + '"…';
    try {
      const d = await importFile(file, id);
      go('#/doc/' + d.id);
    } catch (err) {
      console.error(err);
      $st.textContent = '✗ Non riesco a caricare il file: ' + err.message;
    }
  };
  document.getElementById('new-doc').onsubmit = e => {
    e.preventDefault();
    const title = e.target.title.value.trim();
    const text = e.target.text.value.replace(/\r\n/g, '\n');
    if (!title || !text.trim()) return;
    const d = newDoc(id, 'text', title, { text });
    save(); go('#/doc/' + d.id);
  };
  document.getElementById('rename').onclick = () => {
    const n = prompt('Nuovo nome della materia', s.name);
    if (n && n.trim()) { s.name = n.trim(); save(); route(); }
  };
  document.getElementById('del').onclick = async () => {
    const nd = docsOf(id).length, nc = cardsOfSubject(id).length;
    if (!confirm(`Eliminare "${s.name}" con ${nd} documenti e ${nc} flashcard? Non si può annullare.`)) return;
    const docs = docsOf(id);
    const ids = new Set(docs.map(d => d.id));
    db.cards = db.cards.filter(c => !ids.has(c.docId));
    db.docs = db.docs.filter(d => d.subjectId !== id);
    db.subjects = db.subjects.filter(x => x.id !== id);
    save();
    go('#/');
    toast('Materia eliminata · ↶ per annullare');
  };
}

function newDoc(subjectId, kind, title, extra) {
  const d = Object.assign({ id: uid(), subjectId, kind, title, text: '', highlights: [], created: todayStr(), createdAt: Date.now() }, extra);
  db.docs.push(d);
  return d;
}

async function importFile(file, subjectId) {
  const name = file.name.toLowerCase();
  const title = file.name.replace(/\.[^.]+$/, '');
  askPersistentStorage();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    const buf = await file.arrayBuffer();
    await loadPdfJs();
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise; // controllo che sia un PDF valido
    const d = newDoc(subjectId, 'pdf', title, { pages: pdf.numPages });
    await IDB.set('file:' + d.id, buf);
    save();
    return d;
  }
  if (name.endsWith('.docx')) {
    const html = await wordToHtml(file);
    const d = newDoc(subjectId, 'word', title, { text: htmlToText(html) });
    await IDB.set('html:' + d.id, html);
    save();
    return d;
  }
  if (name.endsWith('.doc')) throw new Error('il vecchio formato .doc non è supportato: salvalo come .docx o PDF');
  const text = cleanText(await file.text());
  if (!text) throw new Error('il file è vuoto');
  const d = newDoc(subjectId, 'text', title, { text });
  save();
  return d;
}

/* ---------- Documento: lettura, sottolineatura, parole chiave, flashcard ---------- */
function viewDoc(id, tab, extra, extra2) {
  const d = doc(id);
  const s = subject(d.subjectId);
  const n = cardsOfDoc(id).length;
  const tabs = [['testo', d.kind === 'pdf' ? 'PDF' : 'Testo'], ['parole', `Parole chiave (${d.highlights.length})`], ['flashcard', `Flashcard (${n})`]];
  $app.innerHTML = `
    <a href="#/materia/${s.id}" class="small">← ${esc(s.name)}</a>
    <h1>${KIND_ICON[d.kind] || ''} ${esc(d.title)}</h1>
    <div class="tabs">${tabs.map(([k, l]) => `<a href="#/doc/${id}/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}
      <a href="#/doc/${id}/modifica" class="${tab === 'modifica' ? 'active' : ''}">⚙︎</a></div>
    <div id="tab"></div>`;
  const $tab = document.getElementById('tab');
  if (tab === 'parole') return tabKeywords(d, $tab);
  if (tab === 'flashcard') return tabCards(d, $tab);
  if (tab === 'modifica') return tabEdit(d, $tab);
  if (d.kind === 'pdf') return tabPdf(d, $tab, Number(extra) || 0, extra2);
  return tabText(d, $tab);
}

function updateTabCounts(d) {
  const a = document.querySelector(`.tabs a[href="#/doc/${d.id}/parole"]`);
  if (a) a.textContent = `Parole chiave (${d.highlights.length})`;
}

/* Testo e Word: le sottolineature sono posizioni (in caratteri) nel testo del documento. */
function markRanges(root, highlights) {
  const hs = highlights.map((h, i) => ({ s: h.s, e: h.e, i })).sort((a, b) => a.s - b.s);
  if (!hs.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let node;
  while ((node = walker.nextNode())) nodes.push(node);
  let pos = 0;
  for (const tn of nodes) {
    const start = pos, end = pos + tn.data.length;
    pos = end;
    const parts = hs.filter(h => h.s < end && h.e > start).reverse();
    let cur = tn;
    for (const h of parts) {
      const a = Math.max(h.s, start) - start, b = Math.min(h.e, end) - start;
      if (b < cur.data.length) cur.splitText(b);
      const mid = a > 0 ? cur.splitText(a) : cur;
      const m = document.createElement('mark');
      m.dataset.i = h.i;
      mid.parentNode.insertBefore(m, mid);
      m.appendChild(mid);
    }
  }
}

async function fillReading(d, $el) {
  if (d.kind === 'word') {
    const html = await IDB.get('html:' + d.id);
    if (html == null) { $el.innerHTML = '<div class="empty">Il file Word non è più in questo browser. Reimporta un backup o ricaricalo.</div>'; return false; }
    $el.innerHTML = html;
  } else {
    $el.textContent = d.text;
  }
  markRanges($el, d.highlights);
  return true;
}

async function tabText(d, $tab) {
  $tab.innerHTML = `
    <p class="muted small">Seleziona parole o righe: vengono sottolineate subito. Tocca una parte sottolineata per toglierla, oppure usa ↶ Annulla.</p>
    <div class="card reading ${d.kind === 'word' ? 'word-doc' : ''}" id="reading"></div>`;
  const $r = document.getElementById('reading');
  if (!(await fillReading(d, $r))) return;
  $r.onclick = e => {
    const m = e.target.closest('mark');
    if (!m || !window.getSelection().isCollapsed) return;
    d.highlights.splice(Number(m.dataset.i), 1);
    save(); tabText(d, $tab); updateTabCounts(d);
  };
  currentReading = { el: $r, kind: 'text', doc: d, rerender: () => { tabText(d, $tab); updateTabCounts(d); } };
}

async function tabPdf(d, $tab, focusPage, focusId) {
  $tab.innerHTML = `
    <div class="pdf-toolbar">
      <div class="seg">
        <button type="button" class="on" id="m-text">✏️ Sottolinea testo</button>
        <button type="button" id="m-zone">▭ Evidenzia zona</button>
      </div>
      <span class="muted small" id="pdf-hint">Seleziona parole o righe: vengono sottolineate subito. Tocca una sottolineatura per toglierla, oppure usa ↶ Annulla.</span>
    </div>
    <div id="viewer"></div>`;
  const viewer = await mountPdfViewer(d, document.getElementById('viewer'), {
    editable: true, focusPage, focusId, onChange: () => updateTabCounts(d)
  });
  if (!viewer) return;
  currentReading = { el: viewer.el, kind: 'pdf', doc: d, viewer, rerender: () => updateTabCounts(d) };
  const $t = document.getElementById('m-text'), $z = document.getElementById('m-zone'), $h = document.getElementById('pdf-hint');
  $t.onclick = () => { viewer.setZoneMode(false); $t.classList.add('on'); $z.classList.remove('on');
    $h.textContent = 'Seleziona parole o righe: vengono sottolineate subito. Tocca una sottolineatura per toglierla, oppure usa ↶ Annulla.'; };
  $z.onclick = () => { viewer.setZoneMode(true); $z.classList.add('on'); $t.classList.remove('on');
    $h.textContent = 'Trascina un riquadro su una zona (schemi, immagini, pagine scansionate). Torna su "Sottolinea testo" per toglierne una toccandola.'; };
}

// Calcola la posizione (in caratteri) di un punto della selezione dentro il testo.
function offsetIn(root, node, off) {
  const r = document.createRange();
  r.selectNodeContents(root);
  r.setEnd(node, off);
  return r.toString().length;
}

let currentReading = null;

function hideHighlightBtn() { currentReading = null; }
/* Sottolineatura automatica: appena finisci di selezionare, la selezione diventa sottolineatura.
   - mouse/trackpad: quando rilasci il tasto
   - telefono/tablet: quando la selezione resta ferma per un attimo (così puoi spostare le maniglie) */
function selectionInReading() {
  if (!currentReading || !document.body.contains(currentReading.el)) return false;
  if (currentReading.viewer && currentReading.viewer.zoneMode) return false;
  const sel = window.getSelection();
  return sel.rangeCount && !sel.isCollapsed && sel.toString().trim() &&
    currentReading.el.contains(sel.getRangeAt(0).commonAncestorContainer);
}
let lastPointer = 'mouse', mouseDown = false, touchTimer = null;
document.addEventListener('pointerdown', e => { lastPointer = e.pointerType; if (e.pointerType === 'mouse') mouseDown = true; }, true);
document.addEventListener('mouseup', () => {
  mouseDown = false;
  setTimeout(() => { if (selectionInReading()) applyHighlight(); }, 0);
});
document.addEventListener('selectionchange', () => {
  clearTimeout(touchTimer);
  if (lastPointer === 'mouse' || mouseDown) return; // col mouse aspetto il rilascio
  touchTimer = setTimeout(() => { if (selectionInReading()) applyHighlight(); }, 900);
});
// Tastiera (Maiusc+frecce): sottolinea quando rilasci Maiusc.
document.addEventListener('keyup', e => { if (e.key === 'Shift' && selectionInReading()) applyHighlight(); });

// Se la selezione taglia una parola a metà, la allargo alla parola intera.
function snapToWords(range) {
  const isW = ch => /[\p{L}\p{N}'’]/u.test(ch || '');
  const sc = range.startContainer, ec = range.endContainer;
  if (sc.nodeType === 3) {
    let o = range.startOffset;
    while (o > 0 && isW(sc.data[o - 1]) && isW(sc.data[o])) o--;
    range.setStart(sc, o);
  }
  if (ec.nodeType === 3) {
    let o = range.endOffset;
    while (o < ec.data.length && isW(ec.data[o]) && isW(ec.data[o - 1])) o++;
    range.setEnd(ec, o);
  }
}

function applyHighlight() {
  if (!currentReading) return;
  const s0 = window.getSelection();
  if (s0.rangeCount) snapToWords(s0.getRangeAt(0));
  if (currentReading.kind === 'pdf') {
    highlightPdfSelection(currentReading.viewer);
    currentReading.rerender();
    return;
  }
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return;
  const r = sel.getRangeAt(0);
  const root = currentReading.el;
  let s = offsetIn(root, r.startContainer, r.startOffset);
  let e = offsetIn(root, r.endContainer, r.endOffset);
  const d = currentReading.doc;
  // togli spazi ai bordi
  while (s < e && /\s/.test(d.text[s])) s++;
  while (e > s && /\s/.test(d.text[e - 1])) e--;
  if (e <= s) return;
  // unisci con sottolineature che si sovrappongono
  const merged = [];
  for (const h of d.highlights) {
    if (h.e < s || h.s > e) merged.push(h);
    else { s = Math.min(s, h.s); e = Math.max(e, h.e); }
  }
  merged.push({ s, e });
  d.highlights = merged.sort((a, b) => a.s - b.s);
  save();
  sel.removeAllRanges();
  currentReading.rerender();
}

function contextOf(text, h) {
  // la frase che contiene la parola chiave
  const before = text.slice(0, h.s);
  const after = text.slice(h.e);
  const start = Math.max(before.lastIndexOf('.'), before.lastIndexOf('\n'), before.lastIndexOf('?'), before.lastIndexOf('!')) + 1;
  const m = after.search(/[.?!\n]/);
  const end = h.e + (m === -1 ? after.length : m + 1);
  return { pre: text.slice(start, h.s).trimStart(), kw: text.slice(h.s, h.e), post: text.slice(h.e, end).trimEnd() };
}

function tabKeywords(d, $tab) {
  if (!d.highlights.length) {
    $tab.innerHTML = `<div class="empty">Nessuna sottolineatura. Vai su <a href="#/doc/${d.id}/testo">${d.kind === 'pdf' ? 'PDF' : 'Testo'}</a> e sottolinea.</div>`;
    return;
  }
  if (d.kind === 'pdf') return pdfKeywords(d, $tab);
  const hs = d.highlights.slice().sort((a, b) => a.s - b.s);
  $tab.innerHTML = `
    <p class="muted small">Rileggi le parole chiave e prova a ricordare i concetti. Tocca una parola per vedere la frase in cui si trova.</p>
    <div class="row" style="margin-bottom:12px"><button id="all">Mostra tutte le frasi</button></div>
    <div id="kws">${hs.map((h, i) => {
      const c = contextOf(d.text, h);
      return `<div class="card" style="padding:12px">
        <span class="keyword" data-i="${i}">${esc(c.kw)}</span>
        <div class="context hidden" id="ctx-${i}">…${esc(c.pre)}<mark>${esc(c.kw)}</mark>${esc(c.post)}</div>
      </div>`;
    }).join('')}</div>`;
  $tab.querySelectorAll('.keyword').forEach(k => k.onclick = () =>
    document.getElementById('ctx-' + k.dataset.i).classList.toggle('hidden'));
  let shown = false;
  document.getElementById('all').onclick = e => {
    shown = !shown;
    $tab.querySelectorAll('.context').forEach(c => c.classList.toggle('hidden', !shown));
    e.target.textContent = shown ? 'Nascondi le frasi' : 'Mostra tutte le frasi';
  };
}

function pdfKeywords(d, $tab) {
  const top = h => Math.min(...h.rects.map(r => r.y));
  const hs = d.highlights.slice().sort((a, b) => a.page - b.page || top(a) - top(b));
  let lastPage = 0;
  $tab.innerHTML = `
    <p class="muted small">Rileggi le parole chiave e prova a ricordare i concetti. Tocca "vai" per tornare al punto esatto del PDF.</p>
    ${hs.map(h => {
      const head = h.page !== lastPage ? `<h2>Pagina ${h.page}</h2>` : '';
      lastPage = h.page;
      return `${head}<div class="card kw-row" style="padding:12px">
        <div class="grow">
          ${h.text ? `<span class="keyword">${esc(h.text)}</span>` : ''}
          ${h.zone ? `<img class="thumb" data-thumb="${h.id}" alt="Zona evidenziata a pagina ${h.page}">` : ''}
        </div>
        <a class="small" href="#/doc/${d.id}/testo/${h.page}/${h.id}">vai →</a>
      </div>`;
    }).join('')}`;
  $tab.querySelectorAll('[data-thumb]').forEach(async img => {
    const src = await IDB.get(`thumb:${d.id}:${img.dataset.thumb}`);
    if (src) img.src = src; else img.remove();
  });
}

function cardStatus(c) {
  if (!c.due) return 'Completata ✓';
  return `Prossimo ripasso: ${prettyDate(c.due)} · fase ${c.step + 1}/5 (${STEP_LABELS[c.step]})`;
}

function tabCards(d, $tab, editingId) {
  const cards = cardsOfDoc(d.id).sort((a, b) => a.createdAt - b.createdAt);
  const editing = editingId && db.cards.find(c => c.id === editingId);
  const keepRef = $tab.querySelector('#ref-doc');
  $tab.innerHTML = `
    <div class="cards-layout">
      <div class="ref-col">
        <div class="ref-head muted small">Il documento, da tenere sott'occhio mentre scrivi</div>
        <div id="ref-slot"></div>
      </div>
      <div class="cards-col">
        <div class="card">
          <form id="card-form">
            <label for="q">${editing ? 'Modifica domanda' : 'Domanda'}</label>
            <textarea id="q" name="q" required>${editing ? esc(editing.q) : ''}</textarea>
            <label for="a">Risposta</label>
            <textarea id="a" name="a" required>${editing ? esc(editing.a) : ''}</textarea>
            <div class="row" style="margin-top:12px">
              <button class="primary">${editing ? 'Salva modifiche' : 'Aggiungi flashcard'}</button>
              ${editing ? '<button type="button" id="cancel">Annulla</button>' : ''}
            </div>
          </form>
        </div>
        ${cards.length ? cards.map(c => `
          <div class="card">
            <div class="fc-q">${esc(c.q)}</div>
            <div class="fc-a">${esc(c.a)}</div>
            <div class="fc-meta">${cardStatus(c)}</div>
            <div class="row" style="margin-top:6px">
              <button class="link" data-edit="${c.id}">Modifica</button>
              <button class="link danger" data-del="${c.id}">Elimina</button>
            </div>
          </div>`).join('') : `<div class="empty">Nessuna flashcard ancora. Scrivi la prima qui sopra.</div>`}
      </div>
    </div>`;
  // Il documento di riferimento resta aperto (e alla stessa posizione) mentre aggiungi carte.
  const slot = document.getElementById('ref-slot');
  if (keepRef) slot.replaceWith(keepRef);
  else {
    const ref = document.createElement('div');
    ref.id = 'ref-doc';
    ref.className = 'ref-doc';
    slot.replaceWith(ref);
    if (d.kind === 'pdf') mountPdfViewer(d, ref, {});
    else { ref.classList.add('reading'); if (d.kind === 'word') ref.classList.add('word-doc'); fillReading(d, ref); }
  }

  const f = document.getElementById('card-form');
  f.onsubmit = e => {
    e.preventDefault();
    const q = f.q.value.trim(), a = f.a.value.trim();
    if (!q || !a) return;
    if (editing) { editing.q = q; editing.a = a; }
    else db.cards.push({ id: uid(), docId: d.id, q, a, created: todayStr(), createdAt: Date.now(), step: 0, due: todayStr(), history: [] });
    save();
    const tabA = document.querySelector(`.tabs a[href="#/doc/${d.id}/flashcard"]`);
    if (tabA) tabA.textContent = `Flashcard (${cardsOfDoc(d.id).length})`;
    tabCards(d, $tab);
    if (!editing) document.getElementById('q').focus();
  };
  const cancel = document.getElementById('cancel');
  if (cancel) cancel.onclick = () => tabCards(d, $tab);
  $tab.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    tabCards(d, $tab, b.dataset.edit);
    document.getElementById('card-form').scrollIntoView({ block: 'center' });
  });
  $tab.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    if (!confirm('Eliminare questa flashcard?')) return;
    db.cards = db.cards.filter(c => c.id !== b.dataset.del);
    save(); tabCards(d, $tab);
    const tabA = document.querySelector(`.tabs a[href="#/doc/${d.id}/flashcard"]`);
    if (tabA) tabA.textContent = `Flashcard (${cardsOfDoc(d.id).length})`;
  });
}

function tabEdit(d, $tab) {
  const isText = d.kind === 'text';
  $tab.innerHTML = `
    <div class="card">
      <form id="edit">
        <label for="t">Titolo</label>
        <input id="t" type="text" name="title" value="${esc(d.title)}" required>
        ${isText ? `
          <label for="x">Testo</label>
          <textarea id="x" class="big" name="text" required>${esc(d.text)}</textarea>
          ${d.highlights.length ? '<p class="small muted">Se cambi il testo, le sottolineature verranno tolte (le flashcard restano).</p>' : ''}` : ''}
        <div class="row" style="margin-top:12px">
          <button class="primary">Salva</button>
          <a class="btn" href="#/doc/${d.id}/testo">Annulla</a>
        </div>
      </form>
    </div>
    <div class="row"><button type="button" class="link danger" id="del">Elimina documento</button></div>`;
  const f = document.getElementById('edit');
  f.onsubmit = e => {
    e.preventDefault();
    if (isText) {
      const text = f.text.value.replace(/\r\n/g, '\n');
      if (text !== d.text) { d.text = text; d.highlights = []; }
    }
    d.title = f.title.value.trim() || d.title;
    save(); go('#/doc/' + d.id + '/testo');
  };
  document.getElementById('del').onclick = async () => {
    const n = cardsOfDoc(d.id).length;
    if (!confirm(`Eliminare "${d.title}" e le sue ${n} flashcard? Non si può annullare.`)) return;
    db.cards = db.cards.filter(c => c.docId !== d.id);
    db.docs = db.docs.filter(x => x.id !== d.id);
    save();
    go('#/materia/' + d.subjectId);
    toast('Documento eliminato · ↶ per annullare');
  };
}

/* ---------- Ripasso (ripetizione spaziata) ---------- */
function viewReview(scope, scopeId) {
  let filter = null, back = '#/', title = 'Ripasso di oggi';
  if (scope === 'materia' && subject(scopeId)) {
    const ids = new Set(docsOf(scopeId).map(d => d.id));
    filter = c => ids.has(c.docId);
    back = '#/materia/' + scopeId;
    title = 'Ripasso: ' + subject(scopeId).name;
  }
  const queue = dueCards(filter);
  const total = queue.length;
  let done = 0;
  let correct = 0;

  function show() {
    if (!queue.length) {
      $app.innerHTML = `
        <a href="${back}" class="small">← Indietro</a>
        <div class="empty">
          <div style="font-size:48px">🎉</div>
          <h1>${total ? 'Ripasso finito!' : 'Niente da ripassare oggi'}</h1>
          ${total ? `<p>${correct} risposte giuste su ${done} tentativi.</p>` : ''}
          <a class="btn primary" href="#/">Torna alla home</a>
        </div>`;
      return;
    }
    const c = queue[0];
    const d = doc(c.docId);
    const pct = total ? Math.round((total - queue.length) / total * 100) : 0;
    $app.innerHTML = `
      <a href="${back}" class="small">← Esci</a>
      <h1>${esc(title)}</h1>
      <div class="progress"><div style="width:${pct}%"></div></div>
      <p class="muted small">Restano ${queue.length} · ${d ? esc(subject(d.subjectId).name + ' › ' + d.title) : ''}</p>
      <div class="card review-card">
        <div class="q">${esc(c.q)}</div>
        <div class="a hidden" id="ans">${esc(c.a)}</div>
      </div>
      <button class="primary" id="reveal" style="width:100%;padding:16px">Mostra risposta</button>
      <div class="review-actions hidden" id="actions">
        <button class="no" id="no">✗ Non la sapevo</button>
        <button class="yes" id="yes">✓ La sapevo</button>
      </div>`;
    document.getElementById('reveal').onclick = () => {
      document.getElementById('ans').classList.remove('hidden');
      document.getElementById('reveal').classList.add('hidden');
      document.getElementById('actions').classList.remove('hidden');
    };
    document.getElementById('yes').onclick = () => answer(c, true);
    document.getElementById('no').onclick = () => answer(c, false);
  }

  function answer(c, ok) {
    queue.shift();
    done++;
    c.history.push({ date: todayStr(), ok, step: c.step });
    if (ok) {
      correct++;
      c.step++;
      c.due = c.step >= INTERVALS.length ? null : addDays(todayStr(), INTERVALS[c.step]);
    } else {
      // Non saputa: resta nella stessa fase e te la ripropone alla fine di questo ripasso.
      c.due = todayStr();
      queue.push(c);
    }
    save();
    show();
  }
  show();
}

/* ---------- Backup ---------- */
function viewBackup() {
  $app.innerHTML = `
    <h1>Backup</h1>
    <div class="card">
      <p>I tuoi dati e i tuoi file sono salvati <b>solo in questo browser</b>. Scarica un backup ogni tanto: se cancelli i dati del browser o cambi dispositivo, lo reimporti qui.</p>
      <p class="muted small">${db.subjects.length} materie · ${db.docs.length} documenti · ${db.cards.length} flashcard. Il backup contiene anche i PDF e i Word, quindi può essere pesante.</p>
      <div class="row">
        <button class="primary" id="export">Scarica backup</button>
        <label class="btn" style="margin:0">Importa backup<input type="file" id="import" accept="application/json,.json" hidden></label>
        <span id="bk-status" class="muted small"></span>
      </div>
    </div>`;
  const $st = document.getElementById('bk-status');
  document.getElementById('export').onclick = async () => {
    $st.textContent = 'Preparo il backup…';
    try {
      const data = Object.assign({}, db, { files: await exportFiles() });
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `studio-backup-${todayStr()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      $st.textContent = '✓ Backup scaricato';
    } catch (e) { $st.textContent = '✗ ' + e.message; }
  };
  document.getElementById('import').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.subjects) || !Array.isArray(data.docs) || !Array.isArray(data.cards)) throw new Error('file non valido');
      if (!confirm('Importare questo backup? Sostituirà tutti i dati attuali.')) return;
      $st.textContent = 'Importo…';
      const files = data.files;
      delete data.files;
      await importFiles(files);
      Object.keys(pdfCache).forEach(k => delete pdfCache[k]);
      db = Object.assign(emptyDb(), data);
      db.docs.forEach(d => { d.kind = d.kind || 'text'; d.highlights = d.highlights || []; });
      save();
      undoStack.length = 0; // i file sono stati sostituiti: non si può tornare a prima dell'importazione
      updateUndo();
      go('#/');
    } catch (err) { alert('Backup non valido: ' + err.message); }
  };
}

document.getElementById('undo-btn').onclick = undo;
route();
updateUndo();
cleanOrphanFiles();
