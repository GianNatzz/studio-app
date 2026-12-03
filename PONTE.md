# Il ponte: usare Claude col tuo piano mensile

Lo Studio può usare Claude in due modi (scegli in ⚙︎ Impostazioni):

- **Il mio piano**: le richieste (flashcard, ritaglio, SUM, chat) passano dal Mac, che le gira a Claude Code. Usa il tuo abbonamento, niente costi in più (conta nei limiti del piano).
- **Chiave API**: si paga a consumo su console.anthropic.com.

## Prima volta (una sola volta)

1. Apri il **Terminale** e installa Claude Code:

   ```bash
   curl -fsSL https://claude.ai/install.sh | bash
   ```

2. Sempre nel Terminale scrivi `claude`, poi `/login` e accedi **col tuo account Claude** (quello dell'abbonamento, non la Console API). Poi esci con `/exit`.

## Ogni volta che studi

1. Doppio clic su **Avvia Studio.command** (in questa cartella). Si apre una finestra del Terminale e lo Studio su http://localhost:8000.
   - La prima volta macOS potrebbe bloccarlo: tasto destro → Apri → Apri.
2. In ⚙︎ Impostazioni scegli **Il mio piano** e premi **Prova il ponte**.
3. Lascia aperta la finestra del Terminale mentre studi. Per spegnere: chiudila o premi Ctrl+C.

## Dal telefono (stessa Wi-Fi di casa)

1. Sul Mac usa invece **Avvia Studio (Wi-Fi).command**: nella finestra vedi l'indirizzo per il telefono e il **codice del ponte**.
   Usa sempre l'indirizzo col nome del Mac (`http://MacBook-Air-di-Gianvito.local:8000`): l'IP numerico può cambiare, e a ogni indirizzo nuovo il telefono lo vede come un sito diverso (accesso e dati da rifare).
   Su iPhone aggiungilo alla schermata Home (Condividi → Aggiungi alla schermata Home): così Safari non cancella i dati se non lo apri per un po'.
2. Sul telefono apri quell'indirizzo, vai in ⚙︎ Impostazioni, scegli **Il mio piano**, scrivi il codice e premi **Salva codice** e poi **Prova il ponte**.

Il codice è salvato sul Mac in `~/.studio-ponte-codice`. Per cambiarlo cancella quel file e riavvia il ponte.

## Da sapere

- Funziona solo col Mac acceso e il ponte avviato. Dal sito su Netlify il ponte non si raggiunge.
- L'indirizzo `localhost:8000` ha i suoi dati (separati da quelli del sito online): si allineano con la sincronizzazione Supabase.
- Claude Code parte **senza strumenti**: non può leggere file né eseguire comandi sul Mac, riceve solo il testo.
- Le pagine scansionate senza testo vanno prima trasformate in testo (OCR), perché il ponte manda solo testo.
- Il piano è personale: non condividere il codice del ponte.
