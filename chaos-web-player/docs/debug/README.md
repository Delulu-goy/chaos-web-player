# Campagna di debug pre-lancio — indice

Materiale prodotto dalla campagna di debug pre-lancio di Chaos Radio
(piano del 2026-12-04, `.kilo/plans/1796337106275-piano-debug-pre-lancio.md`).

## Documenti

| File | Contenuto |
|---|---|
| [`baseline.md`](./baseline.md) | F0.4 — stato dell'arte **prima** della campagna (ambiente, repository, superficie, prestazioni, dati, deploy) |
| [`bugs.md`](./bugs.md) | F1.5 — **registro dei difetti**: 85 finding del piano + 5 nuovi, con severità, stato, fix e regressione |
| [`matrix.md`](./matrix.md) | F1.4 — matrice endpoint × stato: cosa risponde ogni rotta e **da cosa dipende** |
| [`go-no-go.md`](./go-no-go.md) | criteri di lancio: bloccanti, importanti, verifiche manuali |
| [`reviews/`](./reviews/) | F1.1 — 12 review verbali, una per area |

Le review:

1. [Backend: struttura e mount delle route](./reviews/01-backend-routes.md)
2. [Backend: middleware e gestione errori](./reviews/02-backend-middleware.md)
3. [Backend: autenticazione e sessione](./reviews/03-backend-auth.md)
4. [Backend: DTO, path e streaming](./reviews/04-backend-dto-paths.md)
5. [Backend: notifiche e deduplica](./reviews/05-backend-notifiche.md)
6. [Backend: script, cron e idempotenza](./reviews/06-backend-script.md)
7. [Backend: dati, schema e parità col DB](./reviews/07-backend-dati.md)
8. [Frontend: store e stato globale](./reviews/08-frontend-store.md)
9. [Frontend: motore audio e MediaSession](./reviews/09-frontend-audio.md)
10. [Frontend: componenti e accessibilità](./reviews/10-frontend-componenti.md)
11. [Frontend: rete, SW e version guard](./reviews/11-frontend-rete.md)
12. [Deploy, tooling e processo](./reviews/12-deploy-tooling.md)

## Come si eseguono i test

### Backend (zero dipendenze, `node --test`)

```bash
cd chaos-web-player/backend

# una volta sola: crea il database di test e ci applica le migration
npm run test:setup

npm run test:unit          # 93 test, non richiedono il DB
npm run test:integration   # 63 test, richiedono MySQL
npm run test:all           # tutto
npm run schema:check       # parità schema.prisma ↔ DB reale
```

I test di integrazione parlano con l'app Express montata su una porta
effettiva (`test/helpers/server.mjs`): coprono davvero middleware,
cookie, status e body. Se il database di test non è raggiungibile i
test di integrazione vengono **saltati** (con il motivo stampato), non
falliti.

> **Node 22**: il driver `mariadb` annidato in `@prisma/adapter-mariadb`
> non riesce a creare connessioni con Node ≥ 24 (finding N-01). In
> produzione gira Node 22; in locale usare lo stesso.

### Frontend (vitest)

```bash
cd chaos-web-player/frontend
npm test              # 41 test
npm run lint          # oxlint
npx tsc -b            # type-check
```

### Entrambi in CI

`.github/workflows/ci.yml`: lint (con `--deny-warnings`) → type-check →
test unitari backend → test di integrazione backend (con MySQL come
service container) → parità schema → test frontend.

## Regole seguite

- Ogni difetto chiuso ha una **regressione** che falliva prima del fix.
- Le regressioni stanno dove rendono il difetto ovvio: `backend/test/`
  per il server, `frontend/src/**/*.test.ts` per il client.
- Il commento e la documentazione sono in italiano, come nel resto del
  progetto.
- Le invarianti dell'app (queue = show list XOR Pirate Day, `favoriteable`
  = un solo predicato, token di revisione basato sul contenuto,
  `isPlaying` non persistito) non sono state toccate: ogni fix le
  rispetta.

## Cosa NON è stato fatto (e perché)

- **Playwright / test E2E** (F4): serve un browser vero e un device
  Android per i difetti del motore audio. Non è stato possibile
  verificarlo in questo ambiente: i difetti restano **aperti** con il
  test da scrivere, non "chiusi a fiducia".
- **Dry-run in produzione** (F10): richiede accesso al pannello cPanel e
  una finestra di manutenzione. Non eseguito.
- **Budget prestazioni** (F7): i dati locali hanno 0 brani, quindi le
  misure non dicono nulla sul comportamento reale.
