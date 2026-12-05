# Review 06 — Backend: script, cron e idempotenza

**Data**: 2026-12-05 · **Area**: `backend/scripts/*`

## Verdetto

I cron sono la parte con i difetti più gravi della campagna: **tre
meccanismi che potevano distruggere dati**.

1. **Cancellazione per errore di I/O**: se la lettura di una
   sottocartella falliva, i brani di quella cartella non comparivano
   nella lista → sembravano "orfani" → il cron li cancellava dal DB
   (con cascade su preferiti e playlist).
2. **Nessun lock**: i cron girano ogni 5 minuti (scan) e ogni ora
   (pirate day). Un giro lento si accavalla al successivo: notifiche
   duplicate, cover cancellate a vicenda, churn degli item.
3. **Edizione Pirate Day che non scade mai**: con il manifest vecchio
   l'edizione veniva riaperta a ogni giro (finestra +24 h), quindi il
   cleanup non trovava mai edizioni scadute e i file (MP3, cover,
   waveform) e le righe non venivano mai reclamati.

## Cosa è stato fatto

- `walkMp3Tree` (nuovo) restituisce **anche** le cartelle non leggibili:
  `scan.js` non cancella nulla sotto una cartella illeggibile.
- `scan.js` verifica a runtime che `PIRATE_DAY_DIR` sia dentro
  `MUSIC_DIR`: se non lo è, **esce senza toccare niente** (prima
  cancellava la libreria ogni 5 minuti).
- `scan.js`: la cover viene cancellata solo dopo `ensureInside(COVERS_DIR, …)`.
- `scripts/lib/lock.mjs` (nuovo): lock esclusivo (`open("wx")`) con
  rilevamento dei lock abbandonati (PID morto o file vecchio). Usato da
  `scan.js` e `pirate-day.js`.
- `pirate-day.js`: un manifest più vecchio di una finestra **non riapre**
  l'edizione (la lascia scadutare, e il cleanup la rimuove); un file
  fuori da `PIRATE_DAY_DIR` non blocca più il cleanup.
- `scripts/lib/atomicFile.mjs` (nuovo): waveform e cover derivate si
  scrivono su file temporaneo + rename, e "già fatto" significa
  "file non vuoto": un file troncato non resta corrotto per sempre.

## Rischi residui

- Il timeout del decoder non libera la CPU (B-27) e l'MP3 è letto tutto
  in memoria (B-28): da misurare con la libreria reale (F7).
- La conversione ImageMagick è sincrona (B-29): 20 s di timeout per
  cover dentro un batch da 20.
- `pirate-day-init` non valida `WEEKDAY`/`HOUR` e scrive il manifest in
  modo non atomico (B-31): da fare prima delle prossime edizioni.

## Test

`backend/test/unit/cron.test.mjs` (8 casi). Le verifiche end-to-end
degli script (con file MP3 veri) restano manuali: servono fixture
audio e un DB con edizioni.
