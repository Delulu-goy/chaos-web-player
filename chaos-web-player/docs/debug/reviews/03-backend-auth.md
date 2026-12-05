# Review 03 — Backend: autenticazione e sessione

**Data**: 2026-12-05 · **Area**: `backend/src/routes/auth.routes.js`, `backend/src/lib/jwt.js`

## Verdetto

La parte solida dell'app: bcrypt con cost 12, cookie `httpOnly` +
`sameSite=lax`, secret JWT che rifiuta valori corti al boot, `alg`
fissato a HS256 (quindi `alg:none` non passa). I difetti erano di
**validazione** (500 invece di 400) e di **timing** (enumerazione degli
account).

## Cosa è stato fatto

- **Validazione di tipo prima dell'uso**: `email` o `password` non
  stringhe (o body non oggetto) → 400 pulito. Prima `email.toLowerCase()`
  su un numero faceva saltare la route con un 500.
- **Timing uniforme**: se l'utente non esiste si esegue comunque un
  `bcrypt.compare` contro un hash finto (`DUMMY_HASH`), così il tempo
  di risposta non distingue "utente inesistente" da "password errata".
- **Nessun dettaglio sul 409**: l'email duplicata risponde
  `{error:"conflict"}` senza dire quale campo ha violato l'indice.

## Rischi residui

- **Il rate limit di 5 req/15 min per IP è troppo stretto per un
  servizio pubblico.** Con utenti su NAT/CGNAT (operatori mobili, reti
  aziendali) il login legittimo diventa 429. È una decisione di
  bilanciamento, non un bug: il valore è configurabile
  (`AUTH_RATE_LIMIT_MAX`) e documentato. **Da decidere prima del lancio.**
- Il token è stateless: niente revoca lato server, 30 giorni di validità.
  Mitigato dal fatto che il logout invalida il cookie nel browser.
- Nessun limite ai tentativi per account (solo per IP): un attaccante
  distribuito può provare molte password per lo stesso account.

## Test

`backend/test/unit/jwt.test.mjs` (10 casi), `backend/test/integration/auth.test.mjs` (15 casi).
