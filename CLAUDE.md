# Studio App

Web app personale di studio (HTML/CSS/JS puro, nessuna build). Online su https://studio-app-q6ac.netlify.app (Netlify pubblica da sola ogni push su main di GitHub). **Piano gratuito: ogni push = 15 dei 300 crediti mensili → fare commit locali e `git push` solo quando l'utente dice "carica su Netlify" / "aggiorna il sito".** Per provare in locale: http://localhost:8000 (sul telefono, stessa Wi-Fi: http://<IP del Mac>:8000). Si apre con `python3 -m http.server 8000` nella cartella.
I dati stanno nel `localStorage` del browser (chiave `studio-app-v1`); i file (PDF, HTML dei Word, OCR, miniature) in IndexedDB (`files.js`). Il backup si fa da "Backup" (export/import JSON, include i file).
Sincronizzazione (`sync.js`): Supabase (progetto yxqrxgpwhjoljirdulav, tabella `studio` con tutto il db in `data`, bucket `files` con i file IDB in `<user_id>/<chiave con : → __>.bin|.json`). Vince la copia con `db.updatedAt` più recente. L'app è una PWA (`sw.js`, `manifest.webmanifest`): funziona offline; i file dell'app sono network-first, le librerie CDN cache-first.

L'utente vuole lavorare **sul file originale**, non su una copia del testo: i PDF si mostrano con pdf.js (`pdfview.js`) e si sottolinea sopra (rettangoli normalizzati 0..1 per pagina); le pagine scansionate si evidenziano a zone o si trasformano in testo selezionabile con Tesseract (ita). I Word si mostrano con la loro formattazione (mammoth). L'utente chiederà spesso miglioramenti all'interfaccia.

Funzioni del lettore PDF già fatte: cerca parola (senza accenti) e vai a pagina; zoom (+/−, due dita sul telefono); riprende dal punto lasciato (`studio-pos-<docId>`); il documento scorre nel suo riquadro e la parte sopra si nasconde scorrendo giù; zone col dito tenendo premuto; parole chiave accanto a ogni paragrafo (`drawKeyNotes`: a lato su schermo ≥820px, 🔑 sul margine destro sul telefono; pulsante 🔑 per spegnerle). Paragrafi = righe del testo PDF con spazio più grande del solito (`pdfParagraphs`). La scheda "Parole chiave" è divisa per capitolo (righe "Cap. N"/"Capitolo N", `pdfChapters`), poi una sezione per paragrafo con la pagina. Barra in basso a schede sul telefono. Modalità "✍️ Scrivi note": tocchi la pagina e scrivi un appunto (`d.notes` = {page,x,y,w,size,text,cover}; `cover` = sfondo bianco che copre il testo del PDF per riscriverlo); si sposta trascinandolo, si modifica toccandolo (`drawNotes`/`wireNotes`/`openNoteEditor` in pdfview.js); l'AI delle flashcard legge anche le note. Nel PDF accanto alle flashcard i pezzi che hanno già carte sono fasce verdi con "🃏 N" (tocco = elenco carte): zona = `card.range` (Da qui a qui, o testo incollato ritrovato con `locateExactText`) altrimenti `card.spot` (paragrafo con più parole di domanda+risposta, `locateCardSpot`; `whole` = solo pagina), interruttore `studio-cov-show`.

Tema chiaro/scuro (`theme.js`, caricato nell'<head>): di base Automatico (segue `prefers-color-scheme` del Mac/telefono); in ⚙︎ Impostazioni "🌓 Tema" si sceglie Chiaro o Scuro a mano. La scelta sta in `db.theme` = {mode, at} (sincronizzata, uguale su tutti i dispositivi) e scade al prossimo cambio di tema del sistema (`studio-theme-seen` per dispositivo). CSS: variabili scure sotto `:root[data-theme="dark"]`; le pagine dei PDF restano bianche.

Appunti per materia: nella pagina della materia "＋ Nuovo file di appunti" crea un documento `kind: 'note'` (🗒️) scritto nell'app (`tabNote`: editor con titoli, grassetto, evidenziatore, elenchi; si salva da solo in `d.html`, testo semplice in `d.text` per AI e chat; HTML ripulito con `cleanNoteHtml`). Schede: Appunti, Flashcard, ⚙︎.

Ponte (`ponte.py`, avvio con "Avvia Studio.command" / "(Wi-Fi)", istruzioni in `PONTE.md`): serve l'app su :8000 e gira le richieste AI (`POST /ponte/chiedi`) a Claude Code (`claude -p`, senza strumenti) così l'AI usa il piano mensile dell'utente invece della chiave API. In ⚙︎ Impostazioni: modalità `studio-ai-mode` = `ponte`|`api`; dal telefono serve il codice (`studio-ponte-codice`, sul Mac in `~/.studio-ponte-codice`). Il piano è personale: non condividerlo.

## Il metodo di studio dell'utente (l'app deve seguirlo)
1. Incolla un testo (appunti, libro, dispensa) e lo legge.
2. Sottolinea le parole chiave.
3. Rilegge solo le parole chiave per richiamare i concetti.
4. Scrive flashcard e le ripassa con ripetizione spaziata: stesso giorno, +1 giorno, +3, +7, +30 (intervalli contati dall'ultimo ripasso).

## Regole sulle flashcard
- L'utente scrive le flashcard a mano (per insegnare il suo stile) e ora può anche generarle con "✨ Genera con AI" (`ai.js`, Claude via API dal browser, chiave in ⚙︎ Impostazioni, localStorage `studio-api-key`; esempi di stile extra in `studio-style-examples`). Le carte generate hanno `ai: true` e non vengono usate come esempi di stile.
- "✂️ Ritaglia la risposta dal PDF": trascrive le parole esatte del riquadro (testo PDF o OCR); con la chiave, l'AI tiene solo la parte coerente con la domanda, e il codice verifica che ogni pezzo sia copiato alla lettera.
- Lo stile dell'utente è in `stile.js` (ricavato dalle sue flashcard Notion a toggle, pagina "ECONOMIA AZIENDALE" nello spazio Natz's Space): domande brevi spesso doppie, definizioni quasi letterali, resto compresso con = e →, elenchi con esempi, numeri sempre presenti.
- Le flashcard generate: devono coprire la TOTALITÀ delle informazioni del testo, senza dare nulla per scontato. Prima di proporne, studiare le carte già scritte dall'utente (domanda/risposta, lunghezza, formulazione) e imitarne lo stile.

## Idee future (non ancora fatte)
Piano di studio con esami, statistiche del timer (il pomodoro c'è già: `timer.js`, nella barra in alto, durate in ⚙︎ Impostazioni, stato in `studio-pomodoro`), riassunti/quiz dagli appunti, schemi visivi dei concetti, sincronizzazione Mac/telefono.
