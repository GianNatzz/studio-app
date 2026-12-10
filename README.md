# Studio

Web app per studiare con il mio metodo: leggo il testo, sottolineo le parole chiave, le ripasso e poi fisso tutto con flashcard a ripetizione spaziata. L'ho progettata partendo da come studio davvero e sviluppata con Claude Code.

## Cosa fa

- **Lavora sui file originali**: apre PDF e Word così come sono. Si sottolinea direttamente sulla pagina e le pagine scansionate diventano testo selezionabile con l'OCR.
- **Parole chiave**: ogni sottolineatura diventa una parola chiave, raccolta per capitolo e paragrafo, così il ripasso è veloce.
- **Flashcard con ripetizione spaziata**: ripasso lo stesso giorno, poi dopo 1, 3, 7 e 30 giorni.
- **AI integrata (Claude)**: genera flashcard che imitano il mio stile, ritaglia le risposte dal PDF parola per parola, crea tabelle, mappe e schemi dagli appunti e ha una chat sul materiale.
- **Appunti per materia**: con titoli, colori, tabelle, schemi e foto.
- **Ovunque**: si installa come app (PWA), funziona offline e si sincronizza tra Mac e telefono.
- **Timer pomodoro** e **tema chiaro/scuro**.

## Tecnologie

HTML, CSS e JavaScript puro, senza framework e senza build · pdf.js · Tesseract.js (OCR) · mammoth (Word) · Supabase (accesso e sincronizzazione) · API di Anthropic · Netlify (pubblicazione automatica a ogni push).

C'è anche un piccolo server in Python (`ponte.py`) che permette all'app di usare Claude tramite Claude Code sul Mac, invece della chiave API. Le istruzioni sono in [PONTE.md](PONTE.md).

## Provarla in locale

```bash
python3 -m http.server 8000
```

Poi apri http://localhost:8000. Le funzioni AI chiedono una chiave API di Anthropic, da inserire in ⚙︎ Impostazioni.
