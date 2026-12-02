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
    const db = JSON.parse(raw);
    return Object.assign(emptyDb(), db);
  } catch (e) {
    console.error(e);
    return emptyDb();
  }
}
let db = load();
function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(db)); }
  catch (e) { alert('Impossibile salvare: ' + e.message); }
  updateNav();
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
function dueCards(filter) {
  return db.cards.filter(c => isDue(c) && (!filter || filter(c)))
    .sort((a, b) => a.due.localeCompare(b.due) || a.created.localeCompare(b.created));
}
function cardsOfSubject(subjectId) {
  const ids = new Set(docsOf(subjectId).map(d => d.id));
  return db.cards.filter(c => ids.has(c.docId));
}

/* ---------- Router ---------- */
function route() {
  hideHighlightBtn();
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const [view, id, tab] = parts;
  updateNav();
  if (view === 'materia' && subject(id)) return viewSubject(id);
  if (view === 'doc' && doc(id)) return viewDoc(id, tab || 'testo');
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
        <span class="muted small">${docsOf(s.id).length} testi</span>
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
  const docs = docsOf(id).sort((a, b) => b.created.localeCompare(a.created));
  const due = cardsOfSubject(id).filter(isDue).length;
  $app.innerHTML = `
    <a href="#/" class="small">← Materie</a>
    <h1>${esc(s.name)}</h1>
    <div class="row">
      <button class="primary" id="review" ${due ? '' : 'disabled'}>Ripassa questa materia (${due})</button>
    </div>
    <h2>Testi</h2>
    ${docs.length ? `<ul class="list">${docs.map(d => {
      const n = cardsOfDoc(d.id).length;
      return `<li><a class="grow" href="#/doc/${d.id}">${esc(d.title)}</a>
        <span class="muted small">${d.highlights.length} parole chiave · ${n} flashcard</span></li>`;
    }).join('')}</ul>` : `<div class="empty">Nessun testo. Incolla appunti, una pagina del libro o una dispensa.</div>`}
    <div class="card">
      <form id="new-doc">
        <label>Carica un file</label>
        <div class="row">
          <label class="btn" style="margin:0">📎 Scegli file (PDF, Word, TXT)
            <input type="file" id="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" hidden>
          </label>
          <span id="file-status" class="muted small"></span>
        </div>
        <p class="muted small">Oppure incolla il testo qui sotto. Dopo il caricamento puoi controllarlo e correggerlo prima di salvarlo.</p>
        <label for="t">Titolo</label>
        <input id="t" type="text" name="title" placeholder="es. Capitolo 3 – Il cuore" required>
        <label for="x">Testo</label>
        <textarea id="x" class="big" name="text" placeholder="Incolla qui il testo…" required></textarea>
        <div class="row" style="margin-top:12px"><button class="primary">Aggiungi testo</button></div>
      </form>
    </div>
    <div class="row" style="margin-top:24px">
      <button class="link" id="rename">Rinomina materia</button>
      <button class="link danger" id="del">Elimina materia</button>
    </div>`;
  document.getElementById('review').onclick = () => go('#/ripasso/materia/' + id);
  document.getElementById('file').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    const $st = document.getElementById('file-status');
    const form = document.getElementById('new-doc');
    $st.textContent = 'Leggo "' + file.name + '"…';
    try {
      const text = await extractText(file, (p, n) => { $st.textContent = `Leggo pagina ${p} di ${n}…`; });
      if (!text.trim()) throw new Error('nel file non c\'è testo leggibile. Se è una scansione (foto delle pagine), per ora non posso leggerla.');
      form.text.value = text;
      if (!form.title.value.trim()) form.title.value = file.name.replace(/\.[^.]+$/, '');
      $st.textContent = `✓ Caricato (${text.length.toLocaleString('it-IT')} caratteri). Controlla e clicca "Aggiungi testo".`;
    } catch (err) {
      console.error(err);
      $st.textContent = '✗ Non riesco a leggere il file: ' + err.message;
    }
    e.target.value = '';
  };
  document.getElementById('new-doc').onsubmit = e => {
    e.preventDefault();
    const title = e.target.title.value.trim();
    const text = e.target.text.value.replace(/\r\n/g, '\n');
    if (!title || !text.trim()) return;
    const d = { id: uid(), subjectId: id, title, text, highlights: [], created: todayStr() };
    db.docs.push(d); save(); go('#/doc/' + d.id);
  };
  document.getElementById('rename').onclick = () => {
    const n = prompt('Nuovo nome della materia', s.name);
    if (n && n.trim()) { s.name = n.trim(); save(); route(); }
  };
  document.getElementById('del').onclick = () => {
    const nd = docsOf(id).length, nc = cardsOfSubject(id).length;
    if (!confirm(`Eliminare "${s.name}" con ${nd} testi e ${nc} flashcard? Non si può annullare.`)) return;
    const ids = new Set(docsOf(id).map(d => d.id));
    db.cards = db.cards.filter(c => !ids.has(c.docId));
    db.docs = db.docs.filter(d => d.subjectId !== id);
    db.subjects = db.subjects.filter(x => x.id !== id);
    save(); go('#/');
  };
}

/* ---------- Lettura allegati (PDF, Word, TXT) ---------- */
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
const MAMMOTH = 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js';
const loaded = {};
function loadScript(src) {
  return loaded[src] || (loaded[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res;
    s.onerror = () => { delete loaded[src]; rej(new Error('serve la connessione a internet per leggere questo tipo di file')); };
    document.head.appendChild(s);
  }));
}

async function extractText(file, onProgress) {
  const name = file.name.toLowerCase();
  let text;
  if (name.endsWith('.pdf') || file.type === 'application/pdf') text = await pdfText(file, onProgress);
  else if (name.endsWith('.docx')) {
    await loadScript(MAMMOTH);
    text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  } else if (name.endsWith('.doc')) throw new Error('il vecchio formato .doc non è supportato: salvalo come .docx o PDF');
  else text = await file.text();
  return cleanText(text);
}

async function pdfText(file, onProgress) {
  await loadScript(PDFJS + 'pdf.min.js');
  pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    onProgress && onProgress(p, pdf.numPages);
    const content = await (await pdf.getPage(p)).getTextContent();
    let page = '';
    for (const it of content.items) {
      page += it.str;
      if (it.hasEOL) page += '\n';
    }
    // Nei PDF ogni riga visiva finisce con un a capo: riuniamo le righe di uno stesso paragrafo
    // (a capo non preceduto da punteggiatura finale), così il testo si legge bene anche sul telefono.
    page = page.replace(/([^.:;!?\n])\n(?!\n)(?=\S)/g, (m, c) => c === '-' ? '-\n' : c + ' ');
    pages.push(page);
  }
  return pages.join('\n\n');
}

function cleanText(t) {
  return t.replace(/\r\n?/g, '\n')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2')   // parole spezzate a fine riga: "cellu-\nla" → "cellula"
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------- Testo: lettura, sottolineatura, parole chiave, flashcard ---------- */
function viewDoc(id, tab) {
  const d = doc(id);
  const s = subject(d.subjectId);
  const n = cardsOfDoc(id).length;
  const tabs = [['testo', 'Testo'], ['parole', `Parole chiave (${d.highlights.length})`], ['flashcard', `Flashcard (${n})`]];
  $app.innerHTML = `
    <a href="#/materia/${s.id}" class="small">← ${esc(s.name)}</a>
    <h1>${esc(d.title)}</h1>
    <div class="tabs">${tabs.map(([k, l]) => `<a href="#/doc/${id}/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</div>
    <div id="tab"></div>`;
  const $tab = document.getElementById('tab');
  if (tab === 'parole') return tabKeywords(d, $tab);
  if (tab === 'flashcard') return tabCards(d, $tab);
  if (tab === 'modifica') return tabEdit(d, $tab);
  return tabText(d, $tab);
}

function renderMarked(text, highlights) {
  const hs = highlights.slice().sort((a, b) => a.s - b.s);
  let out = '', pos = 0;
  hs.forEach((h, i) => {
    out += esc(text.slice(pos, h.s));
    out += `<mark data-i="${highlights.indexOf(h)}">${esc(text.slice(h.s, h.e))}</mark>`;
    pos = h.e;
  });
  return out + esc(text.slice(pos));
}

function tabText(d, $tab) {
  $tab.innerHTML = `
    <p class="muted small">Seleziona una o più parole e tocca <b>✏️ Sottolinea</b>. Tocca una parte sottolineata per toglierla.</p>
    <div class="card reading" id="reading">${renderMarked(d.text, d.highlights)}</div>
    <div class="row"><a class="btn" href="#/doc/${d.id}/modifica">Modifica testo</a></div>`;
  const $r = document.getElementById('reading');
  $r.onclick = e => {
    const m = e.target.closest('mark');
    if (!m || !window.getSelection().isCollapsed) return;
    d.highlights.splice(Number(m.dataset.i), 1);
    save(); tabText(d, $tab); updateTabCounts(d);
  };
  currentReading = { el: $r, doc: d, rerender: () => { tabText(d, $tab); updateTabCounts(d); } };
}

function updateTabCounts(d) {
  const a = document.querySelector(`.tabs a[href="#/doc/${d.id}/parole"]`);
  if (a) a.textContent = `Parole chiave (${d.highlights.length})`;
}

// Calcola la posizione (in caratteri) di un punto della selezione dentro il testo.
function offsetIn(root, node, off) {
  const r = document.createRange();
  r.selectNodeContents(root);
  r.setEnd(node, off);
  return r.toString().length;
}

let currentReading = null;
const $hl = document.getElementById('highlight-btn');
function hideHighlightBtn() { $hl.classList.add('hidden'); currentReading = null; }
document.addEventListener('selectionchange', () => {
  if (!currentReading || !document.body.contains(currentReading.el)) { $hl.classList.add('hidden'); return; }
  const sel = window.getSelection();
  const ok = sel.rangeCount && !sel.isCollapsed && currentReading.el.contains(sel.getRangeAt(0).commonAncestorContainer);
  $hl.classList.toggle('hidden', !ok);
});
// mousedown preventDefault: evita che il clic sul pulsante cancelli la selezione
$hl.addEventListener('mousedown', e => e.preventDefault());
$hl.addEventListener('click', () => {
  if (!currentReading) return;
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
  $hl.classList.add('hidden');
  currentReading.rerender();
});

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
  const hs = d.highlights.slice().sort((a, b) => a.s - b.s);
  if (!hs.length) {
    $tab.innerHTML = `<div class="empty">Nessuna parola chiave. Vai su <a href="#/doc/${d.id}/testo">Testo</a> e sottolinea.</div>`;
    return;
  }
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

function cardStatus(c) {
  if (!c.due) return 'Completata ✓';
  return `Prossimo ripasso: ${prettyDate(c.due)} · fase ${c.step + 1}/5 (${STEP_LABELS[c.step]})`;
}

function tabCards(d, $tab, editingId) {
  const cards = cardsOfDoc(d.id).sort((a, b) => a.createdAt - b.createdAt);
  const editing = editingId && db.cards.find(c => c.id === editingId);
  $tab.innerHTML = `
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
    <details class="card"><summary class="muted small">Mostra il testo mentre scrivi</summary>
      <div class="reading" style="margin-top:12px">${renderMarked(d.text, d.highlights)}</div>
    </details>
    ${cards.length ? cards.map(c => `
      <div class="card">
        <div class="fc-q">${esc(c.q)}</div>
        <div class="fc-a">${esc(c.a)}</div>
        <div class="fc-meta">${cardStatus(c)}</div>
        <div class="row" style="margin-top:6px">
          <button class="link" data-edit="${c.id}">Modifica</button>
          <button class="link danger" data-del="${c.id}">Elimina</button>
        </div>
      </div>`).join('') : `<div class="empty">Nessuna flashcard ancora. Scrivi la prima qui sopra.</div>`}`;
  const f = document.getElementById('card-form');
  f.onsubmit = e => {
    e.preventDefault();
    const q = f.q.value.trim(), a = f.a.value.trim();
    if (!q || !a) return;
    if (editing) { editing.q = q; editing.a = a; }
    else db.cards.push({ id: uid(), docId: d.id, q, a, created: todayStr(), createdAt: Date.now(), step: 0, due: todayStr(), history: [] });
    save();
    viewDoc(d.id, 'flashcard');
    if (!editing) document.getElementById('q').focus();
  };
  const cancel = document.getElementById('cancel');
  if (cancel) cancel.onclick = () => tabCards(d, $tab);
  $tab.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    tabCards(d, $tab, b.dataset.edit); window.scrollTo(0, 0);
  });
  $tab.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    if (!confirm('Eliminare questa flashcard?')) return;
    db.cards = db.cards.filter(c => c.id !== b.dataset.del);
    save(); viewDoc(d.id, 'flashcard');
  });
}

function tabEdit(d, $tab) {
  $tab.innerHTML = `
    <div class="card">
      <form id="edit">
        <label for="t">Titolo</label>
        <input id="t" type="text" name="title" value="${esc(d.title)}" required>
        <label for="x">Testo</label>
        <textarea id="x" class="big" name="text" required>${esc(d.text)}</textarea>
        ${d.highlights.length ? '<p class="small muted">Se cambi il testo, le sottolineature verranno tolte (le flashcard restano).</p>' : ''}
        <div class="row" style="margin-top:12px">
          <button class="primary">Salva</button>
          <a class="btn" href="#/doc/${d.id}/testo">Annulla</a>
          <button type="button" class="link danger" id="del">Elimina testo</button>
        </div>
      </form>
    </div>`;
  const f = document.getElementById('edit');
  f.onsubmit = e => {
    e.preventDefault();
    const text = f.text.value.replace(/\r\n/g, '\n');
    if (text !== d.text) { d.text = text; d.highlights = []; }
    d.title = f.title.value.trim() || d.title;
    save(); go('#/doc/' + d.id + '/testo');
  };
  document.getElementById('del').onclick = () => {
    const n = cardsOfDoc(d.id).length;
    if (!confirm(`Eliminare "${d.title}" e le sue ${n} flashcard? Non si può annullare.`)) return;
    db.cards = db.cards.filter(c => c.docId !== d.id);
    db.docs = db.docs.filter(x => x.id !== d.id);
    save(); go('#/materia/' + d.subjectId);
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
      <p>I tuoi dati sono salvati <b>solo in questo browser</b>. Scarica un backup ogni tanto: se cancelli i dati del browser o cambi dispositivo, lo reimporti qui.</p>
      <p class="muted small">${db.subjects.length} materie · ${db.docs.length} testi · ${db.cards.length} flashcard</p>
      <div class="row">
        <button class="primary" id="export">Scarica backup</button>
        <label class="btn" style="margin:0">Importa backup<input type="file" id="import" accept="application/json,.json" hidden></label>
      </div>
    </div>`;
  document.getElementById('export').onclick = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `studio-backup-${todayStr()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  document.getElementById('import').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.subjects) || !Array.isArray(data.docs) || !Array.isArray(data.cards)) throw new Error('file non valido');
      if (!confirm('Importare questo backup? Sostituirà tutti i dati attuali.')) return;
      db = Object.assign(emptyDb(), data);
      save(); go('#/');
    } catch (err) { alert('Backup non valido: ' + err.message); }
  };
}

route();
