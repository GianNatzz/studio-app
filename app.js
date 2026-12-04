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
if (typeof themeApply === 'function') themeApply(); // il tema scelto è nei dati (uguale su Mac e telefono)

/* ---------- Annulla (torna indietro di un passo) ----------
   Prima di ogni salvataggio teniamo da parte lo stato precedente. */
const UNDO_LIMIT = 100;
const undoStack = [];
let lastSaved = JSON.stringify(db);
// opts.undo = false: salvataggio che "Annulla" non deve togliere (es. un SUM appena preparato).
function save(opts = {}) {
  let now = JSON.stringify(db);
  if (now !== lastSaved) {
    // Ora dell'ultima modifica: serve alla sincronizzazione per capire quale copia è più recente.
    db.updatedAt = Date.now();
    now = JSON.stringify(db);
    if (opts.undo !== false) undoStack.push(lastSaved);
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    try { localStorage.setItem(STORAGE_KEY, now); lastSaved = now; }
    catch (e) { undoStack.pop(); alert('Impossibile salvare: ' + e.message); }
    if (typeof scheduleSync === 'function') scheduleSync();
  }
  updateNav();
  updateUndo();
}

// Sostituisce i dati con quelli arrivati da un altro dispositivo (sincronizzazione).
function replaceDb(data) {
  try { localStorage.setItem(STORAGE_KEY + '-prima-della-sync', lastSaved); } catch (e) { /* copia di sicurezza, non indispensabile */ }
  db = Object.assign(emptyDb(), data);
  db.docs.forEach(d => { d.kind = d.kind || 'text'; d.highlights = d.highlights || []; });
  lastSaved = JSON.stringify(db);
  localStorage.setItem(STORAGE_KEY, lastSaved);
  undoStack.length = 0;
  if (typeof themeApply === 'function') themeApply();
  updateNav();
  updateUndo();
  refreshView();
}
// Ridisegna la pagina senza perdere quello che si sta scrivendo in un campo.
function refreshView() {
  const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && a.value) return;
  const y = window.scrollY;
  route();
  window.scrollTo(0, y);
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
    // I SUM già preparati e la chat con Claude non si annullano (costano chiamate all'AI).
    const sums = cur.chapterSums, chat = cur.chat;
    Object.keys(cur).forEach(k => { if (!(k in r)) delete cur[k]; });
    Object.assign(cur, r);
    if (sums) cur.chapterSums = Object.assign({}, r.chapterSums, sums);
    if (chat) cur.chat = chat;
    return cur;
  });
  db = Object.assign(emptyDb(), restored);
  db.docs.forEach(d => { d.kind = d.kind || 'text'; d.highlights = d.highlights || []; });
  db.updatedAt = Date.now();
  lastSaved = JSON.stringify(db);
  localStorage.setItem(STORAGE_KEY, lastSaved);
  if (typeof scheduleSync === 'function') scheduleSync();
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
  const tb = document.getElementById('tb-due');
  if (tb) tb.textContent = due ? (due > 99 ? '99+' : due) : '';
}

const isTouch = () => window.matchMedia('(pointer: coarse)').matches;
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
const KIND_ICON = { pdf: '📕', word: '📘', text: '📝', note: '🗒️' };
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
// Dice se un file dell'archivio serve ancora a qualche documento, sottolineatura o flashcard.
function fileIsUsed() {
  const docs = new Set(db.docs.map(d => d.id));
  const hls = new Set(db.docs.flatMap(d => d.highlights.map(h => h.id)).filter(Boolean));
  const imgs = new Set([...db.cards.flatMap(c => [...(c.qImgs || []), ...(c.aImgs || [])]), ...db.docs.flatMap(d => d.imgs || [])]);
  return k => {
    const [type, docId, extra] = String(k).split(':');
    return docs.has(docId) && !(type === 'thumb' && !hls.has(extra)) && !(type === 'img' && !imgs.has(extra));
  };
}
async function cleanOrphanFiles() {
  try {
    const used = fileIsUsed();
    for (const k of await IDB.keys()) if (!used(k)) await IDB.del(k);
  } catch (e) { console.error(e); }
}

/* ---------- Router ---------- */
function route() {
  hideHighlightBtn();
  chatUi = null;
  $app.classList.remove('chat-open');
  document.body.classList.remove('focus-mode');
  reviewKeys = null;
  closeModal();
  const [view, id, tab, extra, extra2] = location.hash.replace(/^#\/?/, '').split('/');
  updateNav();
  const tabName = ['ripasso', 'calendario', 'impostazioni', 'backup'].includes(view) ? (view === 'backup' ? 'impostazioni' : view) : 'home';
  document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tabName));
  $app.classList.toggle('wide', view === 'doc');
  if (view === 'materia' && subject(id)) return viewSubject(id);
  if (view === 'doc' && doc(id)) return viewDoc(id, tab || 'testo', extra, extra2);
  if (view === 'ripasso') return viewReview(id, tab);
  if (view === 'backup') return viewBackup();
  if (view === 'calendario') return viewCalendar();
  if (view === 'impostazioni') return viewSettings();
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
      <a href="#/calendario" class="cal-link">📅 Calendario dei prossimi ripassi →</a>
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
        <span class="muted small">${d.kind === 'note' ? `appunti · ${n} flashcard` : `${d.highlights.length} sottolineature · ${n} flashcard`}</span>
        <button type="button" class="doc-del" data-deldoc="${d.id}" title="Elimina documento">🗑 Elimina</button></li>`;
    }).join('')}</ul>` : `<div class="empty">Nessun documento. Carica un PDF o un Word, oppure incolla il testo.</div>`}
    <div class="card notes-card">
      <h2 style="margin-top:0">🗒️ Appunti</h2>
      <p class="muted small">Un file di appunti tuo, da scrivere qui: si salva da solo mentre scrivi. Poi puoi farci le flashcard come con gli altri documenti.</p>
      <div class="row"><button type="button" class="primary" id="new-note">＋ Nuovo file di appunti</button></div>
    </div>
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
  document.getElementById('new-note').onclick = () => {
    const date = new Date().toLocaleDateString('it-IT', { day: 'numeric', month: 'long' });
    const d = newDoc(id, 'note', `Appunti ${date}`, { html: '' });
    save(); go('#/doc/' + d.id);
  };
  $app.querySelectorAll('[data-deldoc]').forEach(b => b.onclick = () => {
    if (deleteDoc(doc(b.dataset.deldoc))) viewSubject(id);
  });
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
  const tabs = d.kind === 'note' ? [['testo', 'Appunti'], ['parole', `Parole chiave (${noteKwCount(d)})`], ['flashcard', `Flashcard (${n})`]]
    : [['testo', d.kind === 'pdf' ? 'PDF' : 'Testo'], ['parole', `Parole chiave (${d.highlights.length})`], ['flashcard', `Flashcard (${n})`]];
  $app.innerHTML = `
    <div class="doc-head"><a href="#/materia/${s.id}" class="small" title="Torna a ${esc(s.name)}">← ${esc(s.name)}</a>
    <h1 title="${esc(d.title)}">${KIND_ICON[d.kind] || ''} ${esc(d.title)}</h1></div>
    <div class="tabs doc-tabs">${tabs.map(([k, l]) => `<a href="#/doc/${id}/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}
      <a href="#/doc/${id}/modifica" class="${tab === 'modifica' ? 'active' : ''}">⚙︎</a></div>
    <div id="tab"></div>`;
  const $tab = document.getElementById('tab');
  if (tab === 'testo' || !tab) mountChat(d);
  if (tab === 'parole') return tabKeywords(d, $tab);
  if (tab === 'flashcard') return tabCards(d, $tab);
  if (tab === 'modifica') return tabEdit(d, $tab);
  if (d.kind === 'pdf') return tabPdf(d, $tab, Number(extra) || 0, extra2);
  if (d.kind === 'note') return tabNote(d, $tab);
  return tabText(d, $tab);
}

/* ---------- Appunti: un file scritto da te, per materia (si salva da solo) ---------- */
// L'editor degli appunti è in notes.js (tabNote, cleanNoteHtml, schemi, foto, parole chiave).

function updateTabCounts(d) {
  const a = document.querySelector(`.tabs a[href="#/doc/${d.id}/parole"]`);
  if (a) a.textContent = `Parole chiave (${d.kind === 'note' ? noteKwCount(d) : d.highlights.length})`;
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
  if (d.kind === 'note') { $el.innerHTML = cleanNoteHtml(d.html || ''); renderSchemas($el); hydrateImgs($el); return true; }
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
    <div class="card reading doc-scroll ${d.kind === 'word' ? 'word-doc' : ''}" id="reading"></div>`;
  const $r = document.getElementById('reading');
  fitToScreen($r);
  if (!(await fillReading(d, $r))) return;
  rememberTextPos(d, $r);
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
        <button type="button" class="on" id="m-text" title="Seleziona parole o righe: vengono sottolineate subito. Tocca una sottolineatura per toglierla, oppure usa ↶ Annulla."><span class="m-ic">✏️</span> <span class="lbl-long">Sottolinea </span>testo</button>
        <button type="button" id="m-zone" title="Trascina un riquadro su una zona (schemi, immagini, pagine scansionate). Torna su &quot;Sottolinea testo&quot; per toglierne una toccandola."><span class="m-ic">▭</span> <span class="lbl-long">Evidenzia </span>zona</button>
        <button type="button" id="m-write" title="Tocca un punto del PDF e scrivi un appunto. Toccalo per modificarlo, trascinalo per spostarlo. Con &quot;Copri testo sotto&quot; puoi riscrivere una parte del PDF."><span class="m-ic">✍️</span> <span class="lbl-long">Scrivi </span>note</button>
      </div>
      <div class="seg zoom" title="Ingrandisci o rimpicciolisci il PDF">
        <button type="button" id="z-out" aria-label="Rimpicciolisci">−</button>
        <button type="button" id="z-val" aria-label="Adatta alla larghezza">100%</button>
        <button type="button" id="z-in" aria-label="Ingrandisci">+</button>
      </div>
      <div class="seg" title="Mostra o nascondi le parole chiave accanto ai paragrafi">
        <button type="button" id="kw-t" aria-label="Parole chiave accanto ai paragrafi">🔑</button>
      </div>
      <div class="pdf-find">
        <input type="search" id="f-q" placeholder="🔍 Cerca nel PDF" enterkeyhint="search" autocomplete="off">
        <span class="muted small" id="f-count"></span>
        <button type="button" id="f-prev" aria-label="Risultato precedente" disabled>‹</button>
        <button type="button" id="f-next" aria-label="Risultato successivo" disabled>›</button>
        <label class="inline small"><span class="lbl-long">Pag.</span><span class="lbl-short">p.</span> <input type="number" id="f-page" min="1" max="${d.pages || 1}" inputmode="numeric" enterkeyhint="go" placeholder="1"><span class="of-pages"> / ${d.pages || '?'}</span></label>
      </div>
      <span class="muted small" id="pdf-hint">Seleziona parole o righe: vengono sottolineate subito. Tocca una sottolineatura per toglierla, oppure usa ↶ Annulla.</span>
    </div>
    <div id="viewer"></div>`;
  const $v = document.getElementById('viewer');
  $v.classList.add('doc-scroll');
  fitToScreen($v);
  // Parole chiave accanto ai paragrafi: accese di solito (si possono spegnere col pulsante 🔑).
  let kwOn = true; try { kwOn = localStorage.getItem('studio-kw-notes') !== '0'; } catch (e) { /* ok */ }
  $v.classList.toggle('kw-on', kwOn);
  // Se c'è spazio, le metto a lato della pagina; altrimenti un piccolo 🔑 sul margine che si apre toccandolo.
  const kwSide = () => {
    const any = kwOn && d.highlights.length > 0, side = any && $v.clientWidth >= 820, edge = any && !side;
    if (side === $v.classList.contains('kw-side') && edge === $v.classList.contains('kw-edge')) return false;
    $v.classList.toggle('kw-side', side); $v.classList.toggle('kw-edge', edge); return true;
  };
  kwSide();
  const viewer = await mountPdfViewer(d, $v, {
    editable: true, sum: true, focusPage, focusId, remember: true, onChange: () => { updateTabCounts(d); if (kwSide()) viewer.redraw(); }
  });
  if (!viewer) return;
  const $kt = document.getElementById('kw-t');
  $kt.classList.toggle('on', kwOn);
  $kt.onclick = () => {
    kwOn = !kwOn; $kt.classList.toggle('on', kwOn); $v.classList.toggle('kw-on', kwOn);
    try { localStorage.setItem('studio-kw-notes', kwOn ? '1' : '0'); } catch (e) { /* ok */ }
    kwSide(); viewer.redraw();
  };
  const onRes = () => { if (!document.body.contains($v)) { window.removeEventListener('resize', onRes); return; } if (kwSide()) viewer.redraw(); };
  window.addEventListener('resize', onRes);
  // Tocco fuori da un riquadro aperto = lo chiudo.
  $v.addEventListener('click', () => $v.querySelectorAll('.kw-note.open').forEach(x => x.classList.remove('open')));
  currentReading = { el: viewer.el, kind: 'pdf', doc: d, viewer, rerender: () => { updateTabCounts(d); if (kwSide()) viewer.redraw(); } };
  // SUM dei capitoli: se mancano li preparo in sottofondo (appena caricato il PDF, o se l'altra volta mi ero fermato).
  setTimeout(() => { if (document.body.contains($v)) autoSums(d); }, 1500);
  const $t = document.getElementById('m-text'), $z = document.getElementById('m-zone'), $h = document.getElementById('pdf-hint');
  // Zoom del PDF (utile soprattutto sul telefono); lo ricordo su questo dispositivo.
  const $zv = document.getElementById('z-val');
  const setZ = z => { z = Math.max(1, Math.min(3, Math.round(z * 4) / 4)); viewer.setZoom(z); $zv.textContent = Math.round(z * 100) + '%';
    try { localStorage.setItem('studio-pdf-zoom', String(z)); } catch (e) { /* ok */ } };
  let z0 = 1; try { z0 = Number(localStorage.getItem('studio-pdf-zoom')) || 1; } catch (e) { /* ok */ }
  if (z0 !== 1) setZ(z0);
  viewer.onPinch = z => setZ(z);
  attachPinch(viewer);
  document.getElementById('z-in').onclick = () => setZ(viewer.zoom + 0.25);
  document.getElementById('z-out').onclick = () => setZ(viewer.zoom - 0.25);
  $zv.onclick = () => setZ(1);
  wirePdfFind(viewer);
  const $w = document.getElementById('m-write');
  const modeOn = b => [$t, $z, $w].forEach(x => x.classList.toggle('on', x === b));
  $w.onclick = () => { viewer.setZoneMode(false); viewer.setWriteMode(true); modeOn($w);
    $h.textContent = 'Tocca un punto del PDF e scrivi un appunto. Toccalo per modificarlo, trascinalo per spostarlo. Con "Copri testo sotto" puoi riscrivere una parte del PDF.';
    toast('✍️ Tocca dove vuoi scrivere sul PDF'); };
  $t.onclick = () => { viewer.setZoneMode(false); viewer.setWriteMode(false); modeOn($t);
    $h.textContent = 'Seleziona parole o righe: vengono sottolineate subito. Tocca una sottolineatura per toglierla, oppure usa ↶ Annulla.'; };
  $z.onclick = () => { viewer.setZoneMode(true); modeOn($z);
    $h.textContent = 'Trascina un riquadro su una zona (schemi, immagini, pagine scansionate). Torna su "Sottolinea testo" per toglierne una toccandola.';
    if (isTouch()) toast('Tieni premuto un attimo, poi trascina per disegnare la zona'); };
}

// Il documento scorre nel suo riquadro, alto quanto lo schermo.
// Scorri in giù → la parte sopra (titolo, schede, strumenti) sale e il documento si vede a tutto schermo.
// Scorri in su → la parte sopra ricompare.
function fitToScreen(el) {
  // In modalità studio la barra in alto non occupa spazio (resta solo l'isola del timer, sopra al documento).
  const topH = () => (document.body.classList.contains('focus-mode') ? 0 : document.querySelector('.topbar').getBoundingClientRect().height);
  const fit = () => {
    if (!document.body.contains(el)) { window.removeEventListener('resize', fit); return; }
    const bar = document.querySelector('.tabbar');
    const barOn = bar && getComputedStyle(bar).display !== 'none' && !document.body.classList.contains('focus-mode');
    const bottom = barOn ? bar.getBoundingClientRect().top : window.innerHeight;
    el.style.height = Math.max(260, bottom - topH() - (document.body.classList.contains('focus-mode') ? 0 : 10)) + 'px';
  };
  window.scrollTo(0, 0);
  fit();
  window.addEventListener('resize', fit);

  let last = el.scrollTop, showing = true, lockUntil = 0;
  // Punto in cui il documento tocca il bordo in alto: uguale con e senza barra, così il passaggio non fa scatti.
  const docTop = () => el.getBoundingClientRect().top + window.scrollY - topH() - (document.body.classList.contains('focus-mode') ? 0 : 4);
  // Modalità studio: scorrendo giù, in alto resta solo il timer (come l'isola del MacBook); sul telefono sparisce anche la barra in basso.
  const setFocus = on => {
    if (document.body.classList.contains('focus-mode') === on) return;
    document.body.classList.toggle('focus-mode', on);
    fit();
  };
  // Dopo ogni cambio aspetto che lo scorrimento automatico finisca prima di decidere di nuovo (niente sfarfallio).
  const go = on => {
    showing = !on; lockUntil = Date.now() + 700;
    setFocus(on);
    window.scrollTo({ top: on ? docTop() : 0, behavior: 'smooth' });
  };
  el.addEventListener('scroll', () => {
    const delta = el.scrollTop - last;
    last = el.scrollTop;
    if (Math.abs(delta) < 3 || Date.now() < lockUntil) return;
    if (delta > 0 && showing) go(true);
    else if (delta < 0 && !showing) go(false);
  }, { passive: true });
  // Se scorri la pagina direttamente (fuori dal documento), tengo il conto giusto (con un margine, per non cambiare a ogni pixel).
  const onWin = () => { if (!document.body.contains(el)) { window.removeEventListener('scroll', onWin); return; }
    if (Date.now() < lockUntil) return;
    const t = docTop();
    if (showing && window.scrollY >= t - 2) { showing = false; setFocus(true); }
    else if (!showing && window.scrollY < t - 40) { showing = true; setFocus(false); }
  };
  window.addEventListener('scroll', onWin, { passive: true });
}
// Testo e Word: ricordo a che punto eri arrivato.
function rememberTextPos(d, el) {
  const key = 'studio-pos-' + d.id;
  try { const p = JSON.parse(localStorage.getItem(key) || 'null'); if (p && p.frac) el.scrollTop = p.frac * (el.scrollHeight - el.clientHeight); } catch (e) { /* ok */ }
  let t = null;
  el.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(() => {
    try { localStorage.setItem(key, JSON.stringify({ frac: el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight) })); } catch (e) { /* ok */ }
  }, 300); }, { passive: true });
}

// Cerca una parola nel PDF e vai a una pagina.
function wirePdfFind(viewer) {
  const $q = document.getElementById('f-q'), $c = document.getElementById('f-count');
  const $prev = document.getElementById('f-prev'), $next = document.getElementById('f-next'), $p = document.getElementById('f-page');
  let lastQ = '', timer = null;
  const show = () => {
    const n = viewer.hits.length;
    $c.textContent = !viewer.searchQ ? '' : n ? `${viewer.hitIndex + 1}/${n}` : 'nessuno';
    $prev.disabled = $next.disabled = n < 2;
  };
  const run = async () => {
    const q = $q.value;
    if (q.trim() === lastQ) return;
    lastQ = q.trim();
    if (lastQ) $c.textContent = 'cerco…';
    const n = await viewer.search(q);
    if (q.trim() !== lastQ) return; // nel frattempo hai scritto altro
    if (n) await viewer.goToHit(0);
    show();
  };
  $q.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 350); };
  $q.onkeydown = async e => {
    if (e.key === 'Enter') {
      e.preventDefault(); clearTimeout(timer);
      if ($q.value.trim() !== lastQ) await run();
      else if (viewer.hits.length) { await viewer.goToHit(viewer.hitIndex + (e.shiftKey ? -1 : 1)); show(); }
    } else if (e.key === 'Escape') { $q.value = ''; run(); }
  };
  $next.onclick = async () => { await viewer.goToHit(viewer.hitIndex + 1); show(); };
  $prev.onclick = async () => { await viewer.goToHit(viewer.hitIndex - 1); show(); };
  const go = () => { const n = parseInt($p.value, 10); if (n) { viewer.goToPage(n); $p.value = ''; $p.blur(); } };
  $p.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  $p.onchange = go;
  // Mostra in grigio la pagina in cui sei.
  let tick = null;
  const onScroll = () => { if (!tick) tick = setTimeout(() => { tick = null; $p.placeholder = viewer.currentPage(); }, 150); };
  viewer.el.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

// Calcola la posizione (in caratteri) di un punto della selezione dentro il testo.
function offsetIn(root, node, off) {
  const r = document.createRange();
  r.selectNodeContents(root);
  r.setEnd(node, off);
  return r.toString().length;
}

let currentReading = null;
const CHAT_OPEN = 'studio-chat-open', CHAT_GEOM = 'studio-chat-geom'; // geom = posizione e misura della chat
let chatUi = null; // chat con Claude del documento aperto: { d, open(testo) }

function hideHighlightBtn() { currentReading = null; }
/* Sottolineatura automatica: appena finisci di selezionare, la selezione diventa sottolineatura.
   - mouse/trackpad: quando rilasci il tasto
   - telefono/tablet: quando la selezione resta ferma per un attimo (così puoi spostare le maniglie) */
function selectionInReading() {
  if (!currentReading || !document.body.contains(currentReading.el)) return false;
  if (currentReading.viewer && (currentReading.viewer.zoneMode || currentReading.viewer.writeMode)) return false;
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
  // Per "💬 Chiedi a Claude": la frase selezionata, dove si trova e a che pagina.
  let ask = null;
  if (s0.rangeCount) {
    const r0 = s0.getRangeAt(0), rs = [...r0.getClientRects()];
    const pg = (r0.startContainer.parentElement || r0.startContainer).closest && (r0.startContainer.parentElement || r0.startContainer).closest('.pdf-page');
    if (rs.length) ask = { text: s0.toString(), rect: rs[rs.length - 1], page: pg ? Number(pg.dataset.page) : null };
  }
  setTimeout(() => ask && offerAsk(ask.text, ask.rect, ask.page), 0);
  if (currentReading.kind === 'note') { currentReading.highlight(); return; }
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
  if (d.kind === 'note') return tabNoteKeywords(d, $tab);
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

// Parole chiave del PDF: divise per capitolo; dentro, una sezione per ogni paragrafo (con la sua pagina).
async function pdfKeywords(d, $tab) {
  $tab.innerHTML = '<div class="empty">Preparo le parole chiave…</div>';
  const pages = [...new Set(d.highlights.map(h => h.page))].sort((a, b) => a - b);
  let chapters = [];
  try { chapters = await pdfChapters(d); } catch (e) { console.error(e); }
  const parts = new Map(); // capitolo → sezioni
  let nParas = 0;
  for (const n of pages) {
    let paras = [];
    try { paras = await pdfParagraphs(d, n); } catch (e) { console.error(e); }
    for (const g of groupByPara(d.highlights.filter(h => h.page === n), paras)) {
      let ci = -1;
      chapters.forEach((c, i) => { if (c.page < n || (c.page === n && c.y <= g.top + 0.003)) ci = i; });
      if (!parts.has(ci)) parts.set(ci, []);
      parts.get(ci).push({ n, g });
      nParas++;
    }
  }
  const lastPage = ci => (chapters[ci + 1] ? chapters[ci + 1].page - (chapters[ci + 1].y < 0.12 ? 1 : 0) : d.pages || '');
  const title = ci => !chapters.length ? '' : ci < 0 ? 'Prima del primo capitolo' : chapters[ci].title;
  const pagesOf = ci => ci < 0 ? '' : (lastPage(ci) && lastPage(ci) !== chapters[ci].page ? `pag. ${chapters[ci].page}–${lastPage(ci)}` : `pag. ${chapters[ci].page}`);
  const cards = list => list.map(({ n, g }) => `<div class="card kw-para">
      <div class="kw-para-words">${g.hs.filter(h => h.text && !h.zone).map(h => `<span class="keyword">${esc(h.text)}</span>`).join('')}</div>
      ${g.hs.filter(h => h.zone).map(h => `<img class="thumb" data-thumb="${h.id}" alt="Zona evidenziata a pagina ${n}">`).join('')}
      <a class="small kw-go" href="#/doc/${d.id}/testo/${n}/${g.hs[0].id}">pag. ${n} →</a>
    </div>`).join('');
  const keys = [...parts.keys()].sort((a, b) => a - b);
  const starts = chapterStarts(chapters);
  $tab.innerHTML = `
    <p class="muted small">Rileggi le parole chiave di ogni paragrafo e prova a ricordare i concetti. Tocca "pag. →" per tornare al punto esatto del PDF.</p>
    <p class="muted small">${d.highlights.length} parole chiave in ${nParas} paragraf${nParas === 1 ? 'o' : 'i'}${chapters.length ? `, ${keys.length} capitol${keys.length === 1 ? 'o' : 'i'}` : ''}.</p>
    ${keys.map(ci => {
      const list = parts.get(ci);
      if (!chapters.length) {
        // Nessun capitolo trovato: divido per pagina.
        return [...new Set(list.map(x => x.n))].map(n => `<h2>Pagina ${n}</h2>${cards(list.filter(x => x.n === n))}`).join('');
      }
      const k = list.reduce((t, x) => t + x.g.hs.length, 0);
      const si = ci < 0 ? -1 : starts.findIndex(c => sumKey(c) === sumKey(chapters[ci]));
      return `<section class="kw-chapter">
        <div class="kw-chapter-head"><h2>${esc(title(ci))}</h2>${si >= 0 ? sumLinkHtml(si, d, starts[si]) : ''}</div>
        <p class="muted small kw-chapter-meta">${[pagesOf(ci), `${k} parol${k === 1 ? 'a' : 'e'} chiave`].filter(Boolean).join(' · ')}</p>
        ${cards(list)}
      </section>`;
    }).join('')}`;
  wireSumLinks(d, $tab, starts, d.pages || (await getPdf(d.id)).numPages);
  $tab.querySelectorAll('[data-thumb]').forEach(async img => {
    const src = await IDB.get(`thumb:${d.id}:${img.dataset.thumb}`);
    if (src) img.src = src; else img.remove();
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
  document.getElementById('del').onclick = () => { if (deleteDoc(d)) go('#/materia/' + d.subjectId); };
}

// Elimina un documento e le sue flashcard (si può annullare con ↶).
function deleteDoc(d) {
  if (!d) return false;
  const n = cardsOfDoc(d.id).length;
  if (!confirm(`Eliminare "${d.title.trim()}"${n ? ` e le sue ${n} flashcard` : ''}?\nSe cambi idea puoi premere ↶ Annulla.`)) return false;
  db.cards = db.cards.filter(c => c.docId !== d.id);
  db.docs = db.docs.filter(x => x.id !== d.id);
  save();
  toast('Documento eliminato · ↶ per annullare');
  return true;
}

/* ---------- Immagini delle flashcard ---------- */
const imgKey = (docId, id) => `img:${docId}:${id}`;
async function saveCardImage(docId, dataUrl) {
  const id = uid();
  await IDB.set(imgKey(docId, id), dataUrl);
  return id;
}
function fileToDataUrl(file, maxW = 1600) {
  return new Promise((res, rej) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxW / img.naturalWidth);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * s));
      c.height = Math.max(1, Math.round(img.naturalHeight * s));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('immagine non valida')); };
    img.src = url;
  });
}
const imgsHtml = (docId, ids) => (ids || []).length
  ? `<div class="card-imgs">${ids.map(id => `<img class="card-img" data-img="${imgKey(docId, id)}" alt="Immagine della flashcard">`).join('')}</div>` : '';
function hydrateImgs(root) {
  root.querySelectorAll('img[data-img]:not([src])').forEach(async img => {
    const src = await IDB.get(img.dataset.img);
    if (src) img.src = src; else img.remove();
  });
}
// Clic su un'immagine di una flashcard: la apro grande.
document.addEventListener('click', e => {
  const img = e.target.closest('img.card-img, .reading img.note-img');
  if (img && img.src && !img.closest('.modal')) openModal(m => { m.innerHTML = `<img src="${img.src}" class="zoom-img" alt="">`; });
});

/* ---------- Finestra sovrapposta (immagine grande, documento durante il ripasso) ---------- */
function openModal(fill, title = '') {
  closeModal();
  const o = document.createElement('div');
  o.className = 'modal'; o.id = 'modal';
  o.innerHTML = `<div class="modal-box"><div class="modal-head"><b>${esc(title)}</b>
    <button type="button" class="link" id="modal-x">✕ Chiudi</button></div><div class="modal-body"></div></div>`;
  document.body.appendChild(o);
  o.addEventListener('click', e => { if (e.target === o) closeModal(); });
  o.querySelector('#modal-x').onclick = closeModal;
  fill(o.querySelector('.modal-body'));
}
function closeModal() { const m = document.getElementById('modal'); if (m) m.remove(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

// Apre il documento della carta (alla pagina giusta, se è un PDF) sopra la schermata attuale.
function openDocModal(d, page) {
  openModal(async body => {
    if (d.kind === 'pdf') await mountPdfViewer(d, body, { focusPage: page || 1 });
    else { body.classList.add('reading'); if (d.kind === 'word' || d.kind === 'note') body.classList.add('word-doc'); fillReading(d, body); }
  }, d.title + (d.kind === 'pdf' && page ? ` · pagina ${page}` : ''));
}

/* ---------- Flashcard di un documento ---------- */
function cardStatus(c) {
  if (!c.due) return 'Completata ✓';
  return `Prossimo ripasso: ${prettyDate(c.due)} · fase ${c.step + 1}/5 (${STEP_LABELS[c.step]})`;
}

let cardDraft = null;   // immagini della carta che stai scrivendo: { docId, editingId, q: [], a: [], page }
let cropTarget = null;  // 'q' o 'a' mentre ritagli dal PDF
let refViewer = null;   // il PDF accanto alle flashcard

function tabCards(d, $tab, editingId) {
  const cards = cardsOfDoc(d.id).sort((a, b) => a.createdAt - b.createdAt);
  const editing = editingId && db.cards.find(c => c.id === editingId);
  if (!cardDraft || cardDraft.docId !== d.id || cardDraft.editingId !== (editingId || null)) {
    cardDraft = { docId: d.id, editingId: editingId || null, q: editing ? [...(editing.qImgs || [])] : [], a: editing ? [...(editing.aImgs || [])] : [], page: editing ? editing.page : null };
  }
  cropTarget = null;
  const isPdf = d.kind === 'pdf';
  const tools = t => `
    <div class="row img-tools">
      ${isPdf && t === 'a' ? `<button type="button" class="accent-btn" data-croptext="a" title="Trascina un riquadro sul PDF: la risposta viene trascritta con le parole esatte">✂️ Ritaglia la risposta dal PDF</button>` : ''}
      ${isPdf ? `<button type="button" data-crop="${t}">🖼 Immagine dal PDF</button>` : ''}
      <label class="btn">🖼 Aggiungi immagine<input type="file" accept="image/*" data-file="${t}" hidden></label>
    </div>
    <div class="draft-imgs" id="imgs-${t}"></div>`;
  const keepRef = $tab.querySelector('#ref-doc');
  $tab.innerHTML = `
    <div class="cards-layout">
      <div class="ref-col">
        <div class="ref-head muted small" id="ref-head">Il documento, da tenere sott'occhio mentre scrivi</div>
        ${isPdf ? `<label class="cov-toggle small"><input type="checkbox" id="cov-show" ${covOn() ? 'checked' : ''}> 🃏 Segna i pezzi con flashcard già fatte <span class="muted" id="cov-count"></span></label>` : ''}
        <div id="ref-slot"></div>
      </div>
      <div class="cards-col">
        ${editing ? '' : aiPanelHtml(d)}
        <div class="card">
          <form id="card-form">
            <label for="q">${editing ? 'Modifica domanda' : 'Domanda'}</label>
            <textarea id="q" name="q" placeholder="Scrivi la domanda… (puoi anche incollare un'immagine)">${editing ? esc(editing.q) : ''}</textarea>
            ${tools('q')}
            <label for="a">Risposta</label>
            <textarea id="a" name="a" placeholder="Scrivi la risposta…">${editing ? esc(editing.a) : ''}</textarea>
            ${tools('a')}
            <p class="form-err small" id="form-err"></p>
            <div class="row" style="margin-top:12px">
              <button class="primary">${editing ? 'Salva modifiche' : 'Aggiungi flashcard'}</button>
              ${editing ? '<button type="button" id="cancel">Annulla</button>' : ''}
            </div>
          </form>
        </div>
        ${cards.length ? cards.map(c => `
          <div class="card">
            <div class="fc-q">${esc(c.q)}</div>${imgsHtml(d.id, c.qImgs)}
            <div class="fc-a">${esc(c.a)}</div>${imgsHtml(d.id, c.aImgs)}
            <div class="fc-meta">${cardStatus(c)}${c.page ? ` · p. ${c.page}` : ''}</div>
            <div class="row" style="margin-top:6px">
              <button class="link" data-edit="${c.id}">Modifica</button>
              ${aiReady() ? `<button class="link" data-refo="${c.id}">✨ Riformula</button>` : ''}
              <button class="link danger" data-del="${c.id}">Elimina</button>
            </div>
            <div class="refo-slot"></div>
          </div>`).join('') : `<div class="empty">Nessuna flashcard ancora. Scrivi la prima qui sopra.</div>`}
      </div>
    </div>`;
  hydrateImgs($tab);

  // Il documento di riferimento resta aperto (e alla stessa posizione) mentre aggiungi carte.
  const slot = document.getElementById('ref-slot');
  if (keepRef) slot.replaceWith(keepRef);
  else {
    const ref = document.createElement('div');
    ref.id = 'ref-doc';
    ref.className = 'ref-doc';
    slot.replaceWith(ref);
    refViewer = null;
    if (isPdf) {
      mountPdfViewer(d, ref, { onCrop: onRefCrop, remember: true }).then(v => { refViewer = v; covRefresh(d); });
    } else { ref.classList.add('reading'); if (d.kind === 'word' || d.kind === 'note') ref.classList.add('word-doc'); fillReading(d, ref); }
  }
  if (refViewer) refViewer.setZoneMode(false);
  if (isPdf) {
    if (keepRef) covRefresh(d);
    const cs = document.getElementById('cov-show');
    cs.onchange = () => { try { localStorage.setItem(COV_KEY, cs.checked ? '1' : '0'); } catch (e) { /* ok */ } covDrawAll(d); };
  }

  ['q', 'a'].forEach(renderDraftImgs);
  const f = document.getElementById('card-form');

  $tab.querySelectorAll('[data-crop]').forEach(b => b.onclick = () => startCrop(b.dataset.crop, 'img'));
  $tab.querySelectorAll('[data-croptext]').forEach(b => b.onclick = () => startCrop(b.dataset.croptext, 'text'));
  if (!editing) wireAiPanel(d, $tab);
  $tab.querySelectorAll('[data-file]').forEach(inp => inp.onchange = async () => {
    const file = inp.files[0];
    inp.value = '';
    if (file) await addDraftImage(inp.dataset.file, await fileToDataUrl(file));
  });
  ['q', 'a'].forEach(t => {
    f[t].addEventListener('paste', async e => {
      const item = [...(e.clipboardData ? e.clipboardData.items : [])].find(i => i.type.startsWith('image/'));
      if (!item) return;
      e.preventDefault();
      await addDraftImage(t, await fileToDataUrl(item.getAsFile()));
    });
  });

  f.onsubmit = e => {
    e.preventDefault();
    const q = f.q.value.trim(), a = f.a.value.trim();
    const $err = document.getElementById('form-err');
    if (!q && !cardDraft.q.length) { $err.textContent = 'Scrivi la domanda (o aggiungi un\'immagine).'; return; }
    if (!a && !cardDraft.a.length) { $err.textContent = 'Scrivi la risposta (o aggiungi un\'immagine).'; return; }
    const page = isPdf ? (cardDraft.page || (refViewer ? refViewer.currentPage() : null)) : null;
    if (editing) Object.assign(editing, { q, a, qImgs: cardDraft.q, aImgs: cardDraft.a, page: cardDraft.page || editing.page || page });
    else db.cards.push({ id: uid(), docId: d.id, q, a, qImgs: cardDraft.q, aImgs: cardDraft.a, page, created: todayStr(), createdAt: Date.now(), step: 0, due: todayStr(), history: [] });
    cardDraft = null;
    save();
    updateCardsTabCount(d);
    tabCards(d, $tab);
    if (!editing) document.getElementById('q').focus();
  };
  const cancel = document.getElementById('cancel');
  if (cancel) cancel.onclick = () => { cardDraft = null; tabCards(d, $tab); };
  $tab.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    tabCards(d, $tab, b.dataset.edit);
    document.getElementById('card-form').scrollIntoView({ block: 'center' });
  });
  $tab.querySelectorAll('[data-refo]').forEach(b => b.onclick = () => {
    const c = db.cards.find(x => x.id === b.dataset.refo);
    if (!c) return;
    openReformulate(d, b.closest('.card').querySelector('.refo-slot'), c, res => {
      // Stessa carta (resta il punto del ripasso), testo nuovo. Scritta dall'AI: non conta più come esempio del tuo stile.
      Object.assign(c, { q: res.q, a: res.a, ai: true });
      save();
      tabCards(d, $tab);
      toast('Flashcard riformulata · ↶ per annullare');
    });
  });
  $tab.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    db.cards = db.cards.filter(c => c.id !== b.dataset.del);
    save(); tabCards(d, $tab); updateCardsTabCount(d);
    toast('Flashcard eliminata · ↶ per annullare');
  });
}

/* ---------- Pezzi del PDF che hanno già flashcard (nel PDF accanto alle flashcard) ---------- */
// Ogni carta ha il suo tratto: quello di "Da qui a qui" / testo incollato (range), oppure quello che trovo io
// cercando nel PDF le parole della domanda e della risposta (spot, salvato sulla carta; whole = solo la pagina).
const COV_KEY = 'studio-cov-show';
const covOn = () => { try { return localStorage.getItem(COV_KEY) !== '0'; } catch (e) { return true; } };
const cardZone = c => (c.range && c.range.from && c.range.to ? c.range : (c.spot && c.spot.from ? c.spot : null));
const cardSig = c => { let h = 0; for (const ch of `${c.q}|${c.a}|${c.page || 0}`) h = (h * 31 + ch.charCodeAt(0)) | 0; return String(h); };
let covGroupsNow = [];

function covGroups(d) {
  const m = new Map();
  for (const c of cardsOfDoc(d.id).sort((a, b) => a.createdAt - b.createdAt)) {
    const z = cardZone(c);
    if (!z) continue;
    const k = `${z.from.page}:${z.from.y.toFixed(3)}-${z.to.page}:${z.to.y.toFixed(3)}${z.whole ? 'w' : ''}`;
    if (!m.has(k)) m.set(k, { k, z, cards: [] });
    m.get(k).cards.push(c);
  }
  return [...m.values()].sort((a, b) => a.z.from.page - b.z.from.page || a.z.from.y - b.z.from.y);
}

function drawCoverageOn(d, div) {
  div.querySelectorAll('.cov-layer, .cov-pop').forEach(l => l.remove());
  if (!covOn() || !div.closest('#ref-doc')) return;
  const n = Number(div.dataset.page);
  const gs = covGroupsNow.filter(g => n >= g.z.from.page && n <= g.z.to.page);
  if (!gs.length) return;
  const layer = document.createElement('div');
  layer.className = 'cov-layer';
  let html = '', lastTop = -1, stack = 0;
  for (const g of gs) {
    const a = g.z.from, b = g.z.to;
    const top = n === a.page ? Math.max(0, a.y - 0.012) : 0, bottom = n === b.page ? Math.min(1, b.y + 0.004) : 1;
    html += `<div class="cov-zone${g.z.whole ? ' whole' : ''}" style="top:${top * 100}%;height:${Math.max(0, bottom - top) * 100}%"></div>`;
    if (n === a.page) {
      stack = Math.abs(top - lastTop) < 0.03 ? stack + 1 : 0;
      lastTop = top;
      const nn = g.cards.length;
      html += `<button type="button" class="cov-chip${g.z.whole ? ' whole' : ''}" data-k="${g.k}" style="top:${top * 100}%;right:${4 + stack * 52}px" title="${nn} flashcard ${g.z.whole ? 'in questa pagina (punto preciso non trovato)' : 'su questo pezzo'}: tocca per vederle" aria-label="${nn} flashcard: mostra">🃏 ${nn}${g.z.whole ? ' · pag.' : ''}</button>`;
    }
  }
  layer.innerHTML = html;
  layer.querySelectorAll('.cov-chip').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const g = covGroupsNow.find(x => x.k === b.dataset.k);
    if (g) openCovPop(d, div, g, b);
  });
  div.appendChild(layer);
}

function covDrawAll(d) {
  covGroupsNow = covGroups(d);
  const ref = document.getElementById('ref-doc');
  if (!ref) return;
  ref.querySelectorAll('.pdf-page').forEach(div => drawCoverageOn(d, div));
  const cnt = document.getElementById('cov-count');
  if (cnt) {
    const n = covGroupsNow.reduce((s, g) => s + g.cards.length, 0);
    cnt.textContent = n ? `(${n} flashcard in ${covGroupsNow.length} pezz${covGroupsNow.length === 1 ? 'o' : 'i'})` : '';
  }
}

// Disegno subito quello che so, poi cerco nel PDF il punto delle carte che non lo sanno ancora.
let covBusy = false;
async function covRefresh(d) {
  covDrawAll(d);
  if (covBusy || d.kind !== 'pdf') return;
  const todo = cardsOfDoc(d.id).filter(c => !(c.range && c.range.to) && !(c.spot && c.spot.sig === cardSig(c)));
  if (!todo.length) return;
  covBusy = true;
  try {
    for (const c of todo) {
      let z = null;
      try { z = await locateCardSpot(d, c); } catch (e) { console.error(e); }
      c.spot = z ? { from: z.from, to: z.to, ...(z.whole ? { whole: true } : {}), sig: cardSig(c) } : { sig: cardSig(c) };
    }
    save({ undo: false });
  } finally { covBusy = false; }
  if (document.getElementById('ref-doc')) covDrawAll(d);
}

function openCovPop(d, div, g, chip) {
  div.querySelectorAll('.cov-pop').forEach(p => p.remove());
  const pop = document.createElement('div');
  pop.className = 'cov-pop';
  const top = parseFloat(chip.style.top) / 100;
  if (top > 0.55) pop.style.bottom = (1 - top) * 100 + '%'; else pop.style.top = `calc(${top * 100}% + 26px)`;
  const cut = t => (t.length > 220 ? t.slice(0, 220) + '…' : t);
  pop.innerHTML = `
    <div class="cov-pop-head"><b>🃏 ${g.cards.length} flashcard ${g.z.whole ? `a pag. ${g.z.from.page}` : 'su questo pezzo'}</b><button type="button" class="link cov-x" aria-label="Chiudi">✕</button></div>
    ${g.z.whole ? '<p class="muted small" style="margin:0 0 6px">Non ho trovato il paragrafo preciso: è segnata la pagina.</p>' : ''}
    ${g.cards.map(c => `<div class="cov-card"><div class="fc-q">${esc(c.q)}</div><div class="fc-a">${esc(cut(c.a))}</div>
      <button type="button" class="link" data-covedit="${c.id}">Modifica</button></div>`).join('')}`;
  div.appendChild(pop);
  const close = () => { pop.remove(); document.removeEventListener('pointerdown', out, true); };
  const out = e => { if (!pop.contains(e.target) && !e.target.closest('.cov-chip')) close(); };
  setTimeout(() => document.addEventListener('pointerdown', out, true), 0);
  pop.addEventListener('click', e => e.stopPropagation());
  pop.querySelector('.cov-x').onclick = close;
  pop.querySelectorAll('[data-covedit]').forEach(b => b.onclick = () => {
    close();
    const $tab = document.getElementById('tab');
    tabCards(d, $tab, b.dataset.covedit);
    document.getElementById('card-form').scrollIntoView({ block: 'center' });
  });
}

function updateCardsTabCount(d) {
  const tabA = document.querySelector(`.tabs a[href="#/doc/${d.id}/flashcard"]`);
  if (tabA) tabA.textContent = `Flashcard (${cardsOfDoc(d.id).length})`;
}

function renderDraftImgs(t) {
  const box = document.getElementById('imgs-' + t);
  if (!box || !cardDraft) return;
  box.innerHTML = cardDraft[t].map(id => `<div class="img-chip">
      <img class="card-img" data-img="${imgKey(cardDraft.docId, id)}" alt="">
      <button type="button" class="img-rm" data-rm="${id}" title="Togli immagine">✕</button></div>`).join('');
  hydrateImgs(box);
  box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => {
    cardDraft[t] = cardDraft[t].filter(x => x !== b.dataset.rm);
    renderDraftImgs(t);
  });
}

async function addDraftImage(t, dataUrl) {
  if (!cardDraft) return;
  try {
    const id = await saveCardImage(cardDraft.docId, dataUrl);
    cardDraft[t].push(id);
    renderDraftImgs(t);
  } catch (e) { alert('Non riesco a salvare l\'immagine: ' + e.message); }
}

let cropMode = 'img';   // 'img' = immagine nella carta, 'text' = trascrivo le parole esatte
function startCrop(t, mode) {
  const head = document.getElementById('ref-head');
  if (!refViewer) { toast('Aspetta che il PDF finisca di caricarsi'); return; }
  cropTarget = t;
  cropMode = mode || 'img';
  refViewer.setZoneMode(true);
  if (isTouch()) toast('Tieni premuto un attimo sul PDF, poi trascina il riquadro');
  const what = cropMode === 'text'
    ? 'sul pezzo del PDF che contiene la risposta: la trascrivo con le parole esatte'
    : `sul PDF per mettere l'immagine nella <b>${t === 'q' ? 'domanda' : 'risposta'}</b>`;
  head.innerHTML = `<span class="crop-hint">✂️ Trascina un riquadro ${what}.</span>
    <button type="button" class="link" id="crop-cancel">Annulla ritaglio</button>`;
  document.getElementById('crop-cancel').onclick = stopCrop;
  document.getElementById('ref-doc').scrollIntoView({ block: 'nearest' });
}
function stopCrop() {
  cropTarget = null;
  if (refViewer) refViewer.setZoneMode(false);
  const head = document.getElementById('ref-head');
  if (head) head.textContent = 'Il documento, da tenere sott\'occhio mentre scrivi';
}
async function onRefCrop(canvas, z, page, div) {
  if (!cropTarget || !cardDraft) return;
  const t = cropTarget, mode = cropMode;
  stopCrop();
  cardDraft.page = cardDraft.page || page;
  if (mode === 'img') { await addDraftImage(t, cropThumb(canvas, z, 1600)); return; }

  // Ritaglio di testo: prendo le parole esatte che stanno nel riquadro.
  const head = document.getElementById('ref-head');
  const status = msg => { if (head) head.innerHTML = `<span class="crop-hint">${msg}</span>`; };
  const $a = document.getElementById('a'), $q = document.getElementById('q');
  try {
    let text = textInZone(div, z);
    if (!text) {
      // Pagina scansionata: riconosco il testo solo del pezzo ritagliato.
      status('🔍 Leggo il testo del ritaglio…');
      const words = await ocrCanvas(cropCanvas(canvas, z), s => status('🔍 ' + s));
      text = words.map(w => w.t).join(' ').trim();
    }
    text = text.replace(/\s+([:;,.!?)])/g, '$1').replace(/\(\s+/g, '(');
    if (!text) { toast('Nel riquadro non ho trovato testo'); stopCrop(); return; }
    let answer = text, note = '✓ Testo copiato dal PDF';
    const question = $q ? $q.value.trim() : '';
    if (question && aiReady()) {
      status('✨ Tengo solo la parte che risponde alla domanda, con le parole esatte…');
      try {
        const r = await aiExactAnswer(question, text);
        answer = r.answer;
        note = !r.exact ? '⚠︎ Ho copiato tutto il ritaglio (non sono riuscito a restringerlo senza cambiare parole)'
          : r.found ? '✓ Risposta presa dal PDF con le parole esatte' : '⚠︎ Il ritaglio sembra non rispondere alla domanda: controlla';
      } catch (e) { note = '⚠︎ Testo copiato, ma l\'AI non ha risposto: ' + aiErrorMessage(e); }
    }
    if ($a) {
      $a.value = $a.value.trim() ? $a.value.trim() + '\n' + answer : answer;
      $a.focus();
    }
    toast(note);
  } catch (e) {
    console.error(e);
    toast('Non riesco a leggere il ritaglio: ' + e.message);
  }
  stopCrop();
}

function cropCanvas(canvas, z) {
  const sx = z.x * canvas.width, sy = z.y * canvas.height, sw = z.w * canvas.width, sh = z.h * canvas.height;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw)); c.height = Math.max(1, Math.round(sh));
  c.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

/* ---------- ✨ Genera flashcard con AI ---------- */
let aiDraft = null; // { docId, cards: [{q,a,page,keep}] }
function aiPanelHtml(d) {
  const pages = d.kind === 'pdf' ? (d.pages || 1) : 0;
  const m = pages ? aiPick.mode : 'pages';
  return `
    <details class="card ai-panel" id="ai-panel" ${aiDraft && aiDraft.docId === d.id ? 'open' : ''}>
      <summary><b>✨ Genera flashcard con AI</b></summary>
      ${aiReady() ? `
        <p class="muted small">Claude legge il pezzo che scegli e scrive le flashcard coprendo <b>tutte</b> le informazioni, imitando lo stile delle carte che hai scritto tu. Prima di aggiungerle le controlli una per una.</p>
        ${pages ? `<div class="seg ai-mode" role="group" aria-label="Cosa usare">
          <button type="button" data-m="pages">Per pagine</button>
          <button type="button" data-m="range">Da qui a qui</button>
          <button type="button" data-m="paste">Incolla testo</button>
        </div>` : ''}
        <div class="row" id="ai-pages" ${m === 'pages' ? '' : 'hidden'}>
          ${pages ? `<label class="inline">Pagine da <input type="number" id="ai-from" min="1" max="${pages}" value="1"></label>
          <label class="inline">a <input type="number" id="ai-to" min="1" max="${pages}" value="${Math.min(pages, 10)}"></label>
          <span class="muted small">di ${pages}</span>` : ''}
        </div>
        ${pages ? `<div id="ai-range" class="ai-range" ${m === 'range' ? '' : 'hidden'}>
          <p class="small" id="ai-range-txt"></p>
          <div class="row"><button type="button" id="ai-mark">📍 Segna sul PDF</button><button type="button" class="link" id="ai-range-clear" hidden>Cancella i segni</button></div>
        </div>
        <div id="ai-paste" ${m === 'paste' ? '' : 'hidden'}>
          <textarea id="ai-paste-txt" class="big" placeholder="Incolla qui il testo copiato dal PDF (o da dove vuoi)…"></textarea>
        </div>` : ''}
        <div class="row" style="margin-top:8px"><button type="button" class="primary" id="ai-go">✨ Genera</button></div>
        <p class="muted small" id="ai-status"></p>
        <div id="ai-results"></div>`
      : `<p class="small">Per usare l'AI collega Claude (il tuo piano tramite il ponte sul Mac, oppure una chiave API). <a href="#/impostazioni">Scegli in ⚙︎ Impostazioni →</a></p>`}
    </details>`;
}

// Cosa usare per le flashcard AI (ricordo la scelta finché l'app resta aperta):
// per pagine, "da qui a qui" (due tocchi sul PDF accanto) o testo incollato.
const aiPick = { mode: 'pages', range: null, marking: null };
const rangeOverlaps = (a, b) => {
  const before = (p, q) => p.page < q.page || (p.page === q.page && p.y <= q.y);
  return before(a.from, b.to) && before(b.from, a.to);
};
const rangeLabel = r => r.from.page === r.to.page ? `pag. ${r.from.page}` : `pag. ${r.from.page}–${r.to.page}`;
const cardsInRange = (d, r) => db.cards.filter(c => c.docId === d.id && (c.range ? rangeOverlaps(c.range, r) : (c.page && c.page >= r.from.page && c.page <= r.to.page)));

function refreshRangeUi(d) {
  const txt = document.getElementById('ai-range-txt');
  if (!txt) return;
  const r = aiPick.range && aiPick.range.docId === d.id ? aiPick.range : null;
  const mk = document.getElementById('ai-mark'), clr = document.getElementById('ai-range-clear');
  if (aiPick.marking === 'from') txt.innerHTML = '📍 Tocca nel PDF ' + (matchMedia('(min-width: 900px)').matches ? 'qui accanto' : 'qui sopra') + ' il punto dove <b>inizia</b> il pezzo.';
  else if (aiPick.marking === 'to') txt.innerHTML = `▶ Inizio a pag. ${r.from.page}. Ora scorri e tocca dove <b>finisce</b> (anche su un'altra pagina).`;
  else if (r && r.to) {
    const n = cardsInRange(d, r).length;
    txt.innerHTML = `Tratto scelto: <b>${rangeLabel(r)}</b>, colorato nel PDF. Premi <b>✨ Genera</b>.${n ? ` <span class="muted">(In questo tratto ci sono già ${n} flashcard.)</span>` : ''}`;
  } else txt.innerHTML = 'Segna sul PDF dove inizia e dove finisce il pezzo: Claude legge solo quel testo, anche se comincia a metà pagina o passa alla pagina dopo.';
  if (mk) mk.textContent = aiPick.marking ? 'Annulla' : (r && r.to ? '📍 Segna di nuovo' : '📍 Segna sul PDF');
  if (clr) clr.hidden = !(r && r.from) || !!aiPick.marking;
  const ref = document.getElementById('ref-doc');
  if (ref) { ref.classList.toggle('marking', !!aiPick.marking); drawPdfRange(ref, r); }
  const head = document.getElementById('ref-head');
  if (head && !cropTarget) head.innerHTML = aiPick.marking ? `<span class="crop-hint">${aiPick.marking === 'from' ? '📍 Tocca dove inizia il pezzo' : '■ Tocca dove finisce il pezzo'}</span>` : 'Il documento, da tenere sott\'occhio mentre scrivi';
}

// Tocco sul PDF accanto mentre segno inizio/fine.
function onRefMarkClick(d, e) {
  if (!aiPick.marking) return;
  const page = e.target.closest('.pdf-page');
  if (!page) return;
  e.preventDefault(); e.stopPropagation();
  const box = page.getBoundingClientRect();
  const pt = { page: Number(page.dataset.page), y: Math.max(0, Math.min(1, (e.clientY - box.top) / box.height)) };
  if (aiPick.marking === 'from') {
    aiPick.range = { docId: d.id, from: pt, to: null };
    aiPick.marking = 'to';
  } else {
    let a = aiPick.range.from, b = pt;
    if (b.page < a.page || (b.page === a.page && b.y < a.y)) [a, b] = [b, a];
    aiPick.range = { docId: d.id, from: a, to: b };
    aiPick.marking = null;
  }
  refreshRangeUi(d);
}

function wireAiPanel(d, $tab) {
  const go = document.getElementById('ai-go');
  if (!go) return;
  renderAiResults(d, $tab);
  if (d.kind === 'pdf') {
    if (aiPick.range && aiPick.range.docId !== d.id) { aiPick.range = null; aiPick.marking = null; }
    const panel = document.getElementById('ai-panel');
    const showMode = () => {
      panel.querySelectorAll('.ai-mode button').forEach(b => b.classList.toggle('on', b.dataset.m === aiPick.mode));
      document.getElementById('ai-pages').hidden = aiPick.mode !== 'pages';
      document.getElementById('ai-range').hidden = aiPick.mode !== 'range';
      document.getElementById('ai-paste').hidden = aiPick.mode !== 'paste';
      if (aiPick.mode !== 'range') aiPick.marking = null;
      refreshRangeUi(d);
    };
    panel.querySelectorAll('.ai-mode button').forEach(b => b.onclick = () => {
      aiPick.mode = b.dataset.m;
      // Appena scegli "Da qui a qui" (e non hai ancora un tratto) parto subito col primo tocco.
      if (aiPick.mode === 'range' && !(aiPick.range && aiPick.range.to)) { aiPick.marking = 'from'; if (cropTarget) stopCrop(); }
      showMode();
    });
    document.getElementById('ai-mark').onclick = () => {
      aiPick.marking = aiPick.marking ? null : 'from';
      if (aiPick.marking && cropTarget) stopCrop();
      refreshRangeUi(d);
      if (aiPick.marking) document.getElementById('ref-doc')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    document.getElementById('ai-range-clear').onclick = () => { aiPick.range = null; aiPick.marking = null; refreshRangeUi(d); };
    const ref = document.getElementById('ref-doc');
    if (ref && !ref.dataset.markWired) {
      ref.dataset.markWired = '1';
      ref.addEventListener('click', e => onRefMarkClick(d, e), true);
      // Le pagine si disegnano man mano che scorri: rimetto il tratto colorato su quelle nuove.
      new MutationObserver(() => { if (aiPick.range && aiPick.range.docId === d.id && !ref.querySelector('.range-layer')) drawPdfRange(ref, aiPick.range); })
        .observe(ref, { childList: true });
    }
    showMode();
  }
  go.onclick = async () => {
    const $st = document.getElementById('ai-status');
    let from = 1, to = 1, part = null;
    if (d.kind === 'pdf' && aiPick.mode === 'range') {
      const r = aiPick.range && aiPick.range.docId === d.id ? aiPick.range : null;
      if (!r || !r.to) { $st.textContent = 'Prima segna sul PDF dove inizia e dove finisce il pezzo (📍).'; return; }
      if (r.to.page - r.from.page + 1 > 40) { $st.textContent = 'Massimo 40 pagine alla volta: scegli un tratto più corto.'; return; }
      const old = cardsInRange(d, r);
      if (old.length && !confirm(`In questo tratto ci sono già ${old.length} flashcard.\n\nOK = ne preparo altre, senza ripetere quelle che hai\nAnnulla = lascio stare`)) return;
      from = r.from.page; to = r.to.page;
      // Il tocco cade a metà della riga: tengo anche la riga toccata (all'inizio guardo un po' più su).
      part = { fromY: Math.max(0, r.from.y - 0.012), toY: r.to.y + 0.004, label: 'il tratto ' + rangeLabel(r) + ' segnato dallo studente', range: { from: r.from, to: r.to }, existing: old };
    } else if (d.kind === 'pdf' && aiPick.mode === 'paste') {
      const text = document.getElementById('ai-paste-txt').value.replace(/-\n(?=\p{Ll})/gu, '').trim();
      if (text.length < 20) { $st.textContent = 'Incolla prima il testo (almeno una frase).'; return; }
      // Pagina da cui viene il testo incollato: la cerco nel PDF (prima frase, senza accenti e a capo).
      let page = 0;
      if (refViewer) {
        try {
          const texts = await pageTexts(refViewer), probe = fold(text.replace(/\s+/g, ' ')).slice(0, 40);
          page = texts.findIndex(t => t.replace(/\s+/g, ' ').includes(probe)) + 1;
        } catch (e) { /* ok: senza pagina */ }
      }
      // Dove sta esattamente nel PDF (così le carte sanno il loro tratto, come con "Da qui a qui").
      let loc = null;
      try { loc = await locateExactText(d, text, page); } catch (e) { /* ok */ }
      if (loc) page = loc.from.page;
      part = { text, label: 'testo incollato dallo studente', page, existing: loc ? cardsInRange(d, loc) : cardsOfDoc(d.id), ...(loc ? { range: loc } : {}) };
    } else if (d.kind === 'pdf') {
      from = Math.max(1, Number(document.getElementById('ai-from').value) || 1);
      to = Math.min(d.pages || from, Math.max(from, Number(document.getElementById('ai-to').value) || from));
      if (to - from + 1 > 40) { $st.textContent = 'Massimo 40 pagine alla volta: dividi in più parti.'; return; }
    }
    go.disabled = true;
    try {
      const cards = await aiGenerateCards(d, from, to, s => { const el = document.getElementById('ai-status'); if (el) el.textContent = s; }, part);
      aiDraft = { docId: d.id, cards: cards.map(c => ({ ...c, keep: true })) };
      const el = document.getElementById('ai-status');
      if (el) el.textContent = `✓ ${cards.length} flashcard proposte. Togli la spunta a quelle che non vuoi, correggi se serve, poi aggiungile.`;
      renderAiResults(d, $tab);
    } catch (e) {
      console.error(e);
      const el = document.getElementById('ai-status');
      if (el) el.textContent = '✗ ' + aiErrorMessage(e);
    }
    go.disabled = false;
  };
}

// Riquadro "✨ Riformula" sotto una flashcard: chiedi cosa cambiare (facoltativo), vedi la proposta, poi tieni / riprova / lascia.
function openReformulate(d, slot, card, onAccept) {
  if (!slot) return;
  if (slot.firstChild) { slot.innerHTML = ''; return; } // secondo tocco: chiude
  let wish = '';
  const ask = () => {
    slot.innerHTML = `<div class="refo">
        <input type="text" class="refo-wish" placeholder="Cosa cambiare? (facoltativo: più breve, domanda più precisa…)" value="${esc(wish)}" enterkeyhint="go">
        <div class="row"><button type="button" class="primary refo-go">✨ Riformula</button><button type="button" class="link refo-x">Annulla</button></div>
        <p class="muted small refo-st"></p>
      </div>`;
    const inp = slot.querySelector('.refo-wish');
    slot.querySelector('.refo-x').onclick = () => { slot.innerHTML = ''; };
    slot.querySelector('.refo-go').onclick = run;
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); run(); } };
    if (!isTouch()) inp.focus();
  };
  const run = async () => {
    wish = slot.querySelector('.refo-wish').value;
    const st = slot.querySelector('.refo-st'), go = slot.querySelector('.refo-go');
    go.disabled = true;
    try {
      const res = await aiReformulateCard(d, card, wish, t => { st.textContent = t; });
      if (!document.body.contains(slot)) return;
      slot.innerHTML = `<div class="refo">
          <div class="muted small">Nuova versione:</div>
          <div class="fc-q">${esc(res.q)}</div>
          <div class="fc-a">${esc(res.a)}</div>
          <div class="row" style="margin-top:8px">
            <button type="button" class="primary refo-ok">✓ Tieni questa</button>
            <button type="button" class="refo-again">↻ Riprova</button>
            <button type="button" class="link refo-x">Lascia com'era</button>
          </div>
        </div>`;
      slot.querySelector('.refo-ok').onclick = () => onAccept(res);
      slot.querySelector('.refo-again').onclick = ask;
      slot.querySelector('.refo-x').onclick = () => { slot.innerHTML = ''; };
    } catch (e) {
      if (!document.body.contains(slot)) return;
      go.disabled = false;
      st.textContent = '✗ ' + aiErrorMessage(e);
    }
  };
  ask();
}

function renderAiResults(d, $tab) {
  const box = document.getElementById('ai-results');
  if (!box) return;
  if (!aiDraft || aiDraft.docId !== d.id || !aiDraft.cards.length) { box.innerHTML = ''; return; }
  const n = aiDraft.cards.filter(c => c.keep).length;
  box.innerHTML = `
    ${aiDraft.cards.map((c, i) => `
      <div class="ai-card ${c.keep ? '' : 'off'}">
        <label class="ai-check"><input type="checkbox" data-keep="${i}" ${c.keep ? 'checked' : ''}></label>
        <div class="grow">
          <textarea class="ai-q" data-q="${i}" rows="2">${esc(c.q)}</textarea>
          <textarea class="ai-a" data-a="${i}" rows="3">${esc(c.a)}</textarea>
          <div class="row ai-card-foot">${c.page ? `<span class="fc-meta">p. ${c.page}</span>` : ''}<button type="button" class="link" data-refod="${i}">✨ Riformula</button></div>
          <div class="refo-slot"></div>
        </div>
      </div>`).join('')}
    <div class="row" style="margin-top:12px">
      <button type="button" class="primary" id="ai-add">Aggiungi ${n} flashcard</button>
      <button type="button" class="link" id="ai-discard">Scarta tutte</button>
    </div>`;
  box.querySelectorAll('[data-keep]').forEach(cb => cb.onchange = () => {
    aiDraft.cards[cb.dataset.keep].keep = cb.checked;
    renderAiResults(d, $tab);
  });
  box.querySelectorAll('[data-q]').forEach(t => t.oninput = () => { aiDraft.cards[t.dataset.q].q = t.value; });
  box.querySelectorAll('[data-a]').forEach(t => t.oninput = () => { aiDraft.cards[t.dataset.a].a = t.value; });
  box.querySelectorAll('[data-refod]').forEach(b => b.onclick = () => {
    const i = +b.dataset.refod, c = aiDraft.cards[i];
    openReformulate(d, b.closest('.grow').querySelector('.refo-slot'), c, res => {
      Object.assign(c, { q: res.q, a: res.a, keep: true });
      renderAiResults(d, $tab);
    });
  });
  document.getElementById('ai-discard').onclick = () => { aiDraft = null; renderAiResults(d, $tab); document.getElementById('ai-status').textContent = ''; };
  document.getElementById('ai-add').onclick = () => {
    const chosen = aiDraft.cards.filter(c => c.keep && c.q.trim() && c.a.trim());
    if (!chosen.length) return;
    const now = Date.now();
    chosen.forEach((c, i) => db.cards.push({
      id: uid(), docId: d.id, q: c.q.trim(), a: c.a.trim(), qImgs: [], aImgs: [], page: c.page || null, ai: true,
      ...(c.range ? { range: c.range } : {}),
      created: todayStr(), createdAt: now + i, step: 0, due: todayStr(), history: []
    }));
    aiDraft = null;
    save();
    updateCardsTabCount(d);
    tabCards(d, $tab);
    toast(`${chosen.length} flashcard aggiunte · ↶ per annullare`);
  };
}

/* ---------- Impostazioni ---------- */
// Tema: Automatico (come il Mac) / Chiaro / Scuro. La logica è in theme.js.
function themeCardHtml() {
  const m = themeMode(), sys = systemDark() ? 'scuro' : 'chiaro';
  const dev = /iPhone|iPad|Android/.test(navigator.userAgent) ? 'telefono' : 'Mac';
  const b = (v, t) => `<button type="button" data-theme-set="${v}" class="${m === v ? 'on' : ''}" aria-pressed="${m === v}">${t}</button>`;
  const note = m === 'auto'
    ? `Segue il ${dev}: ora è <b>${sys}</b>.`
    : `Scelto a mano: quando il ${dev} cambia tema da solo (es. la sera) torna Automatico.`;
  return `<h2 style="margin-top:0">🌓 Tema</h2>
    <div class="seg theme-pick" role="group" aria-label="Tema">${b('auto', '🖥️ Automatico')}${b('light', '☀️ Chiaro')}${b('dark', '🌙 Scuro')}</div>
    <p class="muted small" style="margin-bottom:0">${note} La scelta vale anche sugli altri dispositivi.</p>`;
}
function wireThemeCard() {
  document.querySelectorAll('[data-theme-set]').forEach(btn => btn.onclick = () => {
    themeSet(btn.dataset.themeSet);
    refreshThemeCard();
  });
}
function refreshThemeCard() {
  const c = document.getElementById('theme-card');
  if (c) { c.innerHTML = themeCardHtml(); wireThemeCard(); }
}
function viewSettings() {
  const key = aiKey(), mode = aiMode();
  $app.innerHTML = `
    <a href="#/" class="small">← Home</a>
    <h1>⚙︎ Impostazioni</h1>
    <p><a href="#/backup">💾 Backup (salva o ripristina tutti i dati) →</a></p>
    <div class="card" id="theme-card">${themeCardHtml()}</div>
    ${typeof syncCardHtml === 'function' ? syncCardHtml() : ''}
    ${typeof pomoSettingsHtml === 'function' ? pomoSettingsHtml() : ''}
    <div class="card">
      <h2 style="margin-top:0">Intelligenza artificiale (Claude)</h2>
      <p class="small">Serve per <b>✨ Genera con AI</b>, il <b>ritaglio della risposta</b>, i <b>SUM</b> dei capitoli e la <b>chat</b>. Scegli come collegare Claude:</p>
      <label class="inline"><input type="radio" name="ai-mode" value="ponte" ${mode === 'ponte' ? 'checked' : ''}> <b>Il mio piano</b> (ponte sul Mac, niente costi in più)</label><br>
      <label class="inline"><input type="radio" name="ai-mode" value="api" ${mode === 'api' ? 'checked' : ''}> <b>Chiave API</b> (si paga a consumo)</label>
      ${mode === 'ponte' ? `
      <p class="small" style="margin-top:12px">Le richieste passano dal Mac, che le gira a Claude Code col tuo abbonamento. Sul Mac fai doppio clic su <b>Avvia Studio.command</b> (o <b>Avvia Studio (Wi-Fi).command</b> per usarlo anche dal telefono) e apri lo Studio da lì. Tutti i passi sono in <b>PONTE.md</b>.</p>
      <p class="muted small">Funziona solo mentre il Mac è acceso col ponte avviato. Dal sito online (Netlify) il ponte non si raggiunge: apri lo Studio dall'indirizzo del Mac.</p>
      ${ponteLocal() ? '' : `<label for="pc">Codice del ponte (lo trovi nella finestra del Terminale sul Mac)</label>
      <input type="text" id="pc" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="es. 4f2a-9c1e-07bd" value="${esc(ponteCode())}">`}
      <div class="row" style="margin-top:10px">
        ${ponteLocal() ? '' : '<button class="primary" id="pc-save">Salva codice</button>'}
        <button id="k-test">Prova il ponte</button>
        <span class="muted small" id="k-status"></span>
      </div>` : `
      <p class="small" style="margin-top:12px">Ti serve una chiave API di Anthropic: la crei su <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a> (serve un account con un po' di credito).</p>
      <p class="muted small">Costo indicativo: generare le flashcard di 10 pagine costa circa 10–20 centesimi; un ritaglio meno di 1 centesimo.
        La chiave resta salvata <b>solo in questo browser</b> e non finisce nei backup.</p>
      <label for="k">Chiave API</label>
      <input type="password" id="k" autocomplete="off" placeholder="${key ? '•••••••• (salvata)' : 'sk-ant-…'}">
      <div class="row" style="margin-top:10px">
        <button class="primary" id="k-save">Salva chiave</button>
        ${key ? '<button id="k-test">Prova la connessione</button><button class="link danger" id="k-del">Rimuovi chiave</button>' : ''}
        <span class="muted small" id="k-status">${key ? '✓ Chiave salvata' : ''}</span>
      </div>`}
    </div>
    <div class="card">
      <h2 style="margin-top:0">Il tuo stile di flashcard</h2>
      <p class="muted small">L'AI impara dalle flashcard che scrivi tu nell'app. Qui puoi aggiungere esempi o regole in più (per esempio incollate dalle tue flashcard di Notion).</p>
      <textarea id="style" class="big" placeholder="Esempio:&#10;DOMANDA: Cos'è il patrimonio netto?&#10;RISPOSTA: È la differenza tra attività e passività.">${esc(aiStyleNotes())}</textarea>
      <div class="row" style="margin-top:10px"><button class="primary" id="style-save">Salva</button><span class="muted small" id="style-status"></span></div>
    </div>`;
  wireThemeCard();
  if (typeof wireSyncCard === 'function') wireSyncCard();
  if (typeof wirePomoSettings === 'function') wirePomoSettings();
  const $ks = document.getElementById('k-status');
  document.querySelectorAll('input[name="ai-mode"]').forEach(r => r.onchange = () => {
    try { localStorage.setItem(AI_MODE, r.value); } catch (e) { /* ok */ }
    viewSettings();
  });
  const pcs = document.getElementById('pc-save');
  if (pcs) pcs.onclick = () => {
    try { localStorage.setItem(PONTE_CODE, document.getElementById('pc').value.trim().toLowerCase()); } catch (e) { $ks.textContent = '✗ ' + e.message; return; }
    $ks.textContent = '✓ Codice salvato';
  };
  const ksave = document.getElementById('k-save');
  if (ksave) ksave.onclick = () => {
    const v = document.getElementById('k').value.trim();
    if (!v) { $ks.textContent = 'Incolla prima la chiave'; return; }
    try { localStorage.setItem(AI_KEY, v); } catch (e) { $ks.textContent = '✗ ' + e.message; return; }
    viewSettings();
    toast('Chiave salvata');
  };
  const t = document.getElementById('k-test');
  if (t) t.onclick = async () => {
    $ks.textContent = 'Provo…';
    try { $ks.textContent = (await aiTestKey()) ? '✓ Funziona!' : '⚠︎ Risposta inattesa'; }
    catch (e) { $ks.textContent = '✗ ' + aiErrorMessage(e); }
  };
  const del = document.getElementById('k-del');
  if (del) del.onclick = () => { try { localStorage.removeItem(AI_KEY); } catch (e) { /* ok */ } viewSettings(); };
  document.getElementById('style-save').onclick = () => {
    try { localStorage.setItem(AI_STYLE, document.getElementById('style').value); document.getElementById('style-status').textContent = '✓ Salvato'; }
    catch (e) { document.getElementById('style-status').textContent = '✗ ' + e.message; }
  };
}

/* ---------- Ripasso (ripetizione spaziata) ---------- */
let reviewKeys = null; // scorciatoie da tastiera attive solo durante il ripasso
document.addEventListener('keydown', e => {
  if (!reviewKeys || document.getElementById('modal')) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (reviewKeys(e.key)) e.preventDefault();
});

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
      reviewKeys = null;
      $app.innerHTML = `
        <a href="${back}" class="small">← Indietro</a>
        <div class="empty">
          <div style="font-size:48px">🎉</div>
          <h1>${total ? 'Ripasso finito!' : 'Niente da ripassare oggi'}</h1>
          ${total ? `<p>${correct} risposte giuste su ${done} tentativi.</p>` : ''}
          <div class="row" style="justify-content:center">
            <a class="btn primary" href="#/">Torna alla home</a>
            <a class="btn" href="#/calendario">📅 Prossimi ripassi</a>
          </div>
        </div>`;
      return;
    }
    const c = queue[0];
    const d = doc(c.docId);
    const pct = total ? Math.round((total - queue.length) / total * 100) : 0;
    $app.innerHTML = `
      <div class="review">
        <div class="row" style="justify-content:space-between">
          <a href="${back}" class="small">← Esci</a>
          <span class="muted small">restano ${queue.length}</span>
        </div>
        <div class="progress"><div style="width:${pct}%"></div></div>
        <div class="review-card card" id="rcard">
          <div class="review-meta">
            <span>${d ? esc(subject(d.subjectId).name + ' › ' + d.title) : ''}</span>
            <span>fase ${Math.min(c.step + 1, 5)}/5</span>
          </div>
          <div class="side-label">Domanda</div>
          <div class="q">${esc(c.q)}</div>${d ? imgsHtml(d.id, c.qImgs) : ''}
          <div class="answer hidden" id="ans">
            <div class="side-label">Risposta</div>
            <div class="a">${esc(c.a)}</div>${d ? imgsHtml(d.id, c.aImgs) : ''}
          </div>
        </div>
        <button class="primary big-btn" id="reveal">Mostra risposta <span class="kbd">Spazio</span></button>
        <div class="review-actions hidden" id="actions">
          <button class="no" id="no">✗ Non la sapevo <span class="kbd">1</span></button>
          <button class="yes" id="yes">✓ La sapevo <span class="kbd">2</span></button>
        </div>
        ${d ? `<div class="row" style="justify-content:center;margin-top:16px">
          <button type="button" class="link" id="open-doc">📄 Apri nel documento${d.kind === 'pdf' && c.page ? ` (p. ${c.page})` : ''}</button>
        </div>` : ''}
      </div>`;
    hydrateImgs($app);
    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      document.getElementById('ans').classList.remove('hidden');
      document.getElementById('reveal').classList.add('hidden');
      document.getElementById('actions').classList.remove('hidden');
    };
    document.getElementById('reveal').onclick = reveal;
    document.getElementById('rcard').onclick = e => { if (!e.target.closest('img')) reveal(); };
    document.getElementById('yes').onclick = () => answer(c, true);
    document.getElementById('no').onclick = () => answer(c, false);
    const od = document.getElementById('open-doc');
    if (od) od.onclick = () => openDocModal(d, c.page);
    reviewKeys = key => {
      if (key === ' ' || key === 'Enter') { reveal(); return true; }
      if (!revealed) return false;
      if (key === '1' || key === 'ArrowLeft') { answer(c, false); return true; }
      if (key === '2' || key === 'ArrowRight') { answer(c, true); return true; }
      return false;
    };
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

/* ---------- Calendario dei ripassi ---------- */
function viewCalendar() {
  const today = todayStr();
  const DAYS = 30;
  const byDay = {};           // data -> { totale, perMateria: {id: n} }
  let later = 0, completed = 0;
  for (const c of db.cards) {
    if (!c.due) { completed++; continue; }
    const day = c.due < today ? today : c.due;
    if (day > addDays(today, DAYS - 1)) { later++; continue; }
    const d = doc(c.docId);
    const sid = d ? d.subjectId : '?';
    const e = byDay[day] || (byDay[day] = { n: 0, subj: {} });
    e.n++; e.subj[sid] = (e.subj[sid] || 0) + 1;
  }
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, i));
  const count = d => (byDay[d] ? byDay[d].n : 0);
  const week = days.slice(0, 7).reduce((s, d) => s + count(d), 0);
  const chartDays = days.slice(0, 14);
  const max = Math.max(1, ...chartDays.map(count));
  const dayName = str => {
    const [y, m, dd] = str.split('-').map(Number);
    return new Date(y, m - 1, dd).toLocaleDateString('it-IT', { weekday: 'short' }).replace('.', '');
  };
  const longDate = str => {
    if (str === today) return 'Oggi';
    if (str === addDays(today, 1)) return 'Domani';
    const [y, m, dd] = str.split('-').map(Number);
    const s = new Date(y, m - 1, dd).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const rows = days.filter(d => count(d));
  $app.innerHTML = `
    <a href="#/" class="small">← Home</a>
    <h1>📅 Calendario ripassi</h1>
    <div class="stats">
      <div class="card stat"><div class="stat-n">${count(today)}</div><div class="muted small">oggi</div></div>
      <div class="card stat"><div class="stat-n">${count(addDays(today, 1))}</div><div class="muted small">domani</div></div>
      <div class="card stat"><div class="stat-n">${week}</div><div class="muted small">nei prossimi 7 giorni</div></div>
    </div>
    <div class="card">
      <div class="muted small" style="margin-bottom:8px">Prossime 2 settimane</div>
      <div class="bars">${chartDays.map(d => `
        <div class="bar-col" title="${longDate(d)}: ${count(d)} carte">
          <div class="bar-n">${count(d) || ''}</div>
          <div class="bar" style="height:${Math.round(count(d) / max * 100)}%"></div>
          <div class="bar-l ${d === today ? 'today-l' : ''}">${d === today ? 'oggi' : dayName(d)}</div>
        </div>`).join('')}
      </div>
    </div>
    <h2>Giorno per giorno</h2>
    ${rows.length ? rows.map(d => `
      <div class="card cal-row">
        <div><b>${longDate(d)}</b>
          <div class="row" style="margin-top:6px">${Object.entries(byDay[d].subj).map(([sid, n]) =>
            `<span class="chip">${esc(subject(sid) ? subject(sid).name : 'Senza materia')} · ${n}</span>`).join('')}</div>
        </div>
        <span class="badge big-badge">${count(d)}</span>
      </div>`).join('') : `<div class="empty">Nessun ripasso in programma. Scrivi qualche flashcard!</div>`}
    <p class="muted small">${later ? `${later} carte più avanti di un mese · ` : ''}${completed} carte completate (tutte e 5 le fasi).</p>`;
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

/* ---------- Chat con Claude mentre studi (pulsante 💬 in basso a destra) ---------- */

// Markdown essenziale per le risposte: grassetto, elenchi, paragrafi.
function mdLite(text) {
  const lines = esc(text).split('\n');
  let html = '', list = null;
  const inline = s => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const l of lines) {
    const ul = l.match(/^\s*[-•*]\s+(.*)/), ol = l.match(/^\s*\d+[.)]\s+(.*)/), hd = l.match(/^#{1,4}\s+(.*)/);
    if (ul || ol) {
      const t = ul ? 'ul' : 'ol';
      if (list !== t) { close(); html += `<${t}>`; list = t; }
      html += `<li>${inline((ul || ol)[1])}</li>`;
    } else if (hd) { close(); html += `<p><b>${inline(hd[1])}</b></p>`; }
    else if (l.trim()) { close(); html += `<p>${inline(l)}</p>`; }
    else close();
  }
  close();
  return html;
}

function mountChat(d) {
  const wrap = document.createElement('div');
  wrap.className = 'chat';
  wrap.innerHTML = `
    <button type="button" class="chat-fab" aria-label="Chiedi a Claude" title="Chiedi a Claude su questo documento">💬 <span>Chiedi a Claude</span></button>
    <section class="chat-panel hidden" aria-label="Chat con Claude">
      <div class="chat-head">
        <div><b>Chiedi a Claude</b><div class="muted small chat-sub">Conosce tutto "${esc(d.title)}"</div></div>
        <div class="row" style="gap:2px">
          <button type="button" class="link chat-clear" title="Cancella la conversazione">🗑</button>
          <button type="button" class="link chat-max-btn" aria-label="Ingrandisci la chat" title="Ingrandisci (o doppio clic sulla barra)">⤢</button>
          <button type="button" class="link chat-close" aria-label="Chiudi la chat">✕</button>
        </div>
      </div>
      <span class="chat-grip nw" aria-hidden="true"></span><span class="chat-grip ne" aria-hidden="true"></span>
      <span class="chat-grip sw" aria-hidden="true"></span><span class="chat-grip se" aria-hidden="true"></span>
      <div class="chat-log" aria-live="polite"></div>
      <form class="chat-form">
        <textarea rows="1" placeholder="Fai una domanda…" enterkeyhint="send"></textarea>
        <button class="primary" aria-label="Invia">↑</button>
      </form>
    </section>`;
  $app.appendChild(wrap);
  const fab = wrap.querySelector('.chat-fab'), panel = wrap.querySelector('.chat-panel');
  const log = wrap.querySelector('.chat-log'), form = wrap.querySelector('.chat-form'), input = form.querySelector('textarea');
  let busy = false, frameApply = null;

  const scrollDown = () => { log.scrollTop = log.scrollHeight; };
  const bubble = m => `<div class="chat-msg ${m.role}">${m.role === 'assistant' ? mdLite(m.text) : esc(m.text).replace(/\n/g, '<br>')}</div>`;
  function render() {
    const msgs = d.chat || [];
    log.innerHTML = msgs.length ? msgs.map(bubble).join('') : `<div class="chat-empty">
        <p>Chiedimi qualsiasi cosa su questo documento: una spiegazione, un esempio, la differenza tra due concetti, un collegamento tra capitoli.</p>
        <p class="muted small">Puoi anche selezionare una frase nel testo e toccare "💬 Chiedi a Claude".</p>
        ${aiReady() ? '' : '<p class="small">Per usare la chat collega Claude: <a href="#/impostazioni">scegli in ⚙︎ Impostazioni</a>.</p>'}</div>`;
    scrollDown();
  }
  function setOpen(on, text) {
    panel.classList.toggle('hidden', !on);
    fab.classList.toggle('hidden', on);
    try { localStorage.setItem(CHAT_OPEN, on ? '1' : '0'); } catch (e) { /* ok */ }
    if (on) {
      if (frameApply) frameApply();
      render();
      if (text != null) { input.value = text; autoGrow(); }
      if (text != null || lastPointer === 'mouse') setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 30);
    }
    // La chat è una tendina sopra al documento: il PDF non si muove, resti dove sei.
  }
  const autoGrow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; };
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  fab.onclick = () => setOpen(true);
  wrap.querySelector('.chat-close').onclick = () => setOpen(false);
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); fab.focus(); } });
  wrap.querySelector('.chat-clear').onclick = () => {
    if (!(d.chat || []).length || busy) return;
    if (!confirm('Cancello la conversazione con Claude su questo documento?')) return;
    d.chat = []; save({ undo: false }); render();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q || busy) return;
    if (!aiReady()) { render(); return; }
    busy = true;
    d.chat = d.chat || [];
    d.chat.push({ role: 'user', text: q, at: Date.now() });
    save({ undo: false });
    input.value = ''; autoGrow();
    render();
    log.insertAdjacentHTML('beforeend', '<div class="chat-msg assistant pending"><span class="chat-status">Claude sta pensando…</span></div>');
    const out = log.lastElementChild;
    scrollDown();
    const page = currentReading && currentReading.viewer ? currentReading.viewer.currentPage() : null;
    try {
      const text = await aiChat(d, d.chat, { page }, t => { out.classList.remove('pending'); out.innerHTML = mdLite(t); scrollDown(); },
        s => { const st = out.querySelector('.chat-status'); if (st) st.textContent = s; });
      d.chat.push({ role: 'assistant', text, at: Date.now() });
      save({ undo: false });
    } catch (err) {
      console.error(err);
      // Tolgo la domanda senza risposta e la rimetto nel campo, così puoi riprovare.
      d.chat.pop(); save({ undo: false });
      if (wrap.isConnected) {
        render();
        input.value = q; autoGrow();
        log.insertAdjacentHTML('beforeend', `<div class="chat-msg error">Non sono riuscito a rispondere: ${esc(aiErrorMessage(err))}</div>`);
        scrollDown();
      }
    } finally { busy = false; }
  };
  frameApply = wireChatFrame(panel, scrollDown);
  chatUi = { d, open: text => setOpen(true, text) };
  // Sul Mac la chat resta aperta se l'avevi lasciata aperta; sul telefono parte chiusa (coprirebbe il documento).
  let wasOpen = false; try { wasOpen = localStorage.getItem(CHAT_OPEN) === '1' && matchMedia('(min-width: 701px)').matches; } catch (e) { /* ok */ }
  setOpen(wasOpen);
}

/* Chat spostabile e ridimensionabile: si trascina dalla barra in alto, si allarga dagli angoli,
   ⤢ (o doppio clic sulla barra) la mette quasi a tutto schermo. Posizione e misura restano
   su questo dispositivo, separate per schermo stretto (telefono) e largo (Mac). */
function wireChatFrame(panel, scrollDown) {
  const head = panel.querySelector('.chat-head'), maxBtn = panel.querySelector('.chat-max-btn');
  const narrow = () => matchMedia('(max-width: 700px)').matches;
  const slot = () => (narrow() ? 'm' : 'd');
  const readAll = () => { try { return JSON.parse(localStorage.getItem(CHAT_GEOM)) || {}; } catch (e) { return {}; } };
  const get = () => readAll()[slot()] || {};
  const put = g => { const all = readAll(); all[slot()] = g; try { localStorage.setItem(CHAT_GEOM, JSON.stringify(all)); } catch (e) { /* ok */ } };
  const minW = () => (narrow() ? 220 : 280), minH = () => 220, M = 6;
  function fit(r) {
    const W = innerWidth, H = innerHeight;
    const w = Math.max(Math.min(r.w, W - 2 * M), Math.min(minW(), W - 2 * M));
    const h = Math.max(Math.min(r.h, H - 2 * M), Math.min(minH(), H - 2 * M));
    return { x: Math.min(Math.max(r.x, M), W - w - M), y: Math.min(Math.max(r.y, M), H - h - M), w, h };
  }
  function place(r) {
    Object.assign(panel.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', right: 'auto', bottom: 'auto' });
  }
  function apply() {
    const g = get();
    panel.classList.toggle('chat-max', !!g.max);
    maxBtn.textContent = g.max ? '⤡' : '⤢';
    maxBtn.setAttribute('aria-label', g.max ? 'Riduci la chat' : 'Ingrandisci la chat');
    maxBtn.title = g.max ? 'Riduci (o doppio clic sulla barra)' : 'Ingrandisci (o doppio clic sulla barra)';
    if (g.max || !g.w) { panel.removeAttribute('style'); return; }
    const r = fit(g); place(r);
  }
  const rect = () => { const b = panel.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
  function toggleMax() { const g = get(); put({ ...g, max: !g.max }); apply(); scrollDown(); }
  maxBtn.onclick = toggleMax;
  head.addEventListener('dblclick', e => { if (!e.target.closest('button')) toggleMax(); });

  // Trascinare (barra in alto) o ridimensionare (angoli): stesso meccanismo col dito e col mouse.
  function startGesture(e, kind) {
    if (e.button > 0 || get().max) return;
    e.preventDefault();
    const start = rect(), sx = e.clientX, sy = e.clientY;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    panel.classList.add('chat-moving');
    let last = start;
    const move = ev => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      let r = { ...start };
      if (kind === 'move') { r.x += dx; r.y += dy; r = fit(r); }
      else {
        if (kind.includes('e')) r.w = start.w + dx;
        if (kind.includes('s')) r.h = start.h + dy;
        if (kind.includes('w')) { r.w = start.w - dx; }
        if (kind.includes('n')) { r.h = start.h - dy; }
        r.w = Math.max(minW(), Math.min(r.w, innerWidth - 2 * M));
        r.h = Math.max(minH(), Math.min(r.h, innerHeight - 2 * M));
        if (kind.includes('w')) r.x = start.x + start.w - r.w;
        if (kind.includes('n')) r.y = start.y + start.h - r.h;
        // Non oltre i bordi dello schermo
        if (r.x < M) { r.w -= M - r.x; r.x = M; }
        if (r.y < M) { r.h -= M - r.y; r.y = M; }
        if (r.x + r.w > innerWidth - M) r.w = innerWidth - M - r.x;
        if (r.y + r.h > innerHeight - M) r.h = innerHeight - M - r.y;
      }
      last = r; place(r);
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      panel.classList.remove('chat-moving');
      if (last !== start) { put({ ...last, max: false }); scrollDown(); }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
  head.addEventListener('pointerdown', e => { if (!e.target.closest('button')) startGesture(e, 'move'); });
  panel.querySelectorAll('.chat-grip').forEach(g => {
    const kind = [...g.classList].find(c => c.length === 2);
    g.addEventListener('pointerdown', e => startGesture(e, kind));
  });
  let rt = null;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { if (panel.isConnected) apply(); else removeEventListener('resize', onResize); }, 80); };
  addEventListener('resize', onResize);
  apply();
  return apply;
}

/* "💬 Chiedi a Claude" accanto alla frase appena selezionata (che intanto diventa sottolineatura) */
function offerAsk(text, rect, page) {
  document.querySelectorAll('.ask-sel').forEach(b => b.remove());
  text = text.replace(/\s+/g, ' ').trim();
  if (!text || !chatUi || !document.body.contains($app.querySelector('.chat'))) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'ask-sel';
  b.textContent = '💬 Chiedi a Claude';
  const left = Math.max(8, Math.min(window.innerWidth - 180, rect.left));
  Object.assign(b.style, { top: '0px', left: left + 'px', visibility: 'hidden' });
  b.onmousedown = e => e.preventDefault();
  b.onclick = () => {
    b.remove();
    const short = text.length > 600 ? text.slice(0, 600) + '…' : text;
    chatUi.open(`Spiegami questa parte${page ? ` (pag. ${page})` : ''}: "${short}"`);
  };
  $app.appendChild(b);
  // Sopra la frase; sotto solo se sopra non c'è posto (sotto la barra in alto).
  const bar = document.querySelector('.topbar'), barB = bar && !document.body.classList.contains('focus-mode') ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
  let top = rect.top - b.offsetHeight - 8;
  if (top < barB + 6) top = Math.min(window.innerHeight - b.offsetHeight - 8, rect.bottom + 8);
  Object.assign(b.style, { top: top + 'px', visibility: '' });
  const hide = e => { if (e.target !== b) { b.remove(); document.removeEventListener('pointerdown', hide, true); } };
  setTimeout(() => document.addEventListener('pointerdown', hide, true), 0);
  setTimeout(() => b.remove(), 2000);
}
