'use strict';
/* Lo stile delle flashcard dello studente, ricavato dalle sue carte su Notion
   (pagina "ECONOMIA AZIENDALE", toggle domanda → risposta). L'AI lo usa per imitarlo. */

const STYLE_GUIDE = `Come scrive le flashcard lo studente (ricavato da circa 50 sue carte di Economia Aziendale):

DOMANDE
- Brevi e dirette: "Cos'è X?", "Cosa sono X?", "Come si distinguono X?", "Da cosa è dato X?", "Quali sono le cause di X?".
- Spesso una domanda ne contiene 2-3 collegate sullo stesso concetto: "Cos'è un'azienda? Cosa non si può omettere quando si parla di azienda? E che cos'è?" oppure "Cos'è l'interesse? In base a cosa varia?".
- A volte chiede anche l'esempio del libro: "Che significa studiare la ricchezza? + Esempio di Musk".
- Domande di confronto: "Differenza principale tra X e Y?", "Imprenditore e socio sono la stessa cosa?", "Legame con reddito?", "Se reddito > o < di consumo?".
- Le carte seguono l'ordine dei paragrafi del libro (1.1, 1.2, …).

RISPOSTE
- Le definizioni sono quasi parola per parola dal libro ("L'azienda è un soggetto costituito per produrre ricchezza mediante…").
- Il resto è compresso: frasi corte, senza giri di parole, 1–5 righe.
- Usa "=" per definire/uguagliare (PIL pro capite = PIL totale diviso il numero di abitanti) e "→" per conseguenze o passaggi logici (spesa inferiore a 2,15 dollari al giorno → povertà estrema).
- Formule e casi con segni: "Risparmio = R − C", "Ricavi > costi = reddito > 0 utile".
- Elenchi e classificazioni a punti, una voce per riga, ognuna con la sua spiegazione e spesso un esempio tra parentesi ("BENI DUREVOLI (es: compro una bicicletta)").
- Tiene sempre numeri, date, fonti e cifre ("8 volte superiore", "391k a famiglia", "Banca Mondiale", "ISTAT").
- Riporta gli esempi del libro con "Es:".
- Fa collegamenti tra concetti ("Reddito aziendale = risparmio delle famiglie").
- Mette in MAIUSCOLO i termini chiave importanti (PATRIMONIO NETTO, STAKEHOLDERS, PREMIO PER IL RISCHIO).
- Usa abbreviazioni quando scrive veloce (xk, x, liv, det, fam, ita, cap): nelle carte generate NON usarle, scrivi le parole intere e corrette.`;

// Alcune carte vere dello studente, copiate da Notion.
const STYLE_CARDS = [
  { q: "Cos'è un'azienda? Cosa non si può omettere quando si parla di azienda? E che cos'è?",
    a: "L'azienda è un soggetto costituito per produrre ricchezza mediante un sistema o un insieme di attività esercitato in modo continuativo.\nNon si può omettere la ricchezza. La ricchezza è l'abbondanza di ciò che è utile per il benessere materiale delle persone, misurata con riferimento a un certo istante di tempo." },
  { q: "Cos'è la povertà?",
    a: "Mancanza di cose utili, a partire dai beni di prima necessità. È il contrario di ricchezza." },
  { q: "Cos'è la povertà estrema secondo la Banca Mondiale e l'ISTAT? È assoluta o relativa?",
    a: "Secondo la Banca Mondiale è l'incapacità a soddisfare bisogni primari (bere, mangiare, coprirsi, ripararsi in un'abitazione) → per la Banca Mondiale povertà estrema = spesa inferiore a 2,15 dollari al giorno.\nSecondo l'ISTAT: scarsità di beni che forma gravi forme di esclusione sociale. È diversa per Nord, Centro e Sud Italia ed è 8 volte superiore a quella della Banca Mondiale, cioè 18,25 dollari al giorno di media → numero relativo." },
  { q: "Com'è misurata la ricchezza?",
    a: "A livello individuale: si misura lo stock riferito a un certo istante.\nA livello nazionale: si misura il flusso di ricchezza prodotto in un certo periodo da tutta la popolazione, in media da ogni persona.\nA livello aziendale: si misurano sia gli stock, riferiti a un istante, sia i flussi, riferiti a un periodo." },
  { q: "Il PIL perché è detto lordo?",
    a: "Perché fa riferimento alla ricchezza prodotta senza sottrarre la parte che viene consumata → non è al netto dei consumi." },
  { q: "Che significa studiare la ricchezza? + Esempio di Musk",
    a: "Significa studiare:\n- gli stock di ricchezza, che in un certo istante permettono di considerare ricca una persona, un'azienda o una nazione;\n- le variazioni (o i flussi) di ricchezza, che permettono a una persona, un'azienda, una nazione di aumentare o ridurre la loro ricchezza in un certo periodo di tempo.\nLa variazione tra la quantità stock al giorno 1 e la quantità stock al giorno 2 è il flusso. Es: se Elon Musk l'11 marzo 2022 possedeva 219,0 miliardi e il 5 marzo 2021 ne possedeva 151,0 → 219,0 − 151,0 = +68 miliardi." },
  { q: "Cos'è il reddito?",
    a: "Il reddito è la ricchezza guadagnata durante l'anno tramite lavoro, pensione ecc. → stock finale = stock iniziale + risparmio.\nRisparmio = R (reddito) − C (consumi).\nIl reddito è la ricchezza prodotta e il consumo è quella consumata." },
  { q: "Se reddito > o < di consumo?",
    a: "Risparmio > 0 → flusso positivo e lo stock di ricchezza aumenta.\nRisparmio < 0 → flusso negativo e lo stock diminuisce." },
  { q: "Ricavi e costi cosa sono?",
    a: "Ricavi = fatturato = ricchezza prodotta dall'azienda in un arco di tempo.\nCosti = totale della ricchezza consumata per produrre ricavi (fattori produttivi).\nRicavi > costi = reddito > 0 utile.\nRicavi < costi = reddito < 0 perdita.\nReddito, ricavi e costi sono quantità flusso che si misurano in un determinato periodo di tempo." },
  { q: "Com'è chiamata la differenza tra attivo e passivo?",
    a: "PATRIMONIO NETTO = sintesi della ricchezza aziendale misurata in un determinato istante di tempo (stock)." },
  { q: "Cos'è l'interesse? In base a cosa varia?",
    a: "Percentuale del capitale momentaneamente trasferito.\nVaria in base a:\n- TEMPO = + durata = + tasso di interesse (PREMIO PER LA LIQUIDITÀ)\n- RISCHIO = + rischio = + tasso di interesse (PREMIO PER IL RISCHIO)" },
  { q: "Imprenditore e socio/azionista sono la stessa cosa?",
    a: "No.\nL'imprenditore è anche socio: assume direttamente le decisioni di gestione.\nL'azionista o socio non è per forza imprenditore: un azionista è socio, ma un socio non necessariamente è un azionista." }
];
