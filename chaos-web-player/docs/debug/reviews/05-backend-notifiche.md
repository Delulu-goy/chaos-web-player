# Review 05 — Backend: notifiche e deduplica

**Data**: 2026-12-05 · **Area**: `backend/src/routes/notifications.routes.js`, `backend/src/lib/notifications.js`

## Verdetto

Il percorso "le notifiche funzionano" era fragile in tre punti, tutti
raggiunti dal pannello o dal cron:

1. `read-all` usava `createMany({ skipDuplicates: true })`, che
   **MySQL/MariaDB non supporta**: la seconda chiamata finiva in un 500.
2. `read-all` non aveva alcun tetto: caricava tutte le notifiche
   visibili e faceva un INSERT unico.
3. La validazione degli input era minima: `title` oggetto diventava la
   stringa `"[object Object]"` salvata nel DB, `meta` non-oggetto
   faceva un 500, `dedupeKey` troppo lunga faceva un errore MySQL
   "Data too long" → 500.

## Cosa è stato fatto

- `read-all`: si leggono le letture già presenti e si inseriscono solo
  le mancanti, in chunk da 500 righe. Nessun `skipDuplicates` → nessun
  P2002. Idempotente per definizione.
- `read-all`: tetto di 5000 notifiche per chiamata.
- Validazione: `title` deve essere una stringa (≤ 120 caratteri),
  `meta` deve essere un oggetto (≤ 4 KB serializzati), `dedupeKey` ≤ 191
  (lunghezza della colonna UNIQUE), `userId` deve essere un intero
  completo, `page`/`limit` sono clampati.
- Il 409 per `dedupeKey` duplicata è esplicito e controllato (non
  emerge da P2002), quindi il corpo è stabile.

## Rischi residui

- La deduplica è per `dedupeKey` **globale**, non per utente: due
  admin che creano la stessa chiave per utenti diversi si scontrano.
  Oggi le chiavi sono costruite dal backend (`pirate-day:<edizione>`,
  `new-tracks:<hash>`), quindi non è un problema in pratica — ma è una
  trappola per chi aggiungerà chiavi a mano.
- `unreadCount` viene calcolato dal server: con la paginazione non può
  essere derivato dal client (è il motivo per cui esiste).

## Test

`backend/test/integration/notifications.test.mjs` (18 casi),
`backend/test/unit/notifications.test.mjs` (8 casi).
