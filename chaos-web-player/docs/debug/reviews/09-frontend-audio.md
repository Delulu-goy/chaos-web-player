# Review 09 — Frontend: motore audio e MediaSession

**Data**: 2026-12-05 · **Area**: `frontend/src/audio/useAudioEngine.ts`

## Verdetto

Il motore audio è la parte più complessa del frontend e quella con
meno copertura: è un hook che possiede un `<audio>` singleton e
sincronizza lo store. I difetti trovati sono **di stato**, non di
logica: il desired state (cosa vogliamo) e l'actual state (cosa sta
succedendo) possono divergere.

## Cosa è stato fatto

- `coverPath` non esiste più: il MediaSession riceve `coverMime` (il
  MIME type reale) invece di dedurlo dall'estensione del path. Dichiarare
  `image/jpeg` su un PNG faceva rifiutare l'artwork ad alcuni sistemi di
  lock screen.

## Aperti (richiedono test end-to-end)

- **F-02 — `AbortError` non riconciliato**: quando l'utente fa un seek
  rapido, il browser abortisce la richiesta precedente; l'errore
  `AbortError` viene ignorato e lo statodesired/actual possono
  divergere → brano muto con la UI che dice "in riproduzione".
- **F-07 — seek prima di `duration`**: il seek viene droppato ma la UI
  ha già scritto `progress`: la barra mostra una posizione che il brano
  non ha.
- **Preload di 2 brani** e gestione del `pause` imposto dal sistema
  operativo: da verificare su device reali.

## Perché non è stato chiuso qui

Questi difetti si vedono **con un browser vero**: servono Playwright
(F4) e un device Android. Sistemarli "a fiducia" avrebbe introdotto
regressioni nel percorso più fragile dell'app (la riproduzione), senza
poterle verificare. Restano aperti con test da scrivere.

## Test

Nessuno (è il buco più grande della campagna). Priorità F4.
