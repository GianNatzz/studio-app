'use strict';
/* Collegamento a Claude (API di Anthropic) direttamente dal browser.
   La chiave API la inserisci tu in Impostazioni e resta solo in questo browser. */

const AI_KEY = 'studio-api-key';
const AI_STYLE = 'studio-style-examples';
const AI_MODEL = 'claude-opus-5-5';
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.9.0/+esm';

function aiKey() { try { return localStorage.getItem(AI_KEY) || ''; } catch (e) { return ''; } }
function aiStyleNotes() { try { return localStorage.getItem(AI_STYLE) || ''; } catch (e) { return ''; } }
const aiReady = () => !!aiKey();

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
async function aiJson({ system, content, schema, effort = 'high', maxTokens = 64000, onProgress }) {
  const client = await aiClient();
  const stream = client.beta.messages.stream({
    model: AI_MODEL,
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
async function docContentForAI(d, from, to, onStatus) {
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
    const tc = await (await pdf.getPage(n)).getTextContent();
    let text = tc.items.map(i => i.str + (i.hasEOL ? '\n' : '')).join('').trim();
    if (!text) {
      const words = await IDB.get(`ocr:${d.id}:${n}`);
      if (words && words.length) text = words.map(w => w.t).join(' ');
    }
    const kws = d.highlights.filter(h => h.page === n && h.text).map(h => h.text);
    const kwLine = kws.length ? `\n<parole_chiave_sottolineate>${kws.join(' | ')}</parole_chiave_sottolineate>` : '';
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

async function aiGenerateCards(d, from, to, onStatus) {
  const { blocks, images } = await docContentForAI(d, from, to, onStatus);
  const style = styleExamples();
  const existing = cardsOfDoc(d.id).filter(c => d.kind !== 'pdf' || !c.page || (c.page >= from && c.page <= to))
    .map(c => `- ${c.q}`).join('\n');
  const instructions =
    'Crea le flashcard per studiare questo materiale.\n\n' +
    'Regole importanti:\n' +
    '1. Le flashcard devono coprire TUTTE le informazioni del testo, senza dare nulla per scontato: definizioni, elenchi (ogni voce), classificazioni, cause ed effetti, dati, formule, esempi, eccezioni, relazioni tra concetti. Chi studia solo dalle carte deve poter sapere tutto ciò che c\'è nel testo.\n' +
    '2. Le definizioni usano le parole esatte del testo; il resto è scritto in modo compatto come fa lo studente. Non aggiungere informazioni che il testo non contiene e non perdere numeri, date, fonti ed esempi.\n' +
    '3. Le parole chiave sottolineate dallo studente sono i punti a cui tiene di più: devono comparire tutte.\n' +
    '4. ' + (style ? 'Imita lo stile delle flashcard scritte dallo studente qui sotto: come formula le domande, quanto sono lunghe le risposte, come tratta gli elenchi.' : 'Domande chiare e dirette, una informazione per carta (un elenco può stare in una sola carta).') + '\n' +
    '5. Scrivi in italiano. Per ogni carta indica in "page" il numero della pagina da cui viene' + (d.kind === 'pdf' ? '.' : ' (usa 0).') + '\n' +
    (existing ? '6. Lo studente ha già queste carte: non ripeterle.\n<carte_esistenti>\n' + existing + '\n</carte_esistenti>\n' : '') +
    (style ? `\n<stile_dello_studente>\n${style}\n</stile_dello_studente>\n` : '');
  onStatus && onStatus(`Claude sta leggendo ${d.kind === 'pdf' ? `le pagine ${from}–${to}` : 'il documento'}${images ? ` (${images} scansionate)` : ''} e scrive le flashcard…`);
  const res = await aiJson({
    effort: 'high',
    system: 'Sei un tutor che prepara flashcard per uno studente universitario italiano che usa la ripetizione spaziata.',
    content: [...blocks, { type: 'text', text: instructions }],
    schema: CARDS_SCHEMA,
    onProgress: n => onStatus && onStatus(`Claude sta scrivendo le flashcard… (${Math.round(n / 1000)}k caratteri)`)
  });
  return res.cards.filter(c => c.q.trim() && c.a.trim());
}

async function aiTestKey() {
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
    effort: 'medium',
    maxTokens: 16000,
    system: 'Sei un tutor che prepara uno studente universitario italiano allo studio di un capitolo, prima che lo legga.',
    content: [...blocks, { type: 'text', text: instructions }],
    schema: SUM_SCHEMA,
    onProgress: n => onStatus && onStatus(`Claude sta scrivendo il SUM… (${Math.round(n / 100) / 10}k caratteri)`)
  });
  return { ...res, from, to: last, at: Date.now() };
}
