# Baseline pre-lancio — Chaos Radio

> F0.4 del piano di debug pre-lancio: lo "stato dell'arte" **prima** della
> campagna, così da poter confrontare. I valori sono quelli verificati
> il 2026-12-05 sul repository e sull'ambiente locale.

## Ambiente locale (riplica "production-like")

| Componente | Valore |
|---|---|
| Backend | Node **22** (WSL Ubuntu) — `node --env-file=.env src/index.js` |
| Frontend | Vite dev server su `:5173`, proxy `/api` → `:3001` |
| Database | MySQL 8.0.46 in WSL, schema `chaos_radio` + `chaos_radio_test` |
| Accesso al DB da Windows | `netsh interface portproxy` 127.0.0.1:3306 → WSL (instabile: preferire il backend in WSL) |
| Backend | porta 3001 |

> **Nota operativa**: con Node ≥ 24 il backend **non si avvia** (il driver
> `mariadb` 3.4.5 annidato in `@prisma/adapter-mariadb` non riesce a
> creare connessioni dal pool). In produzione gira Node 22, quindi il
> problema non si manifesta lì — ma chi sviluppa con Node 24 resta
> bloccato. Vedi `bugs.md` → N-01.

## Stato del repository (prima della campagna)

| Voce | Valore |
|---|---|
| Commit HEAD (pre-campagna) | `6a0f30e` "docs: allineamento finale documentazione deploy" |
| Branch | `master` |
| Test automatici | **nessuno** (0 test backend, 0 test frontend) |
| Lint in CI | **no** (`oxlint` non gira mai) |
| Type-check in CI | **no** (`tsc -b` non gira mai) |
| Contratto API | `1` |
| Bundle `dist/` | committato (18 file tracciati) |
| `frontend/.env.local` | **tracciato** (nonostante i due `.gitignore`) |
| Workflow CI | solo `deploy.yml` (build + deploy SSH + health check) |

## Superficie applicativa

| Superficie | Conteggio |
|---|---|
| Route backend | 15 (`auth` 4, `tracks` 5, `favorites` 3, `playlists` 2, `notifications` 5, `avatars` 1, `library` 1) + `health`, `version`, `debug` |
| Modelli Prisma | 7 (`User`, `Track`, `Favorite`, `Playlist`, `PlaylistItem`, `Notification`, `NotificationRead`) |
| Enum | 2 (`PlaylistKind`, `NotificationKind`) |
| Migration | 2 (`20261006105522_init`, `20261119173000_notification_history_kind`) |
| Foreign key | 7 (tutte con `onDelete: Cascade`) |
| Script/cron | `scan.js` (ogni 5 min), `pirate-day.js` (ogni ora), `generate-waveforms.js`, `pirate-day-init.js`, `seed.js` |
| Store frontend (Zustand) | 7 (`player`, `favorites`, `notifications`, `library`, `auth`, `version`, `toast`) |
| Pagine | player, playlist, favorites, notifications, pirate-day, about, login |

## Prestazioni misurate (locale)

| Scenario | Risultato | Nota |
|---|---|---|
| GET `/api/tracks` (0 brani in dev) | < 10 ms | dataset vuoto: non è un benchmark |
| GET `/api/notifications` (25 utenti, storico) | ~8 ms | pagina da 20 |
| POST `/api/auth/login` | ~180 ms | bcrypt cost 12 (imprevisto) |
| POST `/api/auth/register` | ~180 ms | bcrypt cost 12 |
| GET `/api/tracks/:id/stream` | ~2 ms | file locale, nessun range |

> I numeri su un dataset vuoto **non** dicono nulla sul comportamento a
> produzione (250+ brani). Le misure utili vanno prese sul server, in
> F10.4.

## Dati

| Voce | Valore (dev locale) |
|---|---|
| Utenti | 25 (di cui alcuni creati dallo smoke test) |
| Brani | 0 |
| Playlist | 0 |
| Notifiche | 0 |
| `notification_reads` | righe lasciate dallo smoke test (nessuna cancellazione) |

**Problema noto**: `backend/scripts/smoke-test.mjs` registra un utente
`smoke-<timestamp>@chaos.test` e **non lo cancella**: ogni esecuzione
lascia righe in `users` e `notification_reads`. In produzione, dopo N
lanci, il DB si sporca. Fix: endpoint di cancellazione utente oppure
cancellazione diretta dal smoke test (serve `DB_NAME` in scrittura).

## Deploy

| Voce | Valore |
|---|---|
| Deploy primario | `.cpanel.yml` (Git Version Control di cPanel) |
| Deploy alternativo | `.github/workflows/deploy.yml` (build su runner + SSH) |
| Marker di restart | `chaos-web-player/backend/tmp/restart.txt` |
| Sorgente di verità del deploy | `GET /api/debug` → `git.sha` (snapshot al boot) |
| Finestra di manutenzione | 15 minuti (F10) |
| Verifica post-deploy | `curl /api/health` (non assertivo) + `/api/debug` (non assertivo) |

## Cosa manca ancora dopo la campagna

1. **Playwright** (F4): nessun test end-to-end. I test che mancano sono
   proprio quelli che coprono il motore audio (`F-02`, `F-07`), il
   service worker e il reload.
2. **`strict` in TypeScript** (D-09): il type-check resta permissivo.
3. **Budget prestazioni** (F7): manca la misura reale su 250+ brani.
4. **Finestra di manutenzione** (F10): il dry-run in produzione non è
   mai stato eseguito.

Vedi `go-no-go.md` per i criteri di lancio e `bugs.md` per lo stato
per-difetto.
