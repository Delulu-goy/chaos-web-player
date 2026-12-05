# Review 01 — Backend: struttura e mount delle route

**Data**: 2026-12-05 · **Area**: `backend/src/index.js`, `backend/src/app.js`, `backend/src/routes/*`

## Verdetto

Struttura solida: 7 file di route, un solo punto di mount, middleware
coerenti. Il problema strutturale era che **l'app non era testabile**:
`index.js` costruiva l'app e faceva `listen` nello stesso file, quindi
per testarla serviva aprire una porta vera e morire con il processo.

## Cosa è stato fatto

- `src/app.js` (nuovo): costruisce l'app (middleware, route, error
  handler) e la esporta. **Nessun `listen`**: è il punto di aggancio per
  i test.
- `src/index.js`: solo avvio (`createApp()` + `listen`). Il comportamento
  per Passenger è identico a prima (il file di startup continua a
  mettersi in ascolto).
- Le rotte che cercano una risorsa per id usano ora `parseIdParam`
  (intero completo) invece di `parseInt` (intero parziale).

## Rischi residui

- Il `trust proxy = 1` è una scommessa sul reverse proxy di cPanel:
  se il proxy inoltra `X-Forwarded-For` senza riscriverlo, il rate limit
  per IP è bypassabile (B-12, non verificabile da qui).
- Non c'è un "router" centrale: aggiungere una rotta significa ricordare
  il mount in `app.js`. Accettabile a questa scala.

## Test

`backend/test/integration/*.test.mjs` — ogni test parla con l'app montata
su una porta effettiva (`test/helpers/server.mjs`), quindi copre
middleware, cookie, status e body per davvero.
