# Go / No-Go — criteri di lancio

> Checklist derivata dal piano di debug pre-lancio. Ogni riga ha un
> criterio **verificabile** e un modo per verificarlo. "Fatto" senza
> evidenza non è "fatto".

## Bloccanti (se falliti: NO-GO)

| # | Criterio | Come si verifica | Stato |
|---|---|---|---|
| 1 | Il CI è verde (lint, type-check, test, parità schema) | `ci.yml` verde sull'ultimo commit | ✅ verde (run `43925b5`) |
| 2 | Lo schema del DB di **produzione** è in parità con `schema.prisma` | `npm run schema:check` sul DB di produzione | ⬜ da eseguire in F6.2 |
| 3 | Le 7 foreign key esistono in produzione | output di `schema:check` (nessuna "FK MANCANTE") | ⬜ F6.2 |
| 4 | Il bundle committato è allineato ai sorgenti | `npm run build` → `git diff --quiet -- dist/` | ⬜ dopo il rebuild |
| 5 | `/api/debug` risponde 404 senza chiave e 200 con chiave | `curl` da due posti | ✅ coperto dai test |
| 6 | `DEBUG_KEY` è configurata in produzione | `/api/debug` risponde 200 con la chiave | ⬜ **da fare**: nel `.env` dell'application root (non nel pannello) e nei secret del repository (`DEBUG_KEY`) |
| 7 | `ADMIN_EMAILS` è configurata in produzione | `POST /api/notifications` con l'admin → 201 | ⬜ da verificare |
| 8 | `PIRATE_DAY_DIR` e `AVATARS_DIR` sono **assoluti** e coincidono fra app e script | `cat .env` sul server + un giro di scan | ⬜ da verificare |
| 9 | Il dry-run in produzione è passato (F10) | esito del dry-run documentato | ✅ deploy eseguito il 2026-12-05 via SSH (pull + restart), con le 7 verifiche superate. **Il flusso cPanel non è stato provato**: la pipeline maschera ancora i fallimenti (D-03) |
| 10 | `.cpanel.yml` non maschera più i fallimenti | le tre `\|\| echo` sono state rimosse | ⬜ **D-03, da fare prima del dry-run** |

## Importanti (falliti =lancio con riserva, decisione del proprietario)

| # | Criterio | Stato |
|---|---|---|
| 11 | `AUTH_RATE_LIMIT_MAX` = 20 in produzione (decisione del 2026-12-05) | ✅ default aggiornato nel codice; il valore nel pannello cPanel è facoltativo (il default è 20) |
| 12 | Playwright installato e i test E2E verdi (motore audio, SW, reload) | ⬜ F4 |
| 13 | Misure di prestazione con la libreria reale (250+ brani) | ⬜ F7 |
| 14 | `tsc -b` con `strict` attivo | ⬜ D-09 |
| 15 | Budget di memoria/CPU del decoder misurato | ⬜ F7 |
| 16 | Il bundle contiene i font `.woff` | ⬜ D-14 (impatto offline) |

## Verifiche manuali (non automatizzabili)

| # | Criterio | Come |
|---|---|---|
| 17 | Il brano non si muta dopo un seek rapido (F-02) | device Android + Playwright |
| 18 | Il seek prima di `duration` non lascia la barra scollegata (F-07) | device reale |
| 19 | Il banner "deploy in corso" compare quando il server è vecchio | deploy controllato |
| 20 | Il toast "Autoplay bloccato" non compare più al login | login reale (F-01) |
| 21 | Lo smoke test passa in produzione | `npm run test:smoke` con `SMOKE_ADMIN_EMAIL` |
| 22 | Il cleanup del Pirate Day rimuove un'edizione scaduta | edizione di prova in locale (B-22, B-23) |
| 23 | Uno scan con una cartella illeggibile non cancella nulla | permessi 000 in locale (B-19) |

## Dopo il lancio (backlog)

- Pagina di "chi siamo" con la lista dei curatori (F-10, F-12).
- Accessibilità: F-16, F-17, F-18, F-19.
- `PirateDayPage` senza la copia locale della playlist (F-10).
- Cleanup del DB: lo smoke test non deve lasciare utenti (vedi
  `baseline.md`).
