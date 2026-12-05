# Review 07 — Backend: dati, schema e parità col DB

**Data**: 2026-12-05 · **Area**: `backend/prisma/*`, `backend/scripts/apply-migrations.mjs`, `backend/src/lib/dbConfig.js`

## Verdetto

Il rischio più grande del lancio era **silenzioso**: il database di
produzione può essere a schema v1 mentre il client Prisma committato
seleziona `kind/title/meta/dedupe_key` sulle notifiche. In quel caso
ogni query di notifica fallisce con MySQL 1054 e l'app non mostra
notifiche — senza errori evidenti. La procedura di deploy (phpMyAdmin)
verifica solo che esistano "7 tabelle": le 6 foreign key finali della
migration `init` possono mancare senza che nessuno se ne accorga.

## Cosa è stato fatto

- **Verificatore di parità** (`scripts/check-schema-parity.mjs`):
  confronta `schema.prisma` con `information_schema` del DB reale:
  tabelle, colonne, tipi, nullability, PK, indici, foreign key e
  azioni di cancellato. Esce con codice 1 se trova una differenza.
  Va eseguito sul DB di **produzione** prima del lancio (F6.2) e in CI
  sul DB di test.
- **Convenzione unica del DB** (`src/lib/dbConfig.js`): `DB_*` sono
  canonici (è ciò che cPanel espone in produzione), `DATABASE_URL` è
  accettata come base con override per campo. La usano il backend, gli
  script, il CLI Prisma e i test. Prima le due convenzioni non
  convergevano e `prisma migrate deploy` non risolveva il datasource.
- **Niente password di fallback**: `devpass` era committata **e usata
  come fallback runtime**. Ora, se la password manca, la connessione
  fallisce subito con un messaggio che dice cosa manca.
- `backend/test-conn.mjs` usava `mysql2`, che non è una dipendenza:
  riscritto con il driver di produzione.

## Rischi residui

- **La procedura di deploy resta manuale**: le migration su Stellar si
  applicano da phpMyAdmin e si fermano al primo errore. Il runner
  idempotente (`apply-migrations.mjs`) c'è ma **non gira su Stellar**
  (i binari WASM di Prisma non sono scaricabili lì). La difesa è il
  verificatore di parità: se il DB non è allineato, lo dice.
- `prisma migrate deploy` su Stellar fallisce: è mascherato da
  `|| echo` in `.cpanel.yml` (D-03, da chiudere prima del dry-run).
- Il client Prisma è committato: va rigenerato a mano quando cambia lo
  schema, e il CI non lo verifica (manca un check "client allineato").

## Test

`backend/test/unit/schemaParity.test.mjs` (9 casi sul parser).
