'use strict';
/* Collegamento a Claude (API di Anthropic) direttamente dal browser.
   La chiave API la inserisci tu in Impostazioni e resta solo in questo browser. */

const AI_KEY = 'studio-api-key';
const AI_STYLE = 'studio-style-examples';
const AI_MODEL = 'claude-opus-5-5';
// I SUM sono anteprime da leggere prima di studiare: Sonnet basta e costa la metà (e pesa meno sui limiti del piano).
const SUM_MODEL = 'claude-sonnet-5-5';
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.9.0/+esm';

function aiKey() { try { return localStorage.getItem(AI_KEY) || ''; } catch (e) { return ''; } }
function aiStyleNotes() { try { return localStorage.getItem(AI_STYLE) || ''; } catch (e) { return ''; } }
/* Come l'app usa Claude:
   'api'   = chiave API (si paga a consumo, funziona ovunque);
   'ponte' = il tuo piano mensile, tramite il ponte sul Mac (ponte.py): funziona solo con lo Studio aperto da lì. */
const AI_MODE = 'studio-ai-mode', PONTE_CODE = 'studio-ponte-codice';
function aiMode() { try { return localStorage.getItem(AI_MODE) === 'ponte' ? 'ponte' : 'api'; } catch (e) { return 'api'; } }
function ponteCode() { try { return localStorage.getItem(PONTE_CODE) || ''; } catch (e) { return ''; } }
const ponteLocal = () => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const aiReady = () => (aiMode() === 'ponte' ? (ponteLocal() || !!ponteCode()) : !!aiKey());

class PonteError extends Error {}
async function pontePost(body) {
  let res;
  try {
    res = await fetch('/ponte/chiedi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Ponte-Codice': ponteCode() },
      body: JSON.stringify(body)
    });
  } catch (e) {
    throw new PonteError('il ponte non risponde: sul Mac fai doppio clic su "Avvia Studio.command" e apri lo Studio da lì.');
  }
  if (res.status === 404 || res.status === 405 || res.status === 501) {
    throw new PonteError('questo Studio non è aperto dal ponte: sul Mac fai doppio clic su "Avvia Studio.command" e usa l\'indirizzo che ti mostra.');
  }
  if (!res.ok) {
    let msg = 'errore del ponte (' + res.status + ')';
    try { msg = (await res.json()).error || msg; } catch (e) { /* ok */ }
    throw new PonteError(msg);
  }
  return res;
}
// Con il ponte mando solo testo: le pagine scansionate devono essere già trasformate in testo (🔍).
function blocksToText(content) {
  return content.map(b => b.type === 'text' ? b.text
    : '[Qui c\'era l\'immagine di una pagina scansionata: con il piano mensile non la posso leggere. Lo studente può trasformarla in testo con "🔍 Riconosci il testo".]').join('\n\n');
}

let sdkModule = null, aiClientCache = null, aiClientKey = null;
async function aiClient() {
  const key = aiKey();
  if (!key) throw new Error('manca la chiave API: aggiungila in ⚙︎ Impostazioni');
  if (!sdkModule) sdkModule = await import(SDK_URL);
  if (!aiClientCache || aiClientKey !== key) {
    const Anthropic = sdkModule.default || sdkModule.Anthropic;
    aiClientCache = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
    aiClientKey = key;
  }
  return aiClientCache;
}

// Messaggi d'errore comprensibili.
function aiErrorMessage(e) {
  if (e instanceof PonteError) return e.message;
  const m = sdkModule || {};
  if (m.AuthenticationError && e instanceof m.AuthenticationError) return 'la chiave API non è valida. Controllala in ⚙︎ Impostazioni.';
  if (m.PermissionDeniedError && e instanceof m.PermissionDeniedError) return 'la chiave API non ha i permessi necessari.';
  if (m.RateLimitError && e instanceof m.RateLimitError) return 'troppe richieste in poco tempo: riprova tra un minuto.';
  if (m.BadRequestError && e instanceof m.BadRequestError) return 'richiesta rifiutata (' + (e.message || 'errore') + '). Se parla di credito, ricarica il credito sulla console di Anthropic.';
  if (m.APIConnectionError && e instanceof m.APIConnectionError) return 'non riesco a collegarmi: controlla la connessione a internet.';
  if (m.APIError && e instanceof m.APIError) return 'errore del servizio (' + (e.status || '?') + '): riprova più tardi.';
  return e && e.message ? e.message : String(e);
}

/**
 * Chiede a Claude una risposta in JSON che rispetta lo schema.
 * content: blocchi del messaggio (testo e immagini).
 */
async function aiJson({ system, content, schema, effort = 'high', maxTokens = 64000, onProgress, model = AI_MODEL }) {
  if (aiMode() === 'ponte') {
    onProgress && onProgress(0);
    const res = await (await pontePost({ system, prompt: blocksToText(content), schema, effort, model })).json();
    if (res.json) return res.json;
    const t = (res.text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    try { return JSON.parse(t); } catch (e) { throw new Error('Claude non ha risposto nel formato giusto: riprova.'); }
  }
  const client = await aiClient();
  const stream = client.beta.messages.stream({
    model,
    max_tokens: maxTokens,
    // Se il modello rifiuta per un falso allarme dei filtri di sicurezza, l'API riprova su un altro modello.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort, format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content }]
  });
  if (onProgress) {
    let n = 0;
    stream.on('text', delta => { n += delta.length; onProgress(n); });
  }
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('Claude non ha voluto elaborare questo testo.');
  if (msg.stop_reason === 'max_tokens') throw new Error('il risultato era troppo lungo: prova con meno pagine alla volta.');
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(text);
}

/* ---------- Esempi del tuo stile ---------- */
function styleExamples(limit = 40) {
  const mine = db.cards.filter(c => !c.ai && (c.q || '').trim() && (c.a || '').trim())
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, limit);
  const notes = aiStyleNotes().trim();
  const card = c => `<flashcard>\nDOMANDA: ${c.q}\nRISPOSTA: ${c.a}\n</flashcard>`;
  let out = '';
  // Stile ricavato dalle carte di Notion (stile.js), poi le carte scritte nell'app.
  if (typeof STYLE_GUIDE !== 'undefined') out += `<come_scrive_le_flashcard>\n${STYLE_GUIDE}\n</come_scrive_le_flashcard>\n\n`;
  if (typeof STYLE_CARDS !== 'undefined') out += STYLE_CARDS.map(card).join('\n') + '\n';
  if (mine.length) out += mine.map(card).join('\n');
  if (notes) out += (out ? '\n\n' : '') + `<note_e_esempi_dello_studente>\n${notes}\n</note_e_esempi_dello_studente>`;
  return out;
}

/* ---------- 1) Risposta con le parole esatte del ritaglio ---------- */
const norm = s => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-').trim();

async function aiExactAnswer(question, source) {
  const res = await aiJson({
    effort: 'low',
    maxTokens: 8000,
    system: 'Aiuti uno studente a scrivere la risposta di una flashcard copiando le parole esatte da un brano del suo libro o dispensa. ' +
      'Non riformuli, non riassumi, non aggiungi nulla: copi parola per parola. Scrivi in italiano.',
    content: [{ type: 'text', text:
      `<domanda>${question}</domanda>\n<brano>${source}</brano>\n\n` +
      'Dal brano, copia la parte che risponde alla domanda, con le stesse identiche parole (stessa punteggiatura). ' +
      'Togli solo le frasi che non c\'entrano con la domanda. Se servono pezzi non vicini tra loro, separali con " … ". ' +
      'Se la risposta è tutto il brano, copialo tutto. Se il brano non risponde alla domanda, metti found = false e copia comunque il brano.' }],
    schema: {
      type: 'object',
      properties: { answer: { type: 'string' }, found: { type: 'boolean' } },
      required: ['answer', 'found'],
      additionalProperties: false
    }
  });
  // Controllo che ogni pezzo sia davvero copiato dal brano (niente parole inventate).
  const src = norm(source);
  const parts = res.answer.split('…').map(p => norm(p.replace(/^\.\.\.|\.\.\.$/g, ''))).filter(Boolean);
  const exact = parts.length > 0 && parts.every(p => src.includes(p));
  return { answer: exact ? res.answer.trim() : source, found: res.found, exact };
}

/* ---------- 2) Genera flashcard da un documento ---------- */
async function pageImageBlock(pdf, n) {
  const page = await pdf.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(2, 1400 / base.width) });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] } };
}

// Prepara il contenuto del documento (testo per pagina; immagine per le pagine scansionate).
// cut (facoltativo): { fromY, toY } per tenere solo un paragrafo: sulla prima pagina dal suo titolo in giù,
// sull'ultima fino al titolo successivo (toY null = tutta la pagina). Valori 0..1 dall'alto della pagina.
async function docContentForAI(d, from, to, onStatus, cut) {
  if (d.kind === 'note') return noteContentForAI(d);
  if (d.kind !== 'pdf') {
    let text = d.text || '';
    if (d.kind === 'word' && !text) text = htmlToText(await IDB.get('html:' + d.id) || '');
    return { blocks: [{ type: 'text', text: `<documento titolo="${d.title}">\n${text}\n</documento>` }], images: 0 };
  }
  const pdf = await getPdf(d.id);
  const blocks = [];
  let images = 0;
  for (let n = from; n <= to; n++) {
    onStatus && onStatus(`Preparo pagina ${n} di ${to}…`);
    const page = await pdf.getPage(n);
    const tc = await page.getTextContent();
    const lo = cut && n === from ? cut.fromY - 0.004 : -1, hi = cut && n === to && cut.toY != null ? cut.toY - 0.002 : 2;
    const inside = y => y >= lo && y < hi;
    let items = tc.items;
    if (lo > -1 || hi < 2) {
      const vp = page.getViewport({ scale: 1 });
      items = items.filter(i => !i.str.trim() ? true : inside(itemTopY(i, vp)));
    }
    let text = items.map(i => i.str + (i.hasEOL ? '\n' : '')).join('').trim();
    if (!text) {
      const words = await IDB.get(`ocr:${d.id}:${n}`);
      if (words && words.length) text = words.filter(w => inside(w.y)).map(w => w.t).join(' ');
    }
    const kws = d.highlights.filter(h => h.page === n && h.text && h.rects.some(r => inside(r.y))).map(h => h.text);
    const notes = (d.notes || []).filter(x => x.page === n && x.text && inside(x.y)).map(x => x.text.trim());
    const kwLine = (kws.length ? `\n<parole_chiave_sottolineate>${kws.join(' | ')}</parole_chiave_sottolineate>` : '') +
      (notes.length ? `\n<appunti_scritti_dallo_studente_sulla_pagina>\n${notes.join('\n---\n')}\n</appunti_scritti_dallo_studente_sulla_pagina>` : '');
    if (text) {
      blocks.push({ type: 'text', text: `<pagina numero="${n}">\n${text}${kwLine}\n</pagina>` });
    } else {
      blocks.push({ type: 'text', text: `<pagina numero="${n}">(pagina scansionata: il contenuto è nell'immagine che segue)${kwLine}</pagina>` });
      blocks.push(await pageImageBlock(pdf, n));
      images++;
    }
  }
  return { blocks, images };
}

// Appunti: testo (con tabelle, schemi e testo letto nelle foto) + parole chiave; con la chiave API anche le foto vere.
async function noteContentForAI(d) {
  const kws = typeof noteKeywords === 'function' ? noteKeywords(d).map(k => k.text) : [];
  const blocks = [{ type: 'text', text: `<appunti_dello_studente titolo="${d.title}">\n${d.text || ''}\n</appunti_dello_studente>` +
    (kws.length ? `\n<parole_chiave_sottolineate>${kws.join(' | ')}</parole_chiave_sottolineate>` : '') }];
  let images = 0;
  if (aiMode() !== 'ponte') {
    for (const id of (d.imgs || []).slice(0, 12)) {
      const url = await IDB.get(imgKey(d.id, id));
      if (!url || !/^data:image\/(jpeg|png|webp|gif);base64,/.test(url)) continue;
      const [head, data] = url.split(',');
      blocks.push({ type: 'text', text: `Foto ${++images} degli appunti:` });
      blocks.push({ type: 'image', source: { type: 'base64', media_type: head.slice(5, head.indexOf(';')), data } });
    }
  }
  return { blocks, images };
}

/* ---------- Schemi e tabelle su misura dagli appunti ---------- */
const VISUAL_SCHEMAS = {
  table: { type: 'object', properties: { title: { type: 'string' }, headers: { type: 'array', items: { type: 'string' } },
    rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } } }, required: ['title', 'headers', 'rows'], additionalProperties: false },
  map: { type: 'object', properties: { title: { type: 'string' },
    nodes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'], additionalProperties: false } },
    edges: { type: 'array', items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to', 'label'], additionalProperties: false } } },
    required: ['title', 'nodes', 'edges'], additionalProperties: false },
  tree: { type: 'object', properties: { title: { type: 'string' },
    nodes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' }, parent: { type: 'string' } }, required: ['id', 'text', 'parent'], additionalProperties: false } } },
    required: ['title', 'nodes'], additionalProperties: false },
  steps: { type: 'object', properties: { title: { type: 'string' }, steps: { type: 'array', items: { type: 'string' } } }, required: ['title', 'steps'], additionalProperties: false }
};
const VISUAL_HOW = {
  table: 'una TABELLA di confronto o riepilogo: intestazioni = cosa si confronta, righe = gli elementi; celle brevi (parole chiave, numeri, formule con = e →).',
  map: 'una MAPPA CONCETTUALE: 4-14 riquadri (text breve, max 8 parole) e frecce from→to con label brevissima che dice il legame (es. "comprende", "causa", "si divide in"; vuota se ovvia). id brevi tipo "a","b".',
  tree: 'uno SCHEMA AD ALBERO: un nodo radice (parent "") col concetto principale, poi rami e sottorami (parent = id del padre); testi brevi, max 8 parole; al massimo 4 livelli.',
  steps: 'uno SCHEMA A PASSAGGI: la sequenza ordinata (fasi, procedimento, cause → effetti), 3-10 passaggi brevi.'
};
async function aiNoteVisual(d, kind, wish, picked) {
  const system = `Sei il tutor di uno studente universitario italiano. Crei ${VISUAL_HOW[kind]}
Regole:
- Usa SOLO le informazioni presenti negli appunti dello studente (o nella parte selezionata). Non inventare.
- Scrivi in italiano, compresso come fa lo studente: parole chiave, = e →, numeri sempre presenti.
- title: titolo breve dello schema.
- Se lo studente chiede qualcosa di preciso, fai esattamente quello.`;
  const { blocks } = await noteContentForAI(d);
  if (picked) blocks.push({ type: 'text', text: `<parte_selezionata>\n${picked}\n</parte_selezionata>\nUsa questa parte (il resto degli appunti solo come contesto).` });
  blocks.push({ type: 'text', text: wish ? `Richiesta dello studente: ${wish}` : 'Crea lo schema più utile per studiare questi appunti.' });
  const r = await aiJson({ system, content: blocks, schema: VISUAL_SCHEMAS[kind], effort: 'medium', maxTokens: 16000 });
  const title = String(r.title || '').trim();
  if (kind === 'table') {
    const w = Math.max(1, (r.headers || []).length, ...(r.rows || []).map(x => x.length));
    const fix = row => Array.from({ length: w }, (_, i) => String(row[i] == null ? '' : row[i]));
    const table = [fix(r.headers || []), ...(r.rows || []).map(fix)];
    if (table.length < 2) throw new Error('Claude non ha trovato abbastanza informazioni per una tabella.');
    return { title, table };
  }
  let schema;
  if (kind === 'steps') schema = { type: 'steps', title, items: r.steps || [] };
  if (kind === 'map') {
    const nodes = (r.nodes || []).map((n, i) => ({ id: String(n.id || i).replace(/[^a-z0-9]/gi, '') || 'n' + i, t: n.text }));
    const ids = new Map((r.nodes || []).map((n, i) => [String(n.id), nodes[i].id]));
    const edges = (r.edges || []).filter(e => ids.has(String(e.from)) && ids.has(String(e.to))).map(e => ({ a: ids.get(String(e.from)), b: ids.get(String(e.to)), t: e.label || '' }));
    schema = { type: 'map', title, nodes: autoLayoutMap(nodes, edges), edges };
  }
  if (kind === 'tree') {
    const ns = (r.nodes || []).map(n => ({ id: String(n.id), t: n.text, p: String(n.parent || ''), c: [] }));
    const byId = new Map(ns.map(n => [n.id, n]));
    let roots = [];
    ns.forEach(n => { const p = n.p && n.p !== n.id && byId.get(n.p); if (p) p.c.push(n); else roots.push(n); });
    const strip = n => ({ t: n.t, c: n.c.map(strip) });
    const root = roots.length === 1 ? strip(roots[0]) : { t: title || 'Schema', c: roots.map(strip) };
    schema = { type: 'tree', title: roots.length === 1 ? title : '', root };
  }
  const ok = schemaParse(schema);
  if (!ok) throw new Error('Claude non ha trovato abbastanza informazioni per questo schema.');
  return { title, schema: ok };
}

const CARDS_SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        properties: { q: { type: 'string' }, a: { type: 'string' }, page: { type: 'integer' } },
        required: ['q', 'a', 'page'],
        additionalProperties: false
      }
    }
  },
  required: ['cards'],
  additionalProperties: false
};

// part (facoltativo), per fare le flashcard di un pezzo solo:
//  - { fromY, toY, label, range, existing }: tratto del PDF "da qui a qui" (dalla pagina from, altezza fromY, alla pagina to, altezza toY);
//  - { text, label, existing }: testo incollato.
// existing = carte già fatte su quel pezzo (da non ripetere); range viene salvato sulle carte per riconoscere i doppioni.
async function aiGenerateCards(d, from, to, onStatus, part) {
  let blocks, images = 0;
  if (part && part.text != null) {
    blocks = [{ type: 'text', text: `<testo_incollato documento="${d.title}">\n${part.text}\n</testo_incollato>` }];
  } else {
    ({ blocks, images } = await docContentForAI(d, from, to, onStatus, part ? { fromY: part.fromY, toY: part.toY } : null));
  }
  const style = styleExamples();
  const existing = (part && part.existing ? part.existing : cardsOfDoc(d.id).filter(c => d.kind !== 'pdf' || !c.page || (c.page >= from && c.page <= to)))
    .slice(-150).map(c => `- ${c.q}`).join('\n');
  if (part) blocks.unshift({ type: 'text', text: `Fai le flashcard SOLO di questo pezzo (${part.label}), non del resto del documento.` });
  const instructions =
    'Crea le flashcard per studiare questo materiale.\n\n' +
    'Regole importanti:\n' +
    '1. Le flashcard devono coprire TUTTE le informazioni del testo, senza dare nulla per scontato: definizioni, elenchi (ogni voce), classificazioni, cause ed effetti, dati, formule, esempi, eccezioni, relazioni tra concetti. Chi studia solo dalle carte deve poter sapere tutto ciò che c\'è nel testo.\n' +
    '2. Le definizioni usano le parole esatte del testo; il resto è scritto in modo compatto come fa lo studente. Non aggiungere informazioni che il testo non contiene e non perdere numeri, date, fonti ed esempi.\n' +
    '3. Le parole chiave sottolineate dallo studente sono i punti a cui tiene di più: devono comparire tutte. Anche gli appunti che lo studente ha scritto sulla pagina fanno parte del materiale (se un appunto corregge il testo, vale l\'appunto).\n' +
    '4. ' + (style ? 'Imita lo stile delle flashcard scritte dallo studente qui sotto: come formula le domande, quanto sono lunghe le risposte, come tratta gli elenchi.' : 'Domande chiare e dirette, una informazione per carta (un elenco può stare in una sola carta).') + '\n' +
    '5. Scrivi in italiano. Per ogni carta indica in "page" il numero della pagina da cui viene' + (d.kind === 'pdf' && !(part && part.text != null) ? '.' : ' (usa 0).') + '\n' +
    (existing ? '6. Lo studente ha già queste carte: non ripeterle.\n<carte_esistenti>\n' + existing + '\n</carte_esistenti>\n' : '') +
    (style ? `\n<stile_dello_studente>\n${style}\n</stile_dello_studente>\n` : '');
  onStatus && onStatus(`Claude sta leggendo ${part ? part.label : d.kind === 'pdf' ? `le pagine ${from}–${to}` : 'il documento'}${images ? ` (${images} scansionate)` : ''} e scrive le flashcard…`);
  const res = await aiJson({
    effort: 'high',
    system: 'Sei un tutor che prepara flashcard per uno studente universitario italiano che usa la ripetizione spaziata.',
    content: [...blocks, { type: 'text', text: instructions }],
    schema: CARDS_SCHEMA,
    onProgress: n => onStatus && onStatus(`Claude sta scrivendo le flashcard… (${Math.round(n / 1000)}k caratteri)`)
  });
  return res.cards.filter(c => c.q.trim() && c.a.trim()).map(c => ({ ...c, page: part && part.text != null ? (part.page || 0) : c.page, ...(part && part.range ? { range: part.range } : {}) }));
}

/* ---------- Riformula una sola flashcard ---------- */
// Rilegge il pezzo da cui viene la carta (tratto "da qui a qui", la sua pagina, o il documento) e la riscrive.
// wish = cosa vuole cambiare lo studente (facoltativo).
async function aiReformulateCard(d, card, wish, onStatus) {
  let blocks = [];
  if (d.kind === 'pdf' && card.range && card.range.from && card.range.to) {
    ({ blocks } = await docContentForAI(d, card.range.from.page, card.range.to.page, onStatus,
      { fromY: Math.max(0, card.range.from.y - 0.012), toY: Math.min(1, card.range.to.y + 0.004) }));
  } else if (d.kind === 'pdf' && card.page) {
    ({ blocks } = await docContentForAI(d, card.page, card.page, onStatus));
  } else if (d.kind !== 'pdf') {
    ({ blocks } = await docContentForAI(d, 1, 1, onStatus));
    blocks = blocks.map(b => b.type === 'text' && b.text.length > 120000 ? { ...b, text: b.text.slice(0, 120000) + '\n…' } : b);
  }
  const style = styleExamples(25);
  const instructions =
    'Lo studente non è soddisfatto di questa flashcard e vuole una versione riformulata.\n\n' +
    `<flashcard_attuale>\nDOMANDA: ${card.q}\nRISPOSTA: ${card.a}\n</flashcard_attuale>\n\n` +
    (wish && wish.trim() ? `<cosa_vuole_cambiare>\n${wish.trim()}\n</cosa_vuole_cambiare>\nSegui questa richiesta prima di tutto.\n\n` : 'Non ha detto cosa non va: rendila più chiara e più fedele al testo, con una formulazione diversa da quella attuale.\n\n') +
    'Regole:\n' +
    '1. Riscrivi UNA sola flashcard sullo stesso argomento. Non perdere informazioni della carta attuale (numeri, voci di elenco, esempi), a meno che lo studente chieda di toglierle.\n' +
    '2. ' + (blocks.length ? 'Controlla sul testo qui sopra: le definizioni con le parole esatte del testo, niente informazioni che il testo non contiene.' : 'Non aggiungere informazioni nuove.') + '\n' +
    '3. ' + (style ? 'Imita lo stile delle flashcard dello studente qui sotto (come formula le domande, quanto sono lunghe le risposte, = e → per comprimere, elenchi con esempi).' : 'Domanda breve e diretta, risposta compatta.') + '\n' +
    '4. Scrivi in italiano.\n' +
    (style ? `\n<stile_dello_studente>\n${style}\n</stile_dello_studente>\n` : '');
  onStatus && onStatus('Claude sta riformulando la flashcard…');
  const res = await aiJson({
    effort: 'medium',
    maxTokens: 8000,
    system: 'Sei un tutor che prepara flashcard per uno studente universitario italiano che usa la ripetizione spaziata.',
    content: [...blocks, { type: 'text', text: instructions }],
    schema: {
      type: 'object',
      properties: { q: { type: 'string' }, a: { type: 'string' } },
      required: ['q', 'a'],
      additionalProperties: false
    }
  });
  if (!res || !(res.q || '').trim() || !(res.a || '').trim()) throw new Error('Claude ha risposto vuoto: riprova.');
  return { q: res.q.trim(), a: res.a.trim() };
}

async function aiTestKey() {
  if (aiMode() === 'ponte') {
    const res = await (await pontePost({ system: 'Rispondi in italiano.', prompt: 'Rispondi solo: ok', effort: 'low' })).json();
    return /ok/i.test(res.text || '');
  }
  const client = await aiClient();
  const msg = await client.messages.create({
    model: AI_MODEL, max_tokens: 1024,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'Rispondi solo: ok' }]
  });
  return msg.stop_reason !== 'refusal';
}

/* ---------- 3) SUM: anteprima di un capitolo prima di studiarlo ---------- */
const SUM_SCHEMA = {
  type: 'object',
  properties: {
    panoramica: { type: 'string' },
    cosa_troverai: {
      type: 'array',
      items: {
        type: 'object',
        properties: { argomento: { type: 'string' }, descrizione: { type: 'string' } },
        required: ['argomento', 'descrizione'],
        additionalProperties: false
      }
    },
    concetti_chiave: { type: 'array', items: { type: 'string' } },
    difficolta: { type: 'integer', enum: [1, 2, 3, 4, 5] },
    difficolta_perche: { type: 'string' },
    prima_di_iniziare: { type: 'string' },
    come_studiarlo: { type: 'string' },
    minuti: { type: 'integer' }
  },
  required: ['panoramica', 'cosa_troverai', 'concetti_chiave', 'difficolta', 'difficolta_perche', 'prima_di_iniziare', 'come_studiarlo', 'minuti'],
  additionalProperties: false
};
const SUM_MAX_PAGES = 60;

// Legge le pagine del capitolo e prepara la "mappa" di quello che lo studente troverà.
async function aiChapterSum(d, chapter, from, to, onStatus) {
  const last = Math.min(to, from + SUM_MAX_PAGES - 1);
  const { blocks, images } = await docContentForAI(d, from, last, onStatus);
  const instructions =
    `Lo studente sta per studiare il capitolo "${chapter}" (pagine ${from}–${last}) e vuole sapere PRIMA di leggerlo cosa troverà e quanto è impegnativo.\n\n` +
    'Non scrivere un riassunto che sostituisce la lettura: scrivi una guida all\'ingresso nel capitolo, concisa ma esaustiva (deve toccare tutti gli argomenti del capitolo).\n' +
    '- "panoramica": 2–3 frasi. Di cosa parla il capitolo, a quale domanda risponde, perché è importante nel percorso del libro.\n' +
    '- "cosa_troverai": gli argomenti nell\'ordine in cui compaiono (da 3 a 8). Per ognuno una frase che dice cosa troverà (definizioni, classificazioni, formule, esempi, dati, schemi), non la spiegazione completa.\n' +
    '- "concetti_chiave": da 4 a 10 termini o nozioni che dovrà saper definire, con le parole del testo.\n' +
    '- "difficolta": da 1 (facile: descrittivo, pochi termini nuovi) a 5 (molto difficile: tanti concetti astratti, formule o calcoli, collegamenti con altri capitoli). "difficolta_perche": una frase che motiva il voto indicando le parti più impegnative.\n' +
    '- "prima_di_iniziare": cosa conviene avere chiaro prima (concetti di capitoli precedenti o di base). Una frase; se non serve nulla dillo.\n' +
    '- "come_studiarlo": un consiglio pratico e specifico per questo capitolo (cosa sottolineare, dove fermarsi a fare flashcard, cosa schematizzare). Una o due frasi.\n' +
    '- "minuti": stima realistica del tempo di prima lettura con sottolineatura.\n\n' +
    'Scrivi in italiano, frasi brevi e dirette, rivolgendoti allo studente con il tu. Non inventare nulla che non sia nelle pagine.' +
    (last < to ? `\nNota: per lunghezza ti mando solo le prime ${SUM_MAX_PAGES} pagine del capitolo (che arriva a pagina ${to}).` : '');
  onStatus && onStatus(`Claude legge le pagine ${from}–${last}${images ? ` (${images} scansionate)` : ''} e prepara il SUM…`);
  const res = await aiJson({
    model: SUM_MODEL,
    effort: 'medium',
    maxTokens: 16000,
    system: 'Sei un tutor che prepara uno studente universitario italiano allo studio di un capitolo, prima che lo legga.',
    content: [...blocks, { type: 'text', text: instructions }],
    schema: SUM_SCHEMA,
    onProgress: n => onStatus && onStatus(`Claude sta scrivendo il SUM… (${Math.round(n / 100) / 10}k caratteri)`)
  });
  return { ...res, from, to: last, at: Date.now() };
}

/* ---------- 4) Chat con Claude sul documento che stai studiando ---------- */
// Il testo di tutto il documento lo preparo una volta sola; con la cache dell'API le domande dopo la prima costano molto meno.
const chatDocCache = new Map();
async function chatDocText(d, onStatus) {
  if (chatDocCache.has(d.id)) return chatDocCache.get(d.id);
  let text;
  if (d.kind !== 'pdf') {
    text = d.text || '';
    if (d.kind === 'word' && !text) text = htmlToText(await IDB.get('html:' + d.id) || '');
  } else {
    const pdf = await getPdf(d.id);
    const parts = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      if (onStatus && n % 10 === 1) onStatus(`Leggo il documento… (pagina ${n} di ${pdf.numPages})`);
      const tc = await (await pdf.getPage(n)).getTextContent();
      let t = tc.items.map(i => i.str + (i.hasEOL ? '\n' : '')).join('').trim();
      if (!t) {
        const words = await IDB.get(`ocr:${d.id}:${n}`);
        t = words && words.length ? words.map(w => w.t).join(' ') : '(pagina scansionata non ancora trasformata in testo: il contenuto non è disponibile)';
      }
      parts.push(`<pagina numero="${n}">\n${t}\n</pagina>`);
    }
    text = parts.join('\n');
  }
  chatDocCache.set(d.id, text);
  return text;
}

/**
 * Risponde a una domanda sul documento. history: [{ role: 'user'|'assistant', text }], l'ultima è la domanda.
 * ctx: { page } pagina che lo studente sta guardando. onText: riceve la risposta man mano che arriva.
 */
async function aiChat(d, history, ctx, onText, onStatus) {
  const ponte = aiMode() === 'ponte';
  const client = ponte ? null : await aiClient();
  const docText = await chatDocText(d, onStatus);
  const kws = d.highlights.filter(h => h.text && !h.zone)
    .sort((a, b) => (a.page || 0) - (b.page || 0) || (a.s || 0) - (b.s || 0))
    .map(h => (h.page ? `p.${h.page}: ` : '') + h.text).join(' | ');
  const system = [
    { type: 'text', text:
      'Sei il tutor di uno studente universitario italiano mentre studia il documento qui sotto. ' +
      'Rispondi in italiano, in modo chiaro e conciso (di solito poche frasi o un breve elenco), dando del tu. ' +
      'Basati prima di tutto sul documento e indica le pagine ("pag. N") da cui prendi le informazioni. ' +
      'Se la domanda va oltre il documento puoi usare le tue conoscenze, ma dillo esplicitamente ("Il testo non lo dice, ma…"). ' +
      'Se lo studente ti chiede di spiegare una frase, spiegala con parole semplici e un esempio concreto. ' +
      'Non inventare dati, numeri o citazioni che non ci sono.' },
    { type: 'text', text: `<documento titolo="${d.title}">\n${docText}\n</documento>`, cache_control: { type: 'ephemeral' } }
  ];
  const recent = history.slice(-20);
  const messages = recent.map((m, i) => ({
    role: m.role,
    content: i === recent.length - 1 && m.role === 'user'
      ? `${ctx && ctx.page ? `[Sto guardando pagina ${ctx.page}.]\n` : ''}${kws ? `[Le mie parole chiave sottolineate: ${kws}]\n` : ''}\n${m.text}`
      : m.text
  }));
  onStatus && onStatus('Claude sta pensando…');
  if (ponte) {
    // Con il ponte: tutta la conversazione in un unico testo, la risposta arriva a pezzi (una riga JSON per pezzo).
    const talk = recent.map((m, i) => `<${m.role === 'user' ? 'studente' : 'tutor'}>\n${messages[i].content}\n</${m.role === 'user' ? 'studente' : 'tutor'}>`).join('\n\n');
    const res = await pontePost({ system: system[0].text, prompt: `${system[1].text}\n\n<conversazione>\n${talk}\n</conversazione>\n\nRispondi all'ultimo messaggio dello studente.`, effort: 'low', stream: true });
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '', out = '', done = false;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.error) throw new PonteError(ev.error);
        if (ev.t) { out += ev.t; onText(out); }
        if (ev.done) { done = true; if (!out && ev.text) { out = ev.text; onText(out); } }
      }
    }
    if (!done) throw new PonteError('il ponte si è interrotto prima della fine della risposta.');
    return out;
  }
  const stream = client.messages.stream({
    model: AI_MODEL, max_tokens: 4000, output_config: { effort: 'low' }, system, messages
  });
  let out = '';
  stream.on('text', delta => { out += delta; onText(out); });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('Claude non ha voluto rispondere a questa domanda.');
  return out;
}
