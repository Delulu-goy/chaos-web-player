# Review 12 — Deploy, tooling e processo

**Data**: 2026-12-05 · **Area**: `.cpanel.yml`, `.github/workflows/*`, `deploy/*`, `README.md`

## Verdetto

Il deploy è **manuale e non verificato**: nessun gate automatico, una
verifica finale con `curl -s` senza assertion, e tre comandi mascherati
da `|| echo` (uno dei quali è `npm install --production`, il più
importante). `GET /api/debug` era la fonte di verità del deploy ed era
**pubblica**: chiunque poteva leggere host, utente e nome del database.

## Cosa è stato fatto

- **B-01/D-03 — `/api/debug` protetta**: la rotta richiede
  `X-Debug-Key` (conferimento a tempo costante). Senza `DEBUG_KEY`
  configurata la rotta **non esiste** (404): un deploy che dimentica la
  chiave non lascia un endpoint aperto. La chiave non va nel pannello
  (leggibile da tutti i task) ma nel file `.env` dell'application root.
- **CI** (`.github/workflows/ci.yml`, nuovo): lint con `--deny-warnings`,
  `tsc -b`, test unitari e di integrazione del backend, verifica di
  parità schema, test del frontend. Il deploy dovrebbe averlo come
  `needs:`.
- **`deploy.yml` assertivo**: la verifica finale controlla che lo SHA
  restituito da `/api/debug` (con la chiave dal secret) esista e lo
  stampa; senza `DEBUG_KEY` nei secret il deploy **fallisce**.
- **`.env.example` completo**: `ADMIN_EMAILS`, i tre limiti di rate
  limit, `AVATARS_DIR`, tutto `PIRATE_DAY_*`, `MUSIC_DIR`, `COVERS_DIR`,
  `DEBUG_KEY` — con il commento sul perché `PIRATE_DAY_DIR` e
  `AVATARS_DIR` vanno messi **assoluti** in produzione.
- **`frontend/.env.local` non è più tracciato** (D-07): era il file che
  una volta ha rotto la build di produzione (ha precedenza su
  `.env.production`).
- **Email admin reale rimossa dai docs** (D-12).

## Aperti

- **D-03 — `.cpanel.yml` maschera i fallimenti**: le tre `|| echo` e il
  "✓ Deploy complete" incondizionato. **Da chiudere prima del dry-run
  F10**: cambiare `.cpanel.yml` senza una finestra di prove è rischioso,
  ma è un rischio di lancio (un deploy "verde" che non ha installato
  niente).
- **D-05 — `npx prisma` su Stellar**: scarica a runtime perché il CLI
  è in `devDependencies` e il server installa con `--production`. La
  soluzione è togliere i tre passaggi `npx prisma` da `.cpanel.yml` (il
  client è committato, le migration si applicano da phpMyAdmin).
- **D-11 — `post-deploy.sh` non crea `private/avatars`**: da fare.
- **Smoke test**: lascia un utente `smoke-<ts>@chaos.test` nel DB di
  produzione a ogni esecuzione.

## Test

I gate del CI sono il test: `ci.yml` deve essere verde prima di ogni
deploy.
