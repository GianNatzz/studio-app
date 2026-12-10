'use strict';
/* Lettore PDF: mostra le pagine originali e permette di sottolineare direttamente sopra.
   Ogni sottolineatura è salvata come rettangoli in proporzione alla pagina (0..1),
   così resta al posto giusto a qualsiasi dimensione dello schermo. */

const pdfCache = {};
async function getPdf(docId) {
  if (pdfCache[docId]) return pdfCache[docId];
  await loadPdfJs();
  const buf = await IDB.get('file:' + docId);
  if (!buf) throw new Error('il file PDF non è più in questo browser. Reimporta un backup o ricaricalo.');
  // pdf.js "consuma" i dati che riceve: gli passo una copia.
  return (pdfCache[docId] = await pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise);
}

// Unisce i rettangoli della stessa riga (la selezione ne produce tanti piccoli).
function mergeRects(rects) {
  const rs = rects.filter(r => r.w > 0.001 && r.h > 0.001).sort((a, b) => a.y - b.y || a.x - b.x);
  const out = [];
  for (const r of rs) {
    const line = out.find(o => Math.abs((o.y + o.h / 2) - (r.y + r.h / 2)) < Math.min(o.h, r.h) * 0.5 &&
      r.x <= o.x + o.w + 0.01 && r.x + r.w >= o.x - 0.01);
    if (line) {
      const x2 = Math.max(line.x + line.w, r.x + r.w), y2 = Math.max(line.y + line.h, r.y + r.h);
      line.x = Math.min(line.x, r.x); line.y = Math.min(line.y, r.y);
      line.w = x2 - line.x; line.h = y2 - line.y;
    } else out.push({ ...r });
  }
  return out.map(r => ({ x: +r.x.toFixed(5), y: +r.y.toFixed(5), w: +r.w.toFixed(5), h: +r.h.toFixed(5) }));
}

function normRect(r, box) {
  return { x: (r.left - box.left) / box.width, y: (r.top - box.top) / box.height, w: r.width / box.width, h: r.height / box.height };
}

/**
 * Monta il lettore PDF in $el.
 * opts.editable: si può sottolineare. opts.focusPage / opts.focusId: pagina e sottolineatura da mostrare.
 * opts.onChange: chiamata quando cambiano le sottolineature.
 */
async function mountPdfViewer(d, $el, opts = {}) {
  $el.innerHTML = '<div class="empty">Apro il PDF…</div>';
  let pdf;
  try { pdf = await getPdf(d.id); }
  catch (e) { $el.innerHTML = `<div class="empty">Non riesco ad aprire il PDF: ${esc(e.message)}</div>`; return null; }
  const first = await pdf.getPage(1);
  const v1 = first.getViewport({ scale: 1 });
  $el.innerHTML = '';
  $el.classList.add('pdf-viewer');
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const div = document.createElement('div');
    div.className = 'pdf-page';
    div.dataset.page = n;
    div.style.aspectRatio = v1.width + ' / ' + v1.height;
    div.innerHTML = `<div class="page-num">${n}</div>`;
    $el.appendChild(div);
    pages.push(div);
  }

  // Il riquadro che scorre (il lettore stesso, il PDF accanto alle flashcard, o la finestra).
  const scroller = () => $el.closest('.ref-doc, .modal-body, .doc-scroll');
  const viewer = {
    el: $el, doc: d, pages, zoneMode: false, zoom: 1,
    // Ingrandisce le pagine e le ridisegna nitide; resto sulla stessa pagina.
    setZoom(z) {
      if (z === viewer.zoom) return;
      const keep = viewer.currentPage();
      const sc0 = scroller();
      viewer.zoom = z;
      $el.style.setProperty('--zoom', z);
      $el.classList.toggle('zoomed', z > 1);
      pages.forEach(viewer.resetPage);
      if (sc0) sc0.scrollTop += pages[keep - 1].getBoundingClientRect().top - sc0.getBoundingClientRect().top;
      else pages[keep - 1].scrollIntoView({ block: 'start' });
    },
    // Toglie quello che è disegnato sulla pagina: verrà ridisegnata appena è in vista.
    resetPage(p) {
      if (!p.dataset.started) return;
      p._tok = null;
      p.querySelectorAll(':scope > :not(.page-num)').forEach(n => n.remove());
      delete p.dataset.started; delete p.dataset.done;
      io.unobserve(p); io.observe(p);
    },
    redraw(pageNum) { (pageNum ? [pages[pageNum - 1]] : pages).forEach(p => p && p.dataset.done && drawHighlights(d, p, opts.focusId)); },
    setZoneMode(on) { viewer.zoneMode = on; $el.classList.toggle('zone-mode', on); if (on) viewer.setWriteMode(false); },
    // Modalità "Scrivi": tocchi un punto della pagina e scrivi una nota.
    setWriteMode(on) { viewer.writeMode = on; $el.classList.toggle('write-mode', on); if (on && viewer.zoneMode) { viewer.zoneMode = false; $el.classList.remove('zone-mode'); } },
    goToPage(n) {
      const p = pages[Math.max(1, Math.min(pages.length, n)) - 1];
      if (!p) return;
      const sc = scroller();
      if (sc) { sc.scrollTop += p.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8; return; }
      p.scrollIntoView({ block: 'start' });
    },
    // Cerca una parola in tutto il PDF: restituisce quante volte compare.
    async search(q) {
      viewer.searchQ = fold(q.trim().replace(/\s+/g, ' '));
      viewer.hits = []; viewer.hitIndex = -1;
      pages.forEach(p => { const l = p.querySelector('.search-layer'); if (l) l.remove(); });
      if (!viewer.searchQ) return 0;
      const texts = await pageTexts(viewer);
      texts.forEach((t, i) => {
        let from = 0, k = 0, at;
        while ((at = t.indexOf(viewer.searchQ, from)) !== -1) { viewer.hits.push({ page: i + 1, k: k++ }); from = at + 1; }
      });
      pages.forEach(p => p.dataset.done && drawSearch(viewer, p));
      return viewer.hits.length;
    },
    // Va al risultato numero i (e lo evidenzia).
    async goToHit(i) {
      if (!viewer.hits.length) return;
      viewer.hitIndex = (i + viewer.hits.length) % viewer.hits.length;
      const h = viewer.hits[viewer.hitIndex];
      const p = pages[h.page - 1];
      if (!p.dataset.done) {
        p.scrollIntoView({ block: 'start' });
        for (let t = 0; t < 100 && !p.dataset.done; t++) await new Promise(r => setTimeout(r, 100));
      }
      pages.forEach(x => x.dataset.done && drawSearch(viewer, x));
      const cur = p.querySelector('.search-layer .cur');
      (cur || p).scrollIntoView({ block: 'center' });
    },
    // La pagina più visibile in questo momento.
    currentPage() {
      const sc = scroller();
      const view = sc ? sc.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      let best = 1, bestH = 0;
      pages.forEach((p, i) => {
        const r = p.getBoundingClientRect();
        const h = Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top);
        if (h > bestH) { bestH = h; best = i + 1; }
      });
      return best;
    }
  };

  const io = new IntersectionObserver(entries => entries.forEach(en => {
    const div = en.target;
    if (en.isIntersecting && !div.dataset.started) {
      div.dataset.started = '1';
      renderPage(pdf, d, div, opts, viewer).catch(err => {
        console.error(err);
        div.insertAdjacentHTML('beforeend', `<div class="empty">Errore pagina: ${esc(err.message)}</div>`);
      });
    }
  }), { root: scroller(), rootMargin: '1200px 0px' });
  pages.forEach(p => io.observe(p));
  // Se la pagina cambia larghezza (finestra ridimensionata, parole chiave a lato, chat…) la ridisegno:
  // il testo invisibile che si seleziona è in pixel e resterebbe alla misura vecchia,
  // così si sottolineerebbero parole in un altro punto.
  if (window.ResizeObserver) {
    let rt = null;
    const ro = new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (!$el.isConnected) { ro.disconnect(); return; }
        if ($el.classList.contains('pinching')) return;
        pages.forEach(p => { if (p.dataset.done && Math.abs(p.clientWidth - Number(p.dataset.rw)) > 1) viewer.resetPage(p); });
      }, 150);
    });
    pages.forEach(p => ro.observe(p));
  }
  if (opts.editable) wireNotes(d, viewer);
  // SUM dei capitoli: cerco i titoli "Cap. N" in tutto il PDF (una volta sola), poi metto i pulsanti.
  if (opts.sum) {
    $el.classList.add('sum-on');
    pdfChapters(d).then(() => pages.forEach(p => p.dataset.done && drawChapterSums(d, p))).catch(console.error);
  }

  if (opts.focusPage && pages[opts.focusPage - 1]) {
    setTimeout(() => pages[opts.focusPage - 1].scrollIntoView({ block: 'start' }), 50);
  } else if (opts.remember) {
    restorePdfPos(viewer, scroller());
  }
  if (opts.remember && scroller()) {
    let t = null;
    scroller().addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(() => savePdfPos(viewer, scroller()), 300); }, { passive: true });
  }
  return viewer;
}

async function renderPage(pdf, d, div, opts, viewer) {
  const n = Number(div.dataset.page);
  const tok = div._tok = {}; // se la pagina viene ridisegnata nel frattempo, questo disegno si ferma
  const page = await pdf.getPage(n);
  if (div._tok !== tok) return;
  const base = page.getViewport({ scale: 1 });
  div.style.aspectRatio = base.width + ' / ' + base.height;
  const cssW = div.clientWidth || 600;
  const vp = page.getViewport({ scale: cssW / base.width });
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(vp.width * dpr);
  canvas.height = Math.floor(vp.height * dpr);
  const hl = document.createElement('div'); hl.className = 'hl-layer';
  const tl = document.createElement('div'); tl.className = 'textLayer';
  tl.style.setProperty('--scale-factor', vp.scale);
  const draw = document.createElement('div'); draw.className = 'draw-layer';
  div.prepend(canvas);
  div.append(hl, tl, draw);

  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
  if (div._tok !== tok) return;

  const tc = await page.getTextContent();
  const hasText = tc.items.some(i => i.str && i.str.trim());
  if (hasText) {
    await pdfjsLib.renderTextLayer({ textContentSource: tc, container: tl, viewport: vp, textDivs: [] }).promise;
  } else {
    div.dataset.scan = '1';
    const words = await IDB.get(`ocr:${d.id}:${n}`);
    if (words) buildOcrLayer(tl, words, div);
    else if (opts.editable) addOcrButton(d, div, canvas, tl, opts);
  }
  if (div._tok !== tok) return; // ridisegnata nel frattempo (zoom o nuova larghezza)
  div.dataset.done = '1';
  div.dataset.rw = cssW;
  // La larghezza è cambiata mentre disegnavo: ricomincio con la misura giusta.
  if (Math.abs(div.clientWidth - cssW) > 1) { viewer.resetPage(div); return; }
  drawHighlights(d, div, opts.focusId);
  if (viewer.searchQ) drawSearch(viewer, div);
  if (opts.editable) wirePage(d, div, draw, canvas, opts, viewer);
  else if (opts.onCrop) attachDrag(div, draw, z => opts.onCrop(canvas, z, Number(div.dataset.page), div));
}

/* Livello di testo "invisibile" costruito dal riconoscimento: serve per selezionare le parole. */
function buildOcrLayer(tl, words, div) {
  tl.innerHTML = '';
  const W = div.clientWidth, H = div.clientHeight;
  for (const w of words) {
    const s = document.createElement('span');
    s.textContent = w.t;
    s.style.left = (w.x * 100) + '%';
    s.style.top = (w.y * 100) + '%';
    s.style.fontSize = Math.max(4, w.h * H) + 'px';
    tl.appendChild(s);
    tl.appendChild(document.createTextNode(' '));
    const natural = s.getBoundingClientRect().width;
    if (natural > 0) s.style.transform = `scaleX(${(w.w * W) / natural})`;
  }
}

function addOcrButton(d, div, canvas, tl, opts) {
  const b = document.createElement('button');
  b.className = 'ocr-btn';
  b.type = 'button';
  b.textContent = '🔍 Riconosci il testo di questa pagina';
  b.title = 'Pagina scansionata: la trasformo in testo selezionabile';
  b.onclick = async () => {
    b.disabled = true;
    try {
      const words = await ocrCanvas(canvas, s => { b.textContent = s; });
      await IDB.set(`ocr:${d.id}:${div.dataset.page}`, words);
      paraCache.delete(d.id + ':' + div.dataset.page); chapterCache.delete(d.id);
      buildOcrLayer(tl, words, div);
      b.remove();
      opts.onChange && opts.onChange();
    } catch (e) {
      console.error(e);
      b.disabled = false;
      b.textContent = '✗ Non riuscito (' + e.message + '). Riprova';
    }
  };
  div.appendChild(b);
}

function drawHighlights(d, div, focusId) {
  const n = Number(div.dataset.page);
  const layer = div.querySelector('.hl-layer');
  if (!layer) return;
  layer.innerHTML = '';
  for (const h of d.highlights.filter(h => h.page === n)) {
    for (const r of h.rects) {
      const el = document.createElement('div');
      el.dataset.id = h.id;
      if (h.zone) el.classList.add('zone');
      if (h.id === focusId) el.classList.add('focus');
      Object.assign(el.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
      layer.appendChild(el);
    }
  }
  drawKeyNotes(d, div);
  drawNotes(d, div);
  if (typeof drawCoverageOn === 'function' && div.closest('#ref-doc')) drawCoverageOn(d, div);
  if (div.closest('.sum-on')) drawChapterSums(d, div);
}

/* ---------- Parole chiave accanto a ogni paragrafo ---------- */
// Trovo i paragrafi della pagina guardando le righe del testo: uno spazio più grande del solito = paragrafo nuovo.
// rs: rettangoli delle parole (x, y, w, h in proporzione alla pagina).
function parasFromRects(rs) {
  rs = rs.filter(r => r.h > 0 && r.h < 0.08).sort((a, b) => a.y - b.y);
  const lines = [];
  for (const r of rs) {
    const l = lines.find(l => Math.abs(l.y + l.h / 2 - (r.y + r.h / 2)) < Math.min(l.h, r.h) * 0.5);
    if (l) { const b = Math.max(l.y + l.h, r.y + r.h); l.y = Math.min(l.y, r.y); l.h = b - l.y; }
    else lines.push({ y: r.y, h: r.h });
  }
  if (!lines.length) return [];
  lines.sort((a, b) => a.y - b.y);
  const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
  const lh = med(lines.map(l => l.h));
  const gaps = lines.slice(1).map((l, i) => l.y - (lines[i].y + lines[i].h));
  // Spazio "normale" tra due righe: guardo gli spazi più piccoli (un quarto dal basso), non la metà,
  // perché con paragrafi corti (1-2 righe) quasi metà degli spazi sono già spazi tra paragrafi.
  const low = a => a.slice().sort((x, y) => x - y)[a.length >> 2];
  const mg = gaps.length ? Math.max(0, low(gaps)) : 0;
  const paras = [{ top: lines[0].y, bottom: lines[0].y + lines[0].h }];
  lines.slice(1).forEach((l, i) => {
    if (gaps[i] > mg + lh * 0.45) paras.push({ top: l.y, bottom: l.y + l.h });
    else paras[paras.length - 1].bottom = Math.max(paras[paras.length - 1].bottom, l.y + l.h);
  });
  return paras;
}

// Paragrafi di una pagina del PDF (dal testo del PDF, o dal riconoscimento per le pagine scansionate). Li calcolo una volta sola.
const paraCache = new Map();
async function pdfParagraphs(d, n) {
  const key = d.id + ':' + n;
  if (paraCache.has(key)) return paraCache.get(key);
  const page = await (await getPdf(d.id)).getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  let rs = tc.items.filter(i => i.str && i.str.trim()).map(i => {
    const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
    const fh = Math.hypot(i.transform[2], i.transform[3]) || i.height;
    return { x: x / vp.width, y: (y - fh) / vp.height, w: i.width / vp.width, h: fh / vp.height };
  });
  if (!rs.length) rs = (await IDB.get(`ocr:${d.id}:${n}`)) || [];
  const paras = parasFromRects(rs);
  paraCache.set(key, paras);
  return paras;
}

// Capitoli del PDF: dall'indice del PDF se c'è, altrimenti dalle righe che iniziano con "Cap. 1", "Capitolo 2"…
// Restituisce [{ page, y, title }] in ordine.
const chapterCache = new Map();
async function pdfChapters(d) {
  if (chapterCache.has(d.id)) return chapterCache.get(d.id);
  const pdf = await getPdf(d.id);
  const out = [];
  const isCap = t => /^\s*cap(?:\.|itolo)\s*\d+/i.test(t);
  const clean = t => t.replace(/\s+/g, ' ').trim();
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    if (tc.items.some(i => i.str && i.str.trim())) {
      let line = '', y = null;
      const flush = () => { if (isCap(line)) out.push({ page: n, y: y || 0, title: clean(line) }); line = ''; y = null; };
      for (const i of tc.items) {
        if (y === null && i.str.trim()) {
          const fh = Math.hypot(i.transform[2], i.transform[3]) || i.height;
          y = (vp.convertToViewportPoint(i.transform[4], i.transform[5])[1] - fh) / vp.height;
        }
        line += i.str;
        if (i.hasEOL) flush();
      }
      flush();
    } else {
      // Pagina scansionata: uso le parole riconosciute (se l'hai trasformata in testo).
      const words = (await IDB.get(`ocr:${d.id}:${n}`)) || [];
      words.forEach((w, k) => {
        if (!/^cap(?:\.|itolo)/i.test(w.t)) return;
        const same = words.slice(k).filter(x => Math.abs(x.y - w.y) < w.h * 0.6).map(x => x.t).join(' ');
        if (isCap(same)) out.push({ page: n, y: w.y, title: clean(same) });
      });
    }
  }
  chapterCache.set(d.id, out);
  return out;
}

// Divido le sottolineature di una pagina per paragrafo (in ordine di lettura).
function groupByPara(hs, paras) {
  const first = h => h.rects.reduce((a, b) => (b.y < a.y ? b : a));
  const groups = new Map();
  for (const h of hs) {
    const r0 = first(h), cy = r0.y + Math.min(r0.h, 0.03) / 2;
    const pi = paras.findIndex(p => cy >= p.top - 0.006 && cy <= p.bottom + 0.006);
    const key = pi >= 0 ? 'p' + pi : 'h' + h.id;
    if (!groups.has(key)) groups.set(key, { top: pi >= 0 ? paras[pi].top : r0.y, hs: [] });
    groups.get(key).hs.push(h);
  }
  return [...groups.values()].sort((a, b) => a.top - b.top).map(g => (g.hs.sort(readingOrder), g));
}

// Ordine di lettura: prima la riga, poi da sinistra a destra. Due parole sono sulla stessa riga se i loro centri
// sono vicini in altezza (una parola in grassetto o più grande ha il bordo alto diverso, ma sta sulla stessa riga).
function readingOrder(a, b) {
  const first = h => h.rects.reduce((p, r) => (r.y + r.h / 2 < p.y + p.h / 2 ? r : p));
  const ra = first(a), rb = first(b);
  // Per le zone conta il bordo alto (sono riquadri alti), per il testo il centro della prima riga.
  const lh = (h, r) => (h.zone ? 0.012 : Math.min(r.h, 0.04));
  const ca = a.zone ? ra.y + 0.006 : ra.y + ra.h / 2, cb = b.zone ? rb.y + 0.006 : rb.y + rb.h / 2;
  if (Math.abs(ca - cb) < Math.max(Math.min(lh(a, ra), lh(b, rb)) * 0.6, 0.004)) return ra.x - rb.x;
  return ca - cb;
}

function drawKeyNotes(d, div) {
  const old = div.querySelector('.kw-layer');
  if (old) old.remove();
  const viewerEl = div.closest('.pdf-viewer');
  if (!viewerEl || !viewerEl.classList.contains('kw-on')) return;
  const n = Number(div.dataset.page);
  const hs = d.highlights.filter(h => h.page === n && h.rects.length);
  if (!hs.length) return;
  const key = d.id + ':' + n;
  if (!paraCache.has(key)) { pdfParagraphs(d, n).then(() => drawKeyNotes(d, div)).catch(console.error); return; }
  const groups = groupByPara(hs, paraCache.get(key));
  const cut = (t, m) => (t.length > m ? t.slice(0, m - 1).trimEnd() + '…' : t);
  const layer = document.createElement('div');
  layer.className = 'kw-layer';
  groups.forEach(g => {
    const note = document.createElement('div');
    note.className = 'kw-note';
    note.style.top = (g.top * 100) + '%';
    note.dataset.top = g.top;
    note.innerHTML = `<button type="button" class="kw-pin" title="Parole chiave di questo paragrafo">🔑<b>${g.hs.length}</b></button>
      <div class="kw-list">${g.hs.map(h => `<span class="kw-chip${h.zone ? ' zone' : ''}" data-id="${h.id}">${
        h.zone ? '▭ ' + esc(cut(h.text || 'zona', 40)) : esc(cut(h.text, 80))}</span>`).join('')}</div>`;
    layer.appendChild(note);
  });
  div.appendChild(layer);
  // Accanto alla pagina: i riquadri non si sovrappongono mai (si rifà quando la colonna cambia misura, es. pagina che diventa visibile).
  if (viewerEl.classList.contains('kw-side')) {
    layoutKeyNotes(layer);
    if (window.ResizeObserver) {
      let w = layer.clientWidth, h = layer.clientHeight;
      new ResizeObserver(() => {
        if (layer.clientWidth === w && layer.clientHeight === h) return;
        w = layer.clientWidth; h = layer.clientHeight; layoutKeyNotes(layer);
      }).observe(layer);
    }
  }
  layer.addEventListener('click', e => {
    e.stopPropagation();
    const pin = e.target.closest('.kw-pin'), chip = e.target.closest('.kw-chip');
    if (pin) {
      const note = pin.parentElement, open = !note.classList.contains('open');
      viewerEl.querySelectorAll('.kw-note.open').forEach(x => x.classList.remove('open'));
      note.classList.toggle('open', open);
    } else if (chip) {
      // Faccio lampeggiare la parola sul PDF.
      div.querySelectorAll(`.hl-layer [data-id="${chip.dataset.id}"]`).forEach(x => {
        x.classList.remove('focus'); void x.offsetWidth; x.classList.add('focus');
        setTimeout(() => x.classList.remove('focus'), 3600);
      });
    }
  });
  layer.addEventListener('pointerdown', e => e.stopPropagation());
}

// Colonna delle parole chiave: in ordine dall'alto, ognuna sotto la precedente; se non stanno nella pagina,
// le risalgo dal fondo; se non stanno comunque, la colonna scorre (non sbordano mai nella pagina dopo).
function layoutKeyNotes(layer) {
  const notes = [...layer.querySelectorAll('.kw-note')];
  if (!notes.length || !layer.clientHeight) return;
  const H = layer.clientHeight, gap = 6;
  const items = notes.map(el => ({ el, want: parseFloat(el.dataset.top) * H, h: el.offsetHeight })).sort((a, b) => a.want - b.want);
  let bottom = -gap;
  items.forEach(it => { it.top = Math.max(it.want, bottom + gap); bottom = it.top + it.h; });
  let limit = H;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.top + it.h > limit) it.top = Math.max(0, limit - it.h);
    limit = it.top - gap;
  }
  // Ultimo controllo dall'alto: se anche così non c'è posto, restano impilate e la colonna scorre.
  bottom = -gap;
  items.forEach(it => { it.top = Math.max(it.top, bottom + gap); bottom = it.top + it.h; it.el.style.top = it.top + 'px'; });
}

function hitHighlight(d, page, px, py) {
  return d.highlights.find(h => h.page === page && h.rects.some(r => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h));
}

// Testo delle parole che cadono dentro una zona (dal PDF o dal riconoscimento).
function textInZone(div, zone) {
  const box = div.getBoundingClientRect();
  const parts = [];
  div.querySelectorAll('.textLayer span').forEach(s => {
    const r = normRect(s.getBoundingClientRect(), box);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    if (cx >= zone.x && cx <= zone.x + zone.w && cy >= zone.y && cy <= zone.y + zone.h && s.textContent.trim()) parts.push(s.textContent.trim());
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

// Miniatura di una zona, da mostrare tra le parole chiave (o, più grande, in una flashcard).
function cropThumb(canvas, z, maxW = 700) {
  const sx = z.x * canvas.width, sy = z.y * canvas.height, sw = z.w * canvas.width, sh = z.h * canvas.height;
  const scale = Math.min(1, maxW / sw);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * scale)); c.height = Math.max(1, Math.round(sh * scale));
  c.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

function wirePage(d, div, draw, canvas, opts, viewer) {
  const n = Number(div.dataset.page);
  // Tocco su una sottolineatura (senza selezionare) = la tolgo.
  div.addEventListener('click', e => {
    if (viewer.zoneMode || viewer.writeMode || e.target.closest('.ocr-btn, .kw-layer, .sum-layer, .note-layer')) return;
    if (!window.getSelection().isCollapsed) return;
    const box = div.getBoundingClientRect();
    const h = hitHighlight(d, n, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
    if (!h) return;
    d.highlights = d.highlights.filter(x => x.id !== h.id);
    save(); drawHighlights(d, div); opts.onChange && opts.onChange();
  });

  // Modalità zona: trascina un riquadro.
  attachDrag(div, draw, async z => {
    const h = { id: uid(), page: n, zone: true, rects: mergeRects([z]), text: textInZone(div, z) };
    try { await IDB.set(`thumb:${d.id}:${h.id}`, cropThumb(canvas, z)); } catch (e) { console.error(e); }
    d.highlights.push(h);
    save(); drawHighlights(d, div); opts.onChange && opts.onChange();
  });
}

// Trascinamento di un riquadro su una pagina: chiama onZone({x,y,w,h}) in proporzione alla pagina.
function attachDrag(div, draw, onZone) {
  let start = null, boxEl = null;
  attachTouchDrag(div, draw, onZone);
  draw.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') return; // col dito: vedi attachTouchDrag
    const box = div.getBoundingClientRect();
    start = { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
    boxEl = document.createElement('div'); boxEl.className = 'draw-box';
    draw.appendChild(boxEl);
    draw.setPointerCapture(e.pointerId);
  });
  draw.addEventListener('pointermove', e => {
    if (!start) return;
    const box = div.getBoundingClientRect();
    const x = Math.min(Math.max((e.clientX - box.left) / box.width, 0), 1), y = Math.min(Math.max((e.clientY - box.top) / box.height, 0), 1);
    const z = { x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) };
    Object.assign(boxEl.style, { left: z.x * 100 + '%', top: z.y * 100 + '%', width: z.w * 100 + '%', height: z.h * 100 + '%' });
    boxEl.zone = z;
  });
  const end = async e => {
    if (!start || (e && e.pointerType === 'touch')) return;
    const z = boxEl && boxEl.zone;
    boxEl && boxEl.remove();
    start = null; boxEl = null;
    if (!z || z.w < 0.01 || z.h < 0.005) return;
    onZone(z);
  };
  draw.addEventListener('pointerup', end);
  draw.addEventListener('pointercancel', end);
}

// Trasforma la selezione corrente in sottolineature (una per pagina coinvolta).
function highlightPdfSelection(viewer) {
  const sel = window.getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return 0;
  const range = sel.getRangeAt(0);
  const d = viewer.doc;
  let added = 0;
  for (const div of viewer.pages) {
    const tl = div.querySelector('.textLayer');
    if (!tl || !range.intersectsNode(tl)) continue;
    const sub = document.createRange();
    sub.selectNodeContents(tl);
    if (tl.contains(range.startContainer)) sub.setStart(range.startContainer, range.startOffset);
    if (tl.contains(range.endContainer)) sub.setEnd(range.endContainer, range.endOffset);
    // Gli a capo del PDF sono <br>: li trasformo in spazi, altrimenti le parole di righe diverse si attaccano.
    const frag = sub.cloneContents();
    frag.querySelectorAll('br').forEach(b => b.replaceWith(' '));
    const text = frag.textContent.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const box = div.getBoundingClientRect();
    const rects = mergeRects([...sub.getClientRects()].map(r => normRect(r, box))
      .filter(r => r.x > -0.01 && r.y > -0.01 && r.x + r.w < 1.01 && r.y + r.h < 1.01));
    if (!rects.length) continue;
    const page = Number(div.dataset.page);
    // Se tocca sottolineature già esistenti sulla stessa pagina, le unisco in una sola (niente giallo doppio).
    let allRects = rects, allText = text;
    const overl = (a, b) => {
      const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      return w > 0 && h > 0 && h > Math.min(a.h, b.h) * 0.5;
    };
    d.highlights = d.highlights.filter(o => {
      if (o.zone || o.page !== page || !o.rects.some(a => rects.some(b => overl(a, b)))) return true;
      allRects = allRects.concat(o.rects);
      if (o.text && !allText.includes(o.text)) {
        const before = Math.min(...o.rects.map(r => r.y * 10 + r.x)) < Math.min(...rects.map(r => r.y * 10 + r.x));
        allText = before ? o.text + ' ' + allText : allText + ' ' + o.text;
      }
      return false;
    });
    d.highlights.push({ id: uid(), page, rects: mergeRects(allRects), text: allText });
    drawHighlights(d, div);
    added++;
  }
  if (added) save();
  sel.removeAllRanges();
  return added;
}

/* ---------- Cerca nel PDF ---------- */
// Minuscole e senza accenti, lettera per lettera (la lunghezza del testo resta uguale).
const fold = t => Array.from(t, c => (c.normalize('NFD')[0] || c).toLowerCase()).join('').replace(/’/g, "'");

// Testo di ogni pagina (anche quello riconosciuto dalle scansioni), letto una volta sola.
async function pageTexts(viewer) {
  if (viewer._texts) return viewer._texts;
  const pdf = await getPdf(viewer.doc.id);
  const out = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const tc = await (await pdf.getPage(n)).getTextContent();
    let t = tc.items.map(i => i.str + (i.hasEOL ? ' ' : '')).join('');
    if (!t.trim()) {
      const w = await IDB.get(`ocr:${viewer.doc.id}:${n}`);
      if (w) t = w.map(x => x.t).join(' ');
    }
    out.push(fold(t));
  }
  return (viewer._texts = out);
}

// Evidenzia sulla pagina i punti in cui compare la parola cercata.
function drawSearch(viewer, div) {
  let layer = div.querySelector('.search-layer');
  if (layer) layer.remove();
  const q = viewer.searchQ, tl = div.querySelector('.textLayer');
  if (!q || !tl) return;
  // Testo della pagina come lo mostra il livello di testo (gli "a capo" contano come spazio).
  const map = []; let text = '';
  const walk = document.createTreeWalker(tl, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node.nodeType === 3) { for (let i = 0; i < node.data.length; i++) map.push([node, i]); text += node.data; }
    else if (node.tagName === 'BR') { map.push(null); text += ' '; }
  }
  text = fold(text);
  const n = Number(div.dataset.page), cur = viewer.hits[viewer.hitIndex];
  layer = document.createElement('div');
  layer.className = 'search-layer';
  const box = div.getBoundingClientRect();
  let from = 0, k = 0, at;
  while ((at = text.indexOf(q, from)) !== -1) {
    let a = at, b = at + q.length - 1;
    while (a <= b && !map[a]) a++;
    while (b >= a && !map[b]) b--;
    if (a <= b) {
      const r = document.createRange();
      r.setStart(map[a][0], map[a][1]);
      r.setEnd(map[b][0], map[b][1] + 1);
      const isCur = cur && cur.page === n && cur.k === k;
      for (const rc of r.getClientRects()) {
        const el = document.createElement('div');
        if (isCur) el.className = 'cur';
        Object.assign(el.style, {
          left: ((rc.left - box.left) / box.width * 100) + '%', top: ((rc.top - box.top) / box.height * 100) + '%',
          width: (rc.width / box.width * 100) + '%', height: (rc.height / box.height * 100) + '%'
        });
        layer.appendChild(el);
      }
    }
    k++; from = at + 1;
  }
  div.appendChild(layer);
}

/* ---------- Riprendi da dove avevi lasciato (salvato su questo dispositivo) ---------- */
const posKey = id => 'studio-pos-' + id;
function savePdfPos(viewer, sc) {
  if (!sc) return;
  const top = sc.getBoundingClientRect().top;
  const i = viewer.pages.findIndex(p => p.getBoundingClientRect().bottom > top + 1);
  if (i < 0) return;
  const r = viewer.pages[i].getBoundingClientRect();
  try { localStorage.setItem(posKey(viewer.doc.id), JSON.stringify({ page: i + 1, frac: Math.max(0, (top - r.top) / r.height) })); } catch (e) { /* ok */ }
}
function restorePdfPos(viewer, sc) {
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem(posKey(viewer.doc.id)) || 'null'); } catch (e) { /* ok */ }
  if (!pos || !sc) return;
  const p = viewer.pages[pos.page - 1];
  if (!p) return;
  const r = p.getBoundingClientRect();
  sc.scrollTop += r.top - sc.getBoundingClientRect().top + (pos.frac || 0) * r.height;
}

/* Col dito: un tocco e trascini = scorri il documento; tieni premuto un attimo e poi trascini = disegni la zona. */
function attachTouchDrag(div, draw, onZone) {
  let timer = null, armed = false, start = null, boxEl = null, origin = null;
  const pos = t => {
    const box = div.getBoundingClientRect();
    return { x: Math.min(Math.max((t.clientX - box.left) / box.width, 0), 1), y: Math.min(Math.max((t.clientY - box.top) / box.height, 0), 1) };
  };
  const reset = () => { clearTimeout(timer); armed = false; start = null; if (boxEl) boxEl.remove(); boxEl = null; draw.classList.remove('armed'); };
  draw.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) { reset(); return; }
    const t = e.touches[0];
    origin = { x: t.clientX, y: t.clientY };
    start = pos(t);
    timer = setTimeout(() => {
      armed = true;
      draw.classList.add('armed');
      boxEl = document.createElement('div'); boxEl.className = 'draw-box';
      draw.appendChild(boxEl);
      if (navigator.vibrate) navigator.vibrate(15);
    }, 280);
  }, { passive: true });
  draw.addEventListener('touchmove', e => {
    const t = e.touches[0];
    if (!armed) {
      // Ti stai muovendo prima del tempo: è uno scorrimento.
      if (origin && Math.hypot(t.clientX - origin.x, t.clientY - origin.y) > 8) { clearTimeout(timer); start = null; }
      return;
    }
    e.preventDefault(); // sto disegnando: non scorrere
    const p = pos(t);
    const z = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    Object.assign(boxEl.style, { left: z.x * 100 + '%', top: z.y * 100 + '%', width: z.w * 100 + '%', height: z.h * 100 + '%' });
    boxEl.zone = z;
  }, { passive: false });
  draw.addEventListener('touchend', () => {
    const z = armed && boxEl && boxEl.zone;
    reset();
    if (z && z.w >= 0.01 && z.h >= 0.005) onZone(z);
  });
  draw.addEventListener('touchcancel', reset);
}

/* Zoom con due dita sul PDF (al posto dello zoom di tutta la pagina). */
function attachPinch(viewer) {
  const el = viewer.el;
  let d0 = 0, z0 = 1, ratio = 1;
  const dist = e => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  el.addEventListener('touchstart', e => {
    if (e.touches.length === 2) { d0 = dist(e); z0 = viewer.zoom; ratio = 1; }
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (e.touches.length !== 2 || !d0) return;
    e.preventDefault();
    ratio = Math.max(1 / z0, Math.min(3 / z0, dist(e) / d0));
    el.style.setProperty('--pinch', ratio);
    el.classList.add('pinching');
  }, { passive: false });
  const end = e => {
    if (!d0 || (e.touches && e.touches.length >= 2)) return;
    d0 = 0;
    el.classList.remove('pinching');
    el.style.removeProperty('--pinch');
    if (Math.abs(ratio - 1) > 0.05 && viewer.onPinch) viewer.onPinch(z0 * ratio);
  };
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
}

// Altezza (0..1 dall'alto della pagina) di un pezzo di testo del PDF.
const itemTopY = (i, vp) => {
  const fh = Math.hypot(i.transform[2], i.transform[3]) || i.height;
  return (vp.convertToViewportPoint(i.transform[4], i.transform[5])[1] - fh) / vp.height;
};

/* ---------- "Da qui a qui": tratto del PDF scelto con due tocchi (per le flashcard di un pezzo solo) ---------- */
// range = { from: { page, y }, to: { page, y } | null }. Disegna il tratto colorato e i segni di inizio e fine.
function drawPdfRange(root, range) {
  root.querySelectorAll('.range-layer').forEach(l => l.remove());
  if (!range || !range.from) return;
  const a = range.from, b = range.to;
  root.querySelectorAll('.pdf-page').forEach(div => {
    const n = Number(div.dataset.page);
    const last = b ? b.page : a.page;
    if (n < a.page || n > last) return;
    const layer = document.createElement('div');
    layer.className = 'range-layer';
    // Stessi margini del testo preso (la riga toccata è inclusa): l'inizio un filo sopra, la fine un filo sotto.
    const ay = Math.max(0, a.y - 0.012), by = b ? Math.min(1, b.y + 0.004) : null;
    const top = n === a.page ? ay : 0, bottom = b ? (n === b.page ? by : 1) : null;
    let html = '';
    if (bottom != null) html += `<div class="range-fill" style="top:${top * 100}%;height:${Math.max(0, bottom - top) * 100}%"></div>`;
    if (n === a.page) html += `<div class="range-mark start" style="top:${ay * 100}%"><span>▶ inizio</span></div>`;
    if (b && n === b.page) html += `<div class="range-mark end" style="top:${by * 100}%"><span>■ fine</span></div>`;
    layer.innerHTML = html;
    div.appendChild(layer);
  });
}

/* ---------- SUM: anteprima di ogni capitolo ("Leggi il SUM" accanto all'inizio del capitolo) ---------- */
// Inizi veri dei capitoli: tolgo le pagine dell'indice (dove compaiono tanti "Cap. N") e i doppioni dello stesso numero.
function chapterStarts(chs) {
  const perPage = new Map();
  chs.forEach(c => perPage.set(c.page, (perPage.get(c.page) || 0) + 1));
  let list = chs.filter(c => perPage.get(c.page) < 3);
  if (!list.length) list = chs;
  const num = c => (c.title.match(/\d+/) || [''])[0];
  // Stesso capitolo due volte: tengo la riga che non finisce col numero di pagina (quella dell'indice, es. "Cap. 1 L'azienda 2").
  const toc = c => /[\s.…]\d{1,4}$/.test(c.title.replace(/^\s*cap(?:\.|itolo)\s*\d+/i, '').trim());
  const best = new Map();
  list.forEach(c => { const k = num(c), b = best.get(k); if (!b || (toc(b) && !toc(c))) best.set(k, c); });
  return list.filter(c => best.get(num(c)) === c);
}
const sumKey = c => c.page + ':' + c.title;
const SUM_LEVELS = ['', 'Facile', 'Abbastanza facile', 'Medio', 'Impegnativo', 'Difficile'];

// Pagine del capitolo i: dalla sua pagina fino a prima dell'inizio del successivo.
function chapterRange(starts, i, numPages) {
  const c = starts[i], next = starts[i + 1];
  const to = next ? next.page - (next.y < 0.12 ? 1 : 0) : numPages;
  return { from: c.page, to: Math.max(c.page, to) };
}

function sumBodyHtml(s) {
  const dots = [1, 2, 3, 4, 5].map(i => `<i class="${i <= s.difficolta ? 'on' : ''}"></i>`).join('');
  return `
    <div class="sum-meta">
      <span class="sum-level lv${s.difficolta}" title="Difficoltà ${s.difficolta} su 5"><span class="sum-dots">${dots}</span>${SUM_LEVELS[s.difficolta] || ''}</span>
      <span>circa ${s.minuti} min</span><span>${s.from === s.to ? `pag. ${s.from}` : `pag. ${s.from}–${s.to}`}</span>
    </div>
    <p class="sum-intro">${esc(s.panoramica)}</p>
    <h4>Cosa troverai</h4>
    <ol class="sum-topics">${s.cosa_troverai.map(t => `<li><b>${esc(t.argomento)}</b> ${esc(t.descrizione)}</li>`).join('')}</ol>
    <h4>Concetti da saper definire</h4>
    <div class="sum-terms">${s.concetti_chiave.map(k => `<span>${esc(k)}</span>`).join('')}</div>
    <h4>Perché è ${esc((SUM_LEVELS[s.difficolta] || '').toLowerCase())}</h4>
    <p>${esc(s.difficolta_perche)}</p>
    <h4>Prima di iniziare</h4>
    <p>${esc(s.prima_di_iniziare)}</p>
    <h4>Come studiarlo</h4>
    <p>${esc(s.come_studiarlo)}</p>`;
}

// Riempie la tendina del SUM: lo mostra se c'è già, altrimenti lo prepara con l'AI.
async function fillSum(d, starts, i, numPages, box, force) {
  const c = starts[i], key = sumKey(c);
  d.chapterSums = d.chapterSums || {};
  const head = `<div class="sum-head"><b>${esc(c.title)}</b><button type="button" class="link sum-x" aria-label="Chiudi">✕</button></div>`;
  const saved = d.chapterSums[key];
  if (saved && !force) {
    box.innerHTML = head + `<div class="sum-body">${sumBodyHtml(saved)}</div>
      <div class="sum-foot"><button type="button" class="link sum-redo">↻ Rifai il SUM</button></div>`;
    return;
  }
  if (!aiReady()) {
    box.innerHTML = head + `<div class="sum-body"><p>Il SUM lo prepara Claude leggendo il capitolo: prima collegalo (il tuo piano col ponte sul Mac, oppure una chiave API).</p>
      <p><a href="#/impostazioni">Scegli in ⚙︎ Impostazioni</a></p></div>`;
    return;
  }
  const { from, to } = chapterRange(starts, i, numPages);
  box.innerHTML = head + `<div class="sum-body"><p class="sum-status">Preparo il SUM delle pagine ${from}–${to}…</p>
    <p class="muted small">Ci vuole circa un minuto. Lo preparo una volta sola: poi resta salvato e lo trovi anche sul telefono.</p></div>`;
  const status = box.querySelector('.sum-status');
  try {
    await sumJob(d, starts, i, numPages, t => { status.textContent = t; }, force);
    if (box.isConnected) fillSum(d, starts, i, numPages, box);
  } catch (e) {
    console.error(e);
    if (!box.isConnected) return;
    box.innerHTML = head + `<div class="sum-body"><p class="form-err">Non sono riuscito a preparare il SUM: ${esc(aiErrorMessage(e))}</p>
      <button type="button" class="sum-retry">Riprova</button></div>`;
  }
}

// Prepara e salva il SUM del capitolo i. Se è già in preparazione (in sottofondo o da un'altra tendina) aspetto quello:
// mai due richieste per lo stesso capitolo. Salvo sul documento attuale (la sincronizzazione può averlo sostituito nel frattempo).
const sumJobs = new Map();
function sumJob(d, starts, i, numPages, onStatus, force) {
  const c = starts[i], key = d.id + '|' + sumKey(c);
  if (sumJobs.has(key)) return sumJobs.get(key);
  const { from, to } = chapterRange(starts, i, numPages);
  const job = aiChapterSum(d, c.title, from, to, onStatus).then(s => {
    const cur = db.docs.find(x => x.id === d.id) || d;
    cur.chapterSums = cur.chapterSums || {};
    if (cur.chapterSums[sumKey(c)] && !force) return cur.chapterSums[sumKey(c)];
    cur.chapterSums[sumKey(c)] = s;
    if (cur !== d) { d.chapterSums = d.chapterSums || {}; d.chapterSums[sumKey(c)] = s; }
    save({ undo: false });
    // I pulsanti di questo capitolo passano da ✨ a 📖 (SUM pronto).
    document.querySelectorAll(`.sum-wrap[data-key="${CSS.escape(key)}"] .sum-link`).forEach(b => { b.textContent = '📖 Leggi il SUM'; });
    return s;
  }).finally(() => sumJobs.delete(key));
  sumJobs.set(key, job);
  return job;
}

// Appena carichi (o apri) un PDF preparo in sottofondo i SUM che mancano, uno alla volta.
// Se qualcosa va storto (limite del piano, ponte spento, niente internet) mi fermo: riprendo la prossima volta che apri il PDF.
const sumAutoRunning = new Set();
async function autoSums(d) {
  if (d.kind !== 'pdf' || !aiReady() || sumAutoRunning.has(d.id)) return;
  sumAutoRunning.add(d.id);
  try {
    const starts = chapterStarts(await pdfChapters(d));
    if (!starts.length) return;
    const numPages = d.pages || (await getPdf(d.id)).numPages;
    const missing = () => starts.filter(c => { const cur = db.docs.find(x => x.id === d.id); return cur && !(cur.chapterSums || {})[sumKey(c)]; });
    if (!missing().length) return;
    toast(`Preparo i SUM dei capitoli in sottofondo (${missing().length})…`);
    for (let i = 0; i < starts.length; i++) {
      const cur = db.docs.find(x => x.id === d.id);
      if (!cur) return; // documento eliminato
      if ((cur.chapterSums || {})[sumKey(starts[i])]) continue;
      await sumJob(cur, starts, i, numPages);
    }
    toast('SUM di tutti i capitoli pronti 📖');
  } catch (e) {
    console.warn('SUM automatici fermati:', e);
  } finally {
    sumAutoRunning.delete(d.id);
  }
}

// Collega i pulsanti "Leggi il SUM" dentro root (pagina del PDF o scheda Parole chiave).
function wireSumLinks(d, root, starts, numPages) {
  root.addEventListener('click', e => {
    const link = e.target.closest('.sum-link'), x = e.target.closest('.sum-x');
    const redo = e.target.closest('.sum-redo, .sum-retry');
    if (!link && !x && !redo && !e.target.closest('.sum-box')) return;
    e.stopPropagation();
    if (link) {
      const wrap = link.closest('.sum-wrap'), box = wrap.querySelector('.sum-box');
      const open = !wrap.classList.contains('open');
      document.querySelectorAll('.sum-wrap.open').forEach(w => { if (w !== wrap) w.classList.remove('open'); });
      wrap.classList.toggle('open', open);
      link.setAttribute('aria-expanded', open);
      if (open && !box.dataset.filled) { box.dataset.filled = '1'; fillSum(d, starts, Number(wrap.dataset.i), numPages, box); }
    } else if (x) {
      const wrap = x.closest('.sum-wrap');
      wrap.classList.remove('open');
      wrap.querySelector('.sum-link').setAttribute('aria-expanded', 'false');
    } else if (redo) {
      const wrap = redo.closest('.sum-wrap');
      fillSum(d, starts, Number(wrap.dataset.i), numPages, wrap.querySelector('.sum-box'), redo.classList.contains('sum-redo'));
    }
  });
}

const sumLinkHtml = (i, d, c) => `<div class="sum-wrap" data-i="${i}" data-key="${esc(d.id + '|' + sumKey(c))}">
    <button type="button" class="sum-link" aria-expanded="false">${d.chapterSums && d.chapterSums[sumKey(c)] ? '📖' : '✨'} Leggi il SUM</button>
    <div class="sum-box" role="region" aria-label="SUM di ${esc(c.title)}"></div></div>`;

// Sul PDF: il pulsante sta sopra la riga del titolo del capitolo, allineato a destra.
function drawChapterSums(d, div) {
  if (div.querySelector('.sum-layer') || !chapterCache.has(d.id)) return;
  const n = Number(div.dataset.page);
  const starts = chapterStarts(chapterCache.get(d.id));
  const here = starts.map((c, i) => ({ c, i })).filter(x => x.c.page === n);
  if (!here.length) return;
  const numPages = div.closest('.pdf-viewer').querySelectorAll('.pdf-page').length;
  const layer = document.createElement('div');
  layer.className = 'sum-layer';
  layer.innerHTML = here.map(({ c, i }) =>
    `<div class="sum-anchor${c.y < 0.06 ? ' at-top' : ''}" style="top:${(Math.max(0, c.y) * 100).toFixed(2)}%">${sumLinkHtml(i, d, c)}</div>`).join('');
  div.appendChild(layer);
  wireSumLinks(d, layer, starts, numPages);
  layer.addEventListener('pointerdown', e => e.stopPropagation());
  layer.addEventListener('mousedown', e => e.stopPropagation());
}

/* ---------- Note scritte sul PDF ---------- */
// d.notes = [{ id, page, x, y, w, size, text, cover }]: x, y, w in proporzione alla pagina (w = 0: larghezza automatica),
// size = grandezza del testo (1 = normale), cover = copre il testo del PDF sotto (per correggerlo o riscriverlo).
function drawNotes(d, div) {
  const n = Number(div.dataset.page);
  let layer = div.querySelector('.note-layer');
  if (!layer) { layer = document.createElement('div'); layer.className = 'note-layer'; div.appendChild(layer); }
  if (layer.querySelector('.note-edit')) return; // stai scrivendo: non ridisegno sotto le dita
  layer.innerHTML = '';
  for (const nt of (d.notes || []).filter(x => x.page === n)) {
    const el = document.createElement('div');
    el.className = 'pdf-note' + (nt.cover ? ' cover' : '');
    el.dataset.id = nt.id;
    el.textContent = nt.text;
    Object.assign(el.style, { left: nt.x * 100 + '%', top: nt.y * 100 + '%', width: nt.w ? nt.w * 100 + '%' : '', maxWidth: nt.w ? '' : Math.max(25, (1 - nt.x) * 100 - 1) + '%' });
    el.style.setProperty('--ns', nt.size || 1);
    layer.appendChild(el);
  }
}

function wireNotes(d, viewer) {
  const $el = viewer.el;
  const pageOf = t => t.closest && t.closest('.pdf-page');
  const posIn = (div, e) => { const b = div.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }; };
  let drag = null, justDragged = false, downAt = null;
  // Se tra pressione e rilascio il puntatore si è mosso, non è un tocco: niente nota nuova.
  $el.addEventListener('pointerdown', e => { downAt = { x: e.clientX, y: e.clientY }; }, true);

  // Tocco: su una nota la apro; in modalità Scrivi, su un punto vuoto ne creo una nuova.
  $el.addEventListener('click', e => {
    if (justDragged) { justDragged = false; return; }
    if (e.target.closest('.note-edit')) return;
    const div = pageOf(e.target);
    if (!div || !div.dataset.done) return;
    const noteEl = e.target.closest('.pdf-note');
    if (noteEl) { e.stopPropagation(); openNoteEditor(d, div, (d.notes || []).find(x => x.id === noteEl.dataset.id)); return; }
    if (!viewer.writeMode || e.target.closest('.ocr-btn, .kw-layer, .sum-layer, .note-layer *')) return;
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 8) return;
    if (div.querySelector('.note-edit') || Date.now() - noteClosedAt < 500) return; // questo tocco serviva a chiudere la nota aperta
    const p = posIn(div, e);
    openNoteEditor(d, div, { id: uid(), page: Number(div.dataset.page), x: Math.max(0, Math.min(0.72, p.x)), y: Math.max(0, Math.min(0.97, p.y - 0.008)), w: 0, size: 1, text: '', cover: false }, true);
  }, true);

  // Trascinare una nota (in modalità Scrivi) la sposta.
  $el.addEventListener('pointerdown', e => {
    const noteEl = e.target.closest('.pdf-note');
    if (!noteEl || !viewer.writeMode) return;
    const div = pageOf(noteEl), nt = (d.notes || []).find(x => x.id === noteEl.dataset.id);
    if (!div || !nt) return;
    const p = posIn(div, e);
    drag = { el: noteEl, div, nt, dx: p.x - nt.x, dy: p.y - nt.y, sx: e.clientX, sy: e.clientY, moved: false };
    noteEl.setPointerCapture(e.pointerId);
  });
  $el.addEventListener('pointermove', e => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) return;
    drag.moved = true;
    e.preventDefault();
    const p = posIn(drag.div, e);
    drag.nt.x = Math.max(0, Math.min(0.97, p.x - drag.dx));
    drag.nt.y = Math.max(0, Math.min(0.98, p.y - drag.dy));
    Object.assign(drag.el.style, { left: drag.nt.x * 100 + '%', top: drag.nt.y * 100 + '%' });
  });
  const endDrag = () => {
    if (!drag) return;
    if (drag.moved) { justDragged = true; setTimeout(() => { justDragged = false; }, 50); save(); }
    drag = null;
  };
  $el.addEventListener('pointerup', endDrag);
  $el.addEventListener('pointercancel', endDrag);
}

let noteClosedAt = 0;
function openNoteEditor(d, div, nt, isNew) {
  if (!nt) return;
  document.querySelectorAll('.note-edit').forEach(x => x.closeNote && x.closeNote(true));
  const layer = div.querySelector('.note-layer');
  if (!layer) return;
  const old = layer.querySelector(`.pdf-note[data-id="${nt.id}"]`);
  if (old) old.remove();
  const ed = document.createElement('div');
  ed.className = 'note-edit' + (nt.cover ? ' cover' : '');
  ed.style.setProperty('--ns', nt.size || 1);
  Object.assign(ed.style, { left: nt.x * 100 + '%', top: nt.y * 100 + '%' });
  ed.innerHTML = `
    <textarea rows="2" placeholder="Scrivi il tuo appunto…">${esc(nt.text)}</textarea>
    <div class="note-tools">
      <label class="note-cover" title="Sfondo bianco: nasconde il testo del PDF sotto la nota (per correggerlo o riscriverlo)"><input type="checkbox" ${nt.cover ? 'checked' : ''}> Copri testo sotto</label>
      <button type="button" data-a="smaller" aria-label="Testo più piccolo">A−</button>
      <button type="button" data-a="bigger" aria-label="Testo più grande">A+</button>
      <button type="button" data-a="del" aria-label="Elimina la nota" title="Elimina la nota">🗑</button>
      <button type="button" class="primary" data-a="ok">Fatto</button>
    </div>`;
  layer.appendChild(ed);
  const ta = ed.querySelector('textarea');
  if (nt.w) ta.style.width = Math.max(140, nt.w * div.clientWidth) + 'px';
  const grow = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 2 + 'px'; };
  // Resta dentro la pagina.
  const fit = () => { const over = ed.offsetLeft + ed.offsetWidth - div.clientWidth; if (over > 0) ed.style.left = Math.max(0, ed.offsetLeft - over - 4) + 'px'; };
  grow(); fit();
  ta.addEventListener('input', grow);
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(ta.value.length, ta.value.length);

  let closed = false;
  const close = keep => {
    if (closed) return;
    closed = true;
    noteClosedAt = Date.now();
    document.removeEventListener('pointerdown', outside, true);
    const text = ta.value.replace(/\s+$/, '');
    d.notes = d.notes || [];
    const i = d.notes.findIndex(x => x.id === nt.id);
    if (keep && text.trim()) {
      // Larghezza: se l'hai allargata o ristretta trascinando l'angolo, la ricordo.
      const w = ta.style.width && ta.dataset.w0 !== ta.style.width ? Math.min(1, ta.offsetWidth / div.clientWidth) : nt.w;
      const v = { ...nt, text, cover: ed.querySelector('.note-cover input').checked, size: Number(ed.style.getPropertyValue('--ns')) || 1, w: w || 0 };
      if (i >= 0) d.notes[i] = v; else d.notes.push(v);
    } else if (i >= 0 && (!keep || !text.trim())) d.notes.splice(i, 1);
    ed.remove();
    save();
    drawNotes(d, div);
  };
  ta.dataset.w0 = ta.style.width;
  ed.closeNote = close;
  const outside = e => { if (!ed.contains(e.target)) close(true); };
  setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  ed.addEventListener('click', e => e.stopPropagation());
  ed.querySelector('.note-cover input').onchange = e => ed.classList.toggle('cover', e.target.checked);
  ed.querySelector('.note-tools').addEventListener('click', e => {
    const a = e.target.closest('[data-a]');
    if (!a) return;
    const sz = Number(ed.style.getPropertyValue('--ns')) || 1;
    if (a.dataset.a === 'smaller') ed.style.setProperty('--ns', Math.max(0.6, Math.round((sz - 0.15) * 100) / 100));
    if (a.dataset.a === 'bigger') ed.style.setProperty('--ns', Math.min(2.5, Math.round((sz + 0.15) * 100) / 100));
    if (a.dataset.a === 'smaller' || a.dataset.a === 'bigger') { grow(); ta.focus({ preventScroll: true }); }
    if (a.dataset.a === 'del') { ta.value = ''; close(false); if (!isNew) toast('Nota eliminata · ↶ per annullare'); }
    if (a.dataset.a === 'ok') close(true);
  });
  ta.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); if (isNew && !ta.value.trim()) close(false); else close(true); }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); close(true); }
  });
}

/* ---------- Dove sta nel PDF il testo di una flashcard ---------- */
// Righe di una pagina con la loro posizione: [{ y, h, t }] (t = testo minuscolo, senza accenti né spazi).
const lineCache = new Map();
async function pdfLines(d, n) {
  const key = d.id + ':' + n;
  if (lineCache.has(key)) return lineCache.get(key);
  const page = await (await getPdf(d.id)).getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  let ws = tc.items.filter(i => i.str && i.str.trim()).map(i => {
    const fh = Math.hypot(i.transform[2], i.transform[3]) || i.height;
    const [x] = vp.convertToViewportPoint(i.transform[4], i.transform[5]);
    return { x: x / vp.width, y: itemTopY(i, vp), h: fh / vp.height, t: i.str };
  });
  if (!ws.length) ws = ((await IDB.get(`ocr:${d.id}:${n}`)) || []).map(w => ({ x: w.x, y: w.y, h: w.h, t: w.t }));
  ws = ws.filter(w => w.h > 0 && w.h < 0.08).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const w of ws) {
    const l = lines.find(l => Math.abs(l.y + l.h / 2 - (w.y + w.h / 2)) < Math.min(l.h, w.h) * 0.5);
    if (l) { const b = Math.max(l.y + l.h, w.y + w.h); l.y = Math.min(l.y, w.y); l.h = b - l.y; l.ws.push(w); }
    else lines.push({ y: w.y, h: w.h, ws: [w] });
  }
  const out = lines.sort((a, b) => a.y - b.y).map(l => ({ y: l.y, h: l.h, t: fold(l.ws.sort((a, b) => a.x - b.x).map(w => w.t).join(' ')).replace(/[^\p{L}\p{N}]+/gu, '') }));
  lineCache.set(key, out);
  return out;
}
const squash = t => fold(t.replace(/-\s*\n\s*/g, '')).replace(/[^\p{L}\p{N}]+/gu, '');

// Testo copiato dal PDF (es. "Incolla testo"): cerco le sue righe nel PDF e restituisco il tratto { from, to } (come "Da qui a qui").
async function locateExactText(d, text, hintPage) {
  const T = squash(text);
  if (T.length < 20) return null;
  const pdf = await getPdf(d.id);
  const pagesToTry = hintPage ? [hintPage - 1, hintPage, hintPage + 1, hintPage + 2].filter(n => n >= 1 && n <= pdf.numPages) : Array.from({ length: pdf.numPages }, (_, i) => i + 1);
  const hits = [];
  for (const n of pagesToTry) {
    const ls = await pdfLines(d, n);
    ls.forEach((l, i) => {
      if (l.t.length < 12) return;
      let len = T.includes(l.t) ? l.t.length : l.t.includes(T) ? T.length : 0;
      // Righe prese a metà: il testo incollato finisce dentro la riga, o comincia a metà riga.
      for (let m = l.t.length - 1; !len && m >= 12; m--) if (T.endsWith(l.t.slice(0, m)) || T.startsWith(l.t.slice(-m))) len = m;
      if (len) hits.push({ page: n, i, y: l.y, h: l.h, len });
    });
  }
  if (!hits.length) return null;
  // Gruppi di righe vicine (al massimo 3 righe saltate, o il passaggio alla pagina dopo): tengo il più grande.
  const groups = [[hits[0]]];
  for (const h of hits.slice(1)) {
    const g = groups[groups.length - 1], p = g[g.length - 1];
    if ((h.page === p.page && h.i - p.i <= 4) || (h.page === p.page + 1 && h.i <= 4)) g.push(h); else groups.push([h]);
  }
  const best = groups.sort((a, b) => b.reduce((s, h) => s + h.len, 0) - a.reduce((s, h) => s + h.len, 0))[0];
  const a = best[0], b = best[best.length - 1];
  return { from: { page: a.page, y: Math.min(1, a.y + 0.008) }, to: { page: b.page, y: Math.min(1, b.y + b.h) } };
}

// Flashcard senza tratto: cerco il paragrafo della sua pagina con più parole in comune con domanda e risposta.
// Se non lo trovo con sicurezza, restituisco tutta la pagina (whole: true).
const STOP = new Set('della delle dello degli dalla dalle dagli nella nelle negli sulla sulle sono come anche quando quale quali questo questa questi queste quello quella cosa cosè sempre perché perche oppure ogni loro essere viene vengono tutto tutti tutte molto ancora però pero dopo prima mentre fino senza verso altro altri altre stesso stessa'.split(' '));
async function locateCardSpot(d, card) {
  const pdf = await getPdf(d.id);
  const words = [...new Set(fold(`${card.q} ${card.a}`).split(/[^\p{L}\p{N}]+/u).filter(w => (w.length >= 4 || /\d/.test(w)) && !STOP.has(w)))];
  if (!words.length) return card.page ? { from: { page: card.page, y: 0.012 }, to: { page: card.page, y: 1 }, whole: true } : null;
  const pagesToTry = card.page ? [card.page] : Array.from({ length: Math.min(pdf.numPages, 300) }, (_, i) => i + 1);
  let best = null;
  for (const n of pagesToTry) {
    const ls = await pdfLines(d, n);
    if (!ls.length) continue;
    const paras = await pdfParagraphs(d, n);
    for (const p of paras) {
      const t = ls.filter(l => l.y + l.h / 2 >= p.top - 0.002 && l.y + l.h / 2 <= p.bottom + 0.002).map(l => l.t).join('');
      if (!t) continue;
      const found = words.filter(w => t.includes(w.replace(/[^\p{L}\p{N}]+/gu, ''))).length;
      const score = found / words.length;
      if (!best || score > best.score) best = { score, found, page: n, p };
    }
  }
  if (best && best.score >= 0.35 && best.found >= 2) return { from: { page: best.page, y: Math.min(1, best.p.top + 0.008) }, to: { page: best.page, y: Math.min(1, best.p.bottom + 0.003) } };
  const pg = card.page || (best && best.score >= 0.5 ? best.page : 0);
  return pg ? { from: { page: pg, y: 0.012 }, to: { page: pg, y: 1 }, whole: true } : null;
}
