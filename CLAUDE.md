# Studio App

Web app personale di studio (HTML/CSS/JS puro, nessuna build). Si apre con `python3 -m http.server 8000` nella cartella.
I dati stanno nel `localStorage` del browser (chiave `studio-app-v1`); il backup si fa da "Backup" (export/import JSON).

## Il metodo di studio dell'utente (l'app deve seguirlo)
1. Incolla un testo (appunti, libro, dispensa) e lo legge.
2. Sottolinea le parole chiave.
3. Rilegge solo le parole chiave per richiamare i concetti.
4. Scrive flashcard e le ripassa con ripetizione spaziata: stesso giorno, +1 giorno, +3, +7, +30 (intervalli contati dall'ultimo ripasso).

## Regole sulle flashcard
- Per ora le flashcard le scrive l'utente a mano: serve a imparare il suo stile. Non generarle automaticamente finché non lo chiede.
- Quando un giorno verranno generate: devono coprire la TOTALITÀ delle informazioni del testo, senza dare nulla per scontato. Prima di proporne, studiare le carte già scritte dall'utente (domanda/risposta, lunghezza, formulazione) e imitarne lo stile.

## Idee future (non ancora fatte)
Piano di studio con esami, timer concentrazione con statistiche, riassunti/quiz dagli appunti, schemi visivi dei concetti, sincronizzazione Mac/telefono.
