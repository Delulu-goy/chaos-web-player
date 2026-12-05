# Review 02 — Backend: middleware e gestione errori

**Data**: 2026-12-05 · **Area**: `backend/src/middleware/*`

## Verdetto

`errorHandler` era il punto debole: nei 404/400/500 non distingueva
l'errore applicativo da quello non gestito, esponeva il nome di una
colonna del DB nei 409 e non aveva la guardia `headersSent`.

## Cosa è stato fatto

- **Guardia `headersSent`**: se la risposta è già partita (streaming
  audio abortito) non si scrive un body: si chiude la connessione
  (`res.destroy()`). Prima Express rispondeva "Cannot set headers after
  they are sent" e l'errore originale andava perso.
- **"Request aborted"**: non è un errore del server. Prima finiva in
  `[unhandled error]` nel log (rumore che nasconde i problemi veri);
  ora è un `console.debug`.
- **4xx con status proprio**: il body parser (JSON malformato → 400,
  body troppo grande → 413) e i 429 dei limiter ora rispondono con il
  loro status vero, non con 500.
- **409 senza dettagli**: `details.target` (nome di colonna/indice) non
  viene più esposto. Le route possono comunque passare un `details`
  esplicito e controllato (`{ field: "dedupeKey" }`).
- **Rate limiter**: opzione `limit` al posto di `max` (deprecato in v7+)
  e parsing delle env var che accetta solo interi positivi: `"0"` e `"-1"`
  non bloccano più tutte le richieste.

## Rischi residui

- Il 500 non dice nulla all'utente (corretto) ma il log non ha un
  correlation id: per seguire una richieste nel log serve il path.
- `requireAuth` non tocca il DB: il token resta valido 30 giorni dopo
  il logout lato server (B-15, accettato).

## Test

`backend/test/unit/security.test.mjs`, `backend/test/integration/auth.test.mjs`.
