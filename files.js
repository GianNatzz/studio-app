'use strict';
/* Archivio dei file (PDF, Word, riconoscimento testo) dentro il browser, con IndexedDB.
   localStorage è troppo piccolo per i libri: qui ci stanno anche centinaia di MB. */

const IDB = (() => {
  let opening;
  function open() {
    return opening || (opening = new Promise((res, rej) => {
      const r = indexedDB.open('studio-app', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  }
  async function run(mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', mode);
      const req = fn(t.objectStore('kv'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('spazio insufficiente'));
    });
  }
  const api = {
    get: k => run('readonly', s => s.get(k)),
    set: (k, v) => run('readwrite', s => s.put(v, k)),
    del: k => run('readwrite', s => s.delete(k)),
    keys: () => run('readonly', s => s.getAllKeys()),
    async delPrefix(prefix) {
      const ks = (await api.keys()).filter(k => String(k).startsWith(prefix));
      for (const k of ks) await api.del(k);
    }
  };
  return api;
})();

// Chiede al browser di non cancellare questi dati quando serve spazio.
function askPersistentStorage() {
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { /* ok */ }
}

/* ---------- Librerie esterne, caricate solo quando servono ---------- */
const LIBS = {
  pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  pdfWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  mammoth: 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js',
  tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
};
const loadedScripts = {};
function loadScript(src) {
  return loadedScripts[src] || (loadedScripts[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res;
    s.onerror = () => { delete loadedScripts[src]; rej(new Error('serve la connessione a internet')); };
    document.head.appendChild(s);
  }));
}
async function loadPdfJs() {
  await loadScript(LIBS.pdf);
  pdfjsLib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
}

/* ---------- Testo semplice (file .txt) ---------- */
function cleanText(t) {
  return t.replace(/\r\n?/g, '\n')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------- Word: lo converto in pagina con la sua formattazione ---------- */
async function wordToHtml(file) {
  await loadScript(LIBS.mammoth);
  const res = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  return sanitizeHtml(res.value);
}
// Il file è tuo, ma tolgo comunque qualsiasi cosa eseguibile.
function sanitizeHtml(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  t.content.querySelectorAll('script,style,iframe,object,embed,link,meta').forEach(n => n.remove());
  t.content.querySelectorAll('*').forEach(el => {
    for (const a of [...el.attributes]) {
      const v = a.value.trim().toLowerCase();
      if (a.name.startsWith('on') || ((a.name === 'href' || a.name === 'src') && v.startsWith('javascript:'))) el.removeAttribute(a.name);
    }
  });
  return t.innerHTML;
}
function htmlToText(html) {
  const div = document.createElement('div');
  div.innerHTML = html;
  return div.textContent;
}

/* ---------- Riconoscimento testo (OCR) per pagine scansionate ---------- */
let ocrWorker = null;
async function ocrCanvas(canvas, onStatus) {
  await loadScript(LIBS.tesseract);
  if (!ocrWorker) {
    onStatus && onStatus('Preparo il riconoscimento (solo la prima volta ci vuole un po’)…');
    ocrWorker = await Tesseract.createWorker('ita');
  }
  onStatus && onStatus('Leggo la pagina…');
  const { data } = await ocrWorker.recognize(canvas);
  const W = canvas.width, H = canvas.height;
  return (data.words || [])
    .filter(w => w.text && w.text.trim() && w.confidence > 20)
    .map(w => ({ t: w.text, x: w.bbox.x0 / W, y: w.bbox.y0 / H, w: (w.bbox.x1 - w.bbox.x0) / W, h: (w.bbox.y1 - w.bbox.y0) / H }));
}

/* ---------- Backup completo (dati + file) ---------- */
function bufToB64(buf) {
  return new Promise(res => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.readAsDataURL(new Blob([buf]));
  });
}
function b64ToBuf(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
async function exportFiles() {
  const out = {};
  for (const k of await IDB.keys()) {
    const v = await IDB.get(k);
    out[k] = v instanceof ArrayBuffer ? { b64: await bufToB64(v) } : { v };
  }
  return out;
}
async function importFiles(files) {
  for (const k of await IDB.keys()) await IDB.del(k);
  for (const [k, e] of Object.entries(files || {})) await IDB.set(k, e.b64 !== undefined ? b64ToBuf(e.b64) : e.v);
}
