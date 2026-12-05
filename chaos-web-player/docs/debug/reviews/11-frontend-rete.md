# Review 11 — Frontend: rete, SW e version guard

**Data**: 2026-12-05 · **Area**: `frontend/src/lib/api.ts`, `versionCheck.ts`, `swUpdate.ts`, `contract.ts`

## Verdetto

Il meccanismo del contratto API è **ben progettato**: il bundle dichiara
con quale "dialetto" è stato costruito, il server dichiara il suo, e il
`VersionGuard` reagisce alle tre situazioni possibili (bundle vecchio →
reload, server vecchio → banner "deploy in corso", allineati → niente).
Il difetto è che le chiamate di rete **non avevano timeout**: una
richiesta appesa lasciava il loading attivo per sempre.

## Cosa è stato fatto

- **F-12 — timeout in `lib/api.ts`**: `AbortController` con 20 s
  (configurabile per richiesta). Il timeout e la rete irraggiungibile
  diventano `ApiError` con codice `"timeout"` / `"network_error"`, così
  i `catch (err instanceof ApiError)` esistenti continuano a valere.
- **F-13 — timeout in `versionCheck.ts`**: 8 s. Senza, un controllo
  appeso lasciava il banner di skew in uno stato indefinito.
- **Contratto bumped a 2** (il DTO del brano è cambiato): senza il bump
  un bundle vecchio continuerebbe a leggere `coverPath` (undefined) e a
  mostrare le cover rotte, senza mai ricaricarsi.

## Rischi residui

- **F-15**: il `VersionGuard` continua a riprovare il reload ogni 60 s
  per sempre se il bundle non si aggiorna; e il `setTimeout` non è
  pulito allo smontaggio.
- **D-14**: i font `.woff` non sono nel `globPatterns` del service
  worker → precache incompleto (impatto solo offline).
- **D-15**: `express.static` serve con `max-age=1y immutable` anche i
  file senza hash nel nome (`manifest.webmanifest`, `favicon.*`): un
  cambio di favicon non si vedrebbe per un anno.

## Test

Da scrivere per `api.ts` e `versionCheck.ts` (timeout, 401 su path
pubblico, body non-JSON).
