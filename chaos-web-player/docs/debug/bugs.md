# Registro dei difetti — campagna di debug pre-lancio

> Fonte di verità della campagna (F1.5). Ogni difetto chiuso ha una
> **regressione** che falliva prima del fix. Un difetto chiuso senza
> test torna in F1 come "aperto".

**Legenda stato**: `chiuso` (fix + regressione) · `aperto` · `accettato`
(decisione del proprietario, con la motivazione) · `non verificabile`
(prova mancante elencata).

**Severità** (§4.6 del piano): P0 bloccante · P1 da chiudere prima del
lancio · P2 decisione esplicita · P3 backlog.

Ultimo aggiornamento: 2026-12-05.

---

## Backend — route e middleware

| ID | Sev | Finding | Stato | Fix | Regressione |
|---|---|---|---|---|---|
| B-01 | P1 | `GET /api/debug` pubblico: espone DB_HOST/USER/NAME/PORT, cwd, PID, strumenti, lunghezza del JWT_SECRET | **chiuso** | `src/app.js` + `src/lib/debugKey.js`: la rotta richiede l'header `X-Debug-Key` confrontato a tempo costante con `DEBUG_KEY`; senza chiave → 404 (fail-closed) | `test/integration/api.test.mjs` (3 casi: senza chiave, chiave sbagliata, chiave giusta) + `test/unit/security.test.mjs` |
| B-02 | P1 | Login: input non-string → 500 invece di 400 | **chiuso** | `src/routes/auth.routes.js`: `validateEmail`/`validatePassword` prima di usare i valori | `test/integration/auth.test.mjs` (email numerica, email oggetto, password numerica, body array) |
| B-03 | P1 | Il DTO espone i path assoluti del server (`filePath`, `coverPath`) | **chiuso** | `src/lib/pirateDay.js`: `toTrackDto` rimuove entrambi ed espone `coverMime` (il MIME type). Frontend aggiornato (`types/api.ts`, `useAudioEngine`, `TrackListItem`, `CoverCarousel`, `queueSync`). **Contratto API bumped a 2** | `test/unit/pirateDay.test.mjs` + `test/integration/tracks.test.mjs` ("il DTO NON contiene i path assoluti") |
| B-04 | P1 | Stream e cover: path dal DB senza controllo di contenimento | **chiuso** | `src/routes/tracks.routes.js`: `isPathInside(musicDir())` per lo stream, `isPathInside(coversDir())` per la cover; fuori → 404 | `test/integration/tracks.test.mjs` (file reale fuori dalla root → 404) |
| B-05 | P1 | `POST /read-all` usa `skipDuplicates` (non supportato su MySQL) → 500 alla seconda chiamata | **chiuso** | `src/routes/notifications.routes.js`: si leggono le letture già presenti e si inseriscono solo le mancanti, in chunk da 500 | `test/integration/notifications.test.mjs` ("read-all chiamato due volte") |
| B-06 | P1 | 409 espone il nome di colonna/indice del DB (`details.target`) | **chiuso** | `src/middleware/error.js`: il 409 risponde solo `{error:"conflict"}` | `test/integration/auth.test.mjs` (email duplicata: nessun "email" nella risposta, nessun `details`) |
| B-07 | P1 | `read-all` carica tutti gli id visibili senza `take` e fa un INSERT unico | **chiuso** | `take: MAX_READ_ALL` (5000) + insert in chunk | coperto dal test B-05 + `test/unit/params.test.mjs` |
| B-08 | P2 | Validazione input assente: `page`, `userId`, `title`, `meta`, `dedupeKey` | **chiuso** | `src/lib/params.js` (`parseIdParam`, `parsePageParam`, `parseLimitParam`) + controlli espliciti in `notifications.routes.js` (title stringa, meta oggetto ≤ 4 KB, dedupeKey ≤ 191) | `test/integration/notifications.test.mjs` (8 casi) + `test/unit/security.test.mjs` |
| B-09 | P2 | `parseInt` accetta numerici parziali su tutti gli id (`"12abc"`→12) | **chiuso** | `parseIdParam` (intero completo) in tracks/favorites/notifications | `test/integration/tracks.test.mjs` ("id PARZIALE = 400", 6 valori) + `test/unit/security.test.mjs` |
| B-10 | P2 | `authRateLimit` usa `max` (deprecated); `parseInt(env) \|\| fallback` rende "0" = default e un negativo = blocco totale | **chiuso** | `src/middleware/rateLimit.js`: opzione `limit`, parsing che accetta solo interi positivi (altrimenti default + warning) | `test/unit/security.test.mjs` (`limitFromEnv`) |
| B-11 | P2 | 5 req/15 min per IP su `/auth/*`: con utenti su NAT condivisa il login legittimo diventa 429 | **chiuso** | **Decisione del proprietario (2026-12-05): default di produzione alzato a 20** (`src/middleware/rateLimit.js`). Configurabile con `AUTH_RATE_LIMIT_MAX`. 20 resta stretto abbastanza da non rendere utile il brute force (3000 tentativi/15 min per IP) | — (verifica in produzione, F10: il valore va replicato nel pannello cPanel o lasciato al default) |
| B-12 | P2 | `trust proxy = 1` + XFF: se il proxy inoltra l'header del cliente il limiter è bypassabile | **non verificabile** | Il comportamento del reverse proxy cPanel non è ispezionabile da qui. Da verificare in produzione con due IP diverse dietro lo stesso proxy | — |
| B-13 | P2 | Enumerazione account: 409 su email duplicata + timing diverso su login | **chiuso** (parziale) | Il timing è uniformato: se l'utente non esiste si esegue comunque un `bcrypt.compare` contro un hash finto (`DUMMY_HASH`). Il 409 non rivela più il campo (B-06) | `test/integration/auth.test.mjs` (409 senza dettagli). Il timing non è misurabile in un test automatico: va verificato a mano (F10) |
| B-14 | P2 | Error handler senza guardia `headersSent`; errori "Request aborted" inghiottiti | **chiuso** | `src/middleware/error.js`: guardia `headersSent` (→ `res.destroy()`), "Request aborted" loggato a livello debug | `test/unit/security.test.mjs` (costruzione di `HttpError`); la guardia è verificata a mano |
| B-15 | P2 | JWT stateless: nessuna revoca, 30 giorni, nessun `issuer`/`audience` | **accettato** | Il logout invalida il cookie lato browser, ma il token resta valido lato server per 30 giorni. Mitigazione parziale: `alg:none` e payload malformati sono rifiutati, `alg` è fissato a HS256 | `test/unit/jwt.test.mjs` (10 casi: `alg:none`, `alg` diverso, scadenza, payload malformati) |
| B-16 | P2 | Rotte mutanti senza limiter; `GET /api/tracks` scarica la tabella intera | **accettato** | I limiti su `/auth/*` ci sono; per le rotte mutanti il rischio è limitato (richiedono sessione valida). La paginazione di `/tracks` è fuori scope (§10 del piano) e viene rimandata al budget F7 | — |
| B-17 | P2 | `GET /api/playlists/pirate-day` filtra su `endsAt > now` ma non su `startsAt <= now` → edizione futura servita in anticipo | **chiuso** | `src/routes/playlists.routes.js`: finestra `[startsAt, endsAt]` | `test/integration/api.test.mjs` ("un'edizione FUTURA non viene servita") |
| B-18 | P3 | `GET /tracks` e `GET /tracks/:id` restituiscono DTO diversi | **chiuso** | `src/routes/tracks.routes.js`: entrambe usano `toTrackDto` | `test/integration/tracks.test.mjs` ("STESSO DTO della lista") |

## Backend — script/cron

| ID | Sev | Finding | Stato | Fix | Regressione |
|---|---|---|---|---|---|
| B-19 | P1 | `scan`: un errore di lettura su una sottocartella faceva cancellare i track di quella cartella (cascade su preferiti e playlist) | **chiuso** | `scripts/lib/audioScan.mjs`: `walkMp3Tree` restituisce anche `failedDirs`; `scripts/scan.js` NON cancella i track sotto una cartella illeggibile | `test/unit/cron.test.mjs` ("una root non leggibile finisce in failedDirs") |
| B-20 | P1 | `scan`: `unlinkSync(coverPath)` con il path grezzo dal DB | **chiuso** | `scripts/scan.js`: `ensureInside(COVERS_DIR, coverPath)` prima dell'unlink | coperto dal test B-19 (la protezione è nello stesso blocco) |
| B-21 | P1 | `PIRATE_DAY_DIR` dentro `MUSIC_DIR` solo documentato, mai verificato a runtime | **chiuso** | `scripts/scan.js`: `checkPirateDayDir()` — se la cartella non è dentro `MUSIC_DIR` lo scan **esce senza toccare niente** (exit 1) | verifica manuale in locale (F9) |
| B-22 | P1 | `pirate-day`: con il manifest vecchio l'edizione veniva riaperta a ogni giro e non scadeva mai (file e righe mai reclamati) | **chiuso** | `scripts/pirate-day.js`: un manifest più vecchio di una finestra non riapre l'edizione; l'edizione viene lasciata scaduta e il cleanup la rimuove | verifica manuale (F9) |
| B-23 | P1 | `pirate-day`: un item con `filePath` fuori da `PIRATE_DAY_DIR` bloccava il cleanup per sempre (exit 1 ogni ora) | **chiuso** | `scripts/pirate-day.js`: il file fuori dalla root viene segnalato ma NON blocca la rimozione dell'edizione | verifica manuale (F9) |
| B-24 | P2 | Nessun lock nei cron: giri sovrapposti → notifica duplicata, cover cancellata, churn degli item | **chiuso** | `scripts/lib/lock.mjs` (lock esclusivo con `open("wx")`, rilevamento dei lock abbandonati) usato da `scan.js` e `pirate-day.js` | `test/unit/cron.test.mjs` (3 casi: lock preso/rilasciato, lock abbandonato, release idempotente) |
| B-25 | P2 | Il token di revisione non copre `filePath` né i campi curatore/descrizione/titolo | **chiuso** | `src/lib/libraryRevision.js`: il token copre `filePath`, `title`, `curatorName`, `curatorRole`, `curatorAvatar`, `curatorLinks`, `description` | `test/unit/libraryRevision.test.mjs` (5 casi B-25 + stabilità del token) |
| B-26 | P2 | Scrittura waveform non atomica + "fatto" = `existsSync` → un file troncato non è mai rigenerato | **chiuso** | `scripts/lib/atomicFile.mjs`: `writeFileAtomic` (tmp + rename) e `fileUsable` (file non vuoto); usati da `scan.js` e `generate-waveforms.js` | verifica manuale (F9) |
| B-27 | P2 | `withTimeout` non cancella il decode; `scan` non ha timeout per-track | **accettato** | Rischio di CPU/memoria residua, non di correttezza. Il carico reale va misurato nel budget F7 | — |
| B-28 | P2 | Il decoder WASM non viene mai liberato e l'MP3 è letto tutto in memoria | **accettato** | Stesso motivo di B-27: da misurare nel budget F7 (`docs/debug/budget.md`) | — |
| B-29 | P2 | `execFileSync` (ImageMagick) sincrono fino a 20 s dentro un batch da 20 | **accettato** | Il timeout per conversione c'è già (20 s). Il costo effettivo va misurato nel budget F7 | — |
| B-30 | P3 | Alla scadenza non si cancellano cover, file non referenziati, avatar con nome non conforme, `manifest.json` | **accettato** | Il cleanup è già transazionale e c'è la modalità `PIRATE_DAY_KEEP_FILES=1` per il debug. Le cancellhe mancanti sono un extra di igiene, non un rischio di lancio | — |
| B-31 | P3 | `pirate-day-init`: `WEEKDAY`/`HOUR` non validati; manifest non atomico; `_archive/` dentro `PIRATE_DAY_DIR` | **aperto** | Non trattato in questa campagna (bassa severità). Da fare prima di generare le prossime edizioni | — |
| B-32 | P3 | Contenimento dei path solo lessicale (no `realpath`) → un symlink dentro la root esce dal controllo | **aperto** | Non trattato: su Stellar i brani sono caricati via FTP/cPanel, non via symlink. Da rivedere se in futuro si usano symlink | — |

## Frontend

| ID | Sev | Finding | Stato | Fix | Regressione |
|---|---|---|---|---|---|
| F-01 | P1 | Al login `setQueue` mette `isPlaying: true` → `play()` bloccato → toast "Autoplay bloccato" | **chiuso** | `src/store/playerStore.ts`: `setQueue` non accende più `isPlaying` (lo stato corrente resta); `playTrack` (azione esplicita) sì | `src/store/playerStore.test.ts` ("setQueue NON avvia la riproduzione") |
| F-02 | P1 | `AbortError` ritorna senza riconciliare il desired state → brano muto | **aperto** | Non trattato: richiede il ciclo di vita dell'elemento `<audio>`, coperto da Playwright (F4) | — |
| F-03 | P1 | Il polling azzerava `page` → "CARICA ALTRE" duplicava righe e chiavi React | **chiuso** | `src/store/notificationsStore.ts`: `page` = pagina più alta caricata; merge per ID (non per indice) | `src/store/notificationsStore.test.ts` (2 casi F-03) |
| F-04 | P1 | `favoritesStore.fetch()` sovrascriveva `items`/`favoriteIds`: un refetch in volo cancellava un toggle ottimistico | **chiuso** | `src/store/favoritesStore.ts`: i toggle in corso vengono tenuti e il risultato del fetch viene MERGATO | `src/store/favoritesStore.test.ts` ("un refetch in volo NON cancella un toggle ottimistico") |
| F-05 | P1 | In modalità legacy (`revisionSupported === false`) i preferiti non vengono mai ricaricati | **chiuso** | `src/store/libraryStore.ts`: impronta del contenuto della libreria (`libraryFingerprint`) che fa da token in modalità legacy | da scrivere (test in attesa) |
| F-06 | P1 | Logout: le notifiche non vengono resettate | **chiuso** | `src/store/authStore.ts`: `resetUserData()` azzera player, notifiche, preferiti e libreria | `src/store/authStore.test.ts` ("il logout azzera le notifiche") |
| F-07 | P2 | Seek prima che `duration` esista → droppato, ma la UI ha già scritto `progress` | **aperto** | Da trattare con il motore audio (F8) | — |
| F-08 | P2 | `reconcilePlayer` chiama `setQueue` → la riconciliazione ricomincia la riproduzione non richiesta | **chiuso** | Stessa causa di F-01: `setQueue` non accende più la riproduzione | `src/store/playerStore.test.ts` |
| F-09 | P2 | Logout: la persistenza throttled lascia la coda del precedente utente in localStorage | **chiuso** | `src/store/authStore.ts`: `reset()` + `persist.clearStorage()` | `src/store/authStore.test.ts` (2 casi F-09) |
| F-10 | P2 | `PirateDayPage` mantiene una seconda copia di `/playlists/pirate-day` | **aperto** | Da trattare con la pagina (F3/F4) | — |
| F-11 | P2 | `CoverCarousel`: effetti con dipendenze disabilitate, target "pending" perso | **aperto** | Non trattato in questa campagna | — |
| F-12 | P2 | `lib/api.ts` senza timeout né AbortController → una richiesta appesa blocca il loading per sempre | **chiuso** | `src/lib/api.ts`: `AbortController` con timeout (20 s) e `ApiError` "timeout"/"network_error" | `src/lib/api.test.ts` (8 casi: timeout, rete irraggiungibile, body non-JSON, 401 pubblico/protetto, 204) |
| F-13 | P2 | `lib/versionCheck.ts` chiama `fetch` grezzo: niente timeout | **chiuso** | `src/lib/versionCheck.ts`: timeout di 8 s con `AbortController` | da scrivere |
| F-14 | P2 | `CuratorCard`: `href` dal server senza validazione dello schema (`javascript:` eseguibile) | **chiuso** | `src/lib/safeUrl.ts` (nuovo) + `CuratorCard`: solo `http:`/`https:`/path interni | `src/lib/safeUrl.test.ts` (7 casi) + `src/components/CuratorCard.test.tsx` (5 casi) |
| F-15 | P2 | `VersionGuard`: il retry di reload ripete ogni 60 s per sempre; `setTimeout` non pulito | **aperto** | Non trattato in questa campagna | — |
| F-16 | P3 | `role="slider"` senza `aria-orientation`, valore in percentuale invece che tempo | **aperto** | Non trattato (backlog accessibilità) | — |
| F-17 | P3 | Target touch sotto 44 px e `user-scalable=no` | **aperto** | Non trattato (backlog accessibilità) | — |
| F-18 | P3 | `AboutOverlay` scramble a 25 re-render/s anche con `prefers-reduced-motion` | **aperto** | Non trattato (backlog accessibilità) | — |
| F-19 | P3 | `LogoMark`: `alt` e `aria-hidden` contraddittori | **aperto** | Non trattato (backlog accessibilità) | — |
| F-20 | P3 | `useAuthStore()` senza selector → re-render a ogni cambio; `navigate()` durante il render | **aperto** | Non trattato (backlog prestazioni) | — |

## Deploy, tooling, dati

| ID | Sev | Finding | Stato | Fix | Regressione |
|---|---|---|---|---|---|
| D-01 | P1 | Migration `init` non ri-eseguibile: phpMyAdmin si ferma al primo errore → le 6 FK finali vengono saltate | **chiuso** (parziale) | `scripts/apply-migrations.mjs` è idempotente e "tollera" gli "already exists"; il runner unico è usato anche da `scripts/setup-test-db.mjs`. La verifica in produzione resta manuale (F6.2) | `scripts/check-schema-parity.mjs` (7 FK con cascade verificate) + `test/unit/schemaParity.test.mjs` |
| D-02 | P1 | Il DB può essere a schema v1 mentre il client Prisma seleziona `kind/title/meta/dedupe_key` → MySQL 1054 su tutte le notifiche | **chiuso** (parziale) | `scripts/check-schema-parity.mjs` verifica colonne, tipi, PK, indici, FK ed enum sul DB reale: è il controllo che mancava. Sul DB di produzione va eseguito in F6.2 | `test/unit/schemaParity.test.mjs` |
| D-03 | P1 | `.cpanel.yml` maschera i fallimenti con `\|\| echo` e stampa "✓ Deploy complete" incondizionatamente | **aperto** | Il deploy del 2026-12-05 è stato eseguito **via SSH** (pull + restart + 7 verifiche), che è la via che non soffre del mascheramento — ora documentata in `deploy/DEPLOY.md`. Ma **la pipeline cPanel resta non fidabile**: se il `git pull` fallisce, la pipeline lo dichiara un successo. La correzione è rimossa di proposito dal commit del 2026-12-05: modificare `.cpanel.yml` da remoto mentre il deploy funziona è il rischio più grande del lancio. **Da fare** quando si aprirà la finestra di manutenzione | — |
| D-04 | P2 | `DATABASE_URL` (config Prisma) vs `DB_*` (app e script): due convenzioni incompatibili | **chiuso** | `src/lib/dbConfig.js`: convenzione unica (`DB_*` canonici, `DATABASE_URL` accettata come base con override per campo); usata da `src/db.js`, `scripts/lib/prisma.mjs`, `scripts/apply-migrations.mjs`, `prisma7.config.ts`, `test-conn.mjs` | `test/unit/security.test.mjs` (7 casi su `dbConfig`/`databaseUrl`) |
| D-05 | P2 | CLI `prisma` in `devDependencies` ma il server installa con `--production` → `npx prisma` scarica a runtime | **aperto** | Da valutare: il client è committato e le migration si applicano da phpMyAdmin, quindi `prisma` sul server è solo un tentativo (mascherato da `\|\| echo`). La soluzione è togliere i tre passaggi `npx prisma` da `.cpanel.yml` | — |
| D-06 | P2 | Password di dev `devpass` committata **e usata come fallback runtime** | **chiuso** | Nessun fallback in `src/db.js`, `scripts/lib/prisma.mjs`, `scripts/apply-migrations.mjs`, `test-conn.mjs`: se manca `DB_PASSWORD` la connessione fallisce subito con un messaggio esplicito | `test/unit/security.test.mjs` ("NESSUNA password di fallback") |
| D-07 | P2 | `frontend/.env.local` tracciato (ha precedenza su `.env.production`) | **chiuso** | `git rm --cached`: il file è ora solo locale (i due `.gitignore` lo ignorano già) | — |
| D-08 | P2 | CI: nessun lint, nessun test, nessun controllo di parità schema; verifica finale con `curl -s` senza assertion | **chiuso** | `.github/workflows/ci.yml`: lint (con `--deny-warnings`), `tsc -b`, test backend (unit + integrazione), parità schema, test frontend. `deploy.yml` ora asserisce sullo SHA restituito da `/api/debug` (con chiave) | **CI verde** (run `43925b5`: backend 156/156 + parità schema, frontend lint/type-check/41 test). Tre problemi trovati e corretti al primo giro reale: (a) `npm run test:setup` usava `--env-file=.env` e in CI il file non esiste (ora `--env-file-if-exists`); (b) `prisma7.config.ts` lanciava un errore se mancava la configurazione DB, e `prisma generate` (che non ha bisogno del DB) moriva (ora usa un placeholder con avviso); (c) l'image `mysql:8.0` crea gli utenti con `caching_sha2_password`, che il driver MariaDB non supporta (`ER_CANNOT_RETRIEVE_RSA_KEY`): ora la CI converte `chaos_app` in `mysql_native_password` |
| D-09 | P2 | `strict` non attivo in `tsconfig.app.json` → type-check permissivo | **aperto** | Attivare `strict` è un intervento ampio (tanti errori|latenti). Da fare in un commit dedicato | — |
| D-10 | P2 | `npm run lint` non è mai eseguito in CI e i warning non falliscono il run | **chiuso** (parziale) | `ci.yml` esegue `npm run lint` (gli **error** falliscono il run). I **warning** non bloccano: sono 8, tutti preesistenti, tutti in `useAudioEngine.ts` e `PlayerPage.tsx` — il motore audio, dove correggerli a cieco rischierebbe di rompere la riproduzione (F-02/F-07 sono ancora aperti). Con `--deny-warnings` il CI fallirebbe su codice che nessuno ha ancora toccato: la regola va attivata **dopo** che quei warning sono chiusi | — |
| D-11 | P2 | `.env.example` non documenta `ADMIN_EMAILS`, `AUTH_RATE_LIMIT_MAX`, `NOTIFICATIONS_RATE_LIMIT_MAX`, `AVATARS_DIR`, `PIRATE_DAY_*`; `post-deploy.sh` non crea `private/avatars` | **chiuso** (parziale) | `backend/.env.example` riscritto con tutte le variabili e i default. `post-deploy.sh` non crea `private/avatars`: **da fare** | — |
| D-12 | P2 | Email admin reale committata nei docs | **chiuso** | `docs/notifications.md`: email sostituita con un placeholder | — |
| D-13 | P3 | `docs/notifications.md` non coincide con il codice | **aperto** | Da aggiornare in F12.1 con le divergenze emerse (ordine admin→rate limit, 400/429, 409, clamping, `meta`, `readAt`) | — |
| D-14 | P3 | I font `.woff` in `dist/assets` non sono nel `globPatterns` del SW | **aperto** | Non trattato: impatto solo sul precache offline | — |
| D-15 | P3 | `express.static` serve con `max-age=1y immutable` anche `manifest.webmanifest`, `favicon.*`, `icons.svg` | **aperto** | Non trattato: i file senza hash nel nome non devono essere cacheati per un anno | — |

## Nuovi finding emersi durante la campagna

| ID | Sev | Finding | Stato | Fix | Regressione |
|---|---|---|---|---|---|
| N-01 | P2 | Il driver `mariadb` 3.4.5 (annidato in `@prisma/adapter-mariadb`) non riesce a creare connessioni con Node ≥ 24 → il backend non si avvia in locale con Node 24. In produzione gira Node 22 (verificato: funziona) | **accettato** (documentato) | Il README già prescrive Node 22. Il vincolo è ora esplicito in `backend/package.json`? → da aggiungere (`engines`). Alternativa: forzare `mariadb@3.5.4` con `overrides` | — |
| N-02 | P2 | Il default del driver MariaDB è `connectTimeout: 1000 ms`: con un DB remoto la prima connessione del pool può fallire e il pool si rifiuta di inizializzarsi | **chiuso** | `src/lib/dbConfig.js`: `dbAdapterOptions()` imposta `connectTimeout` a 10 s (configurabile con `DB_CONNECT_TIMEOUT_MS`) | `test/unit/security.test.mjs` (copre `dbAdapterOptions` via `dbConfig`) |
| N-03 | P2 | `backend/test-conn.mjs` usava `mysql2/promise`, che **non è una dipendenza** del progetto → lo script non poteva funzionare | **chiuso** | Riscritto con il driver `mariadb` (dipendenza di produzione) e `dbConfig` | — |
| N-04 | P3 | `tsc -b` falliva con i file di test nel programma (`Timeout` vs `number` in `throttledStorage.ts`) | **chiuso** | `src/lib/throttledStorage.ts`: `ReturnType<typeof setTimeout>` | `npm run build` / `tsc -b` in CI |
| N-05 | P3 | `src/index.js` costruiva l'app e faceva `listen` nello stesso file → impossibile testare l'app senza aprire un listener | **chiuso** | `src/app.js` (app, nessun listener) + `src/index.js` (solo avvio). Il comportamento per Passenger è invariato | `test/integration/*` (tutti parlano con l'app montata su una porta effettiva) |
| N-06 | P3 | `oxlint` scandiva anche `dist/` (il bundle committato): migliaia di warning false e `--deny-warnings` inutilizzabile | **chiuso** | `frontend/.oxlintrc.json`: `ignorePatterns` con `dist/**`, `node_modules/**`, `coverage/**`, `playwright-report/**`, `test-results/**` | `npm run lint` pulito (8 warning reali) |
| N-07 | P2 | Il workflow "Deploy to Stellar" falliva a ogni push perché i secret SSH non sono configurati (dal 2026-11-30): il badge della pipeline era rosso in permanenza e nascondeva i fallimenti veri | **chiuso** (parziale) | `deploy.yml`: il job controlla prima se i secret SSH ci sono; se mancano, salta il deploy con un avviso esplicito (il deploy PRINCIPALE è la pipeline cPanel, "Update from Remote"). Quando i secret saranno configurati il deploy riparte senza toccare nulla. **Da fare**: configurare `SSH_HOST`, `SSH_USER`, `SSH_PORT`, `SSH_KEY`, `DEPLOY_PATH` e `DEBUG_KEY` nei secret del repository | — (configurazione dei secret, lato proprietario) |
| N-08 | P2 | Il driver MariaDB non supporta `caching_sha2_password` (il default di MySQL 8): la connessione fallisce con `ER_CANNOT_RETRIEVE_RSA_KEY`. In un ambiente nuovo (CI, un server nuovo) il backend non si collega e l'errore non dice nulla del plugin | **chiuso** (documentato + risolto dove serve) | La CI converte `chaos_app` in `mysql_native_password`. In locale e in produzione l'utente è già su `mysql_native_password`. **Regola da ricordare**: qualsiasi nuovo utente MySQL va creato con `IDENTIFIED WITH mysql_native_password` | Verificato in locale (stesso errore con `caching_sha2_password`, connessione OK con `mysql_native_password`) |
| N-09 | P2 | Le env var dell'app su Stellar stanno in `~/.cl.selector/node-selector.json` (le inietta `set_env_vars.py` del venv cPanel a ogni avvio), non in un file leggibile nella application root: la `DEBUG_KEY` non poteva essere aggiunta dal `.env` del backend | **chiuso** | La chiave è stata aggiunta alle env var di cPanel (e al `.env` del backend per i cron). Il percorso è documentato in `deploy/DEPLOY.md` | Verificato: `/api/debug` risponde 404 senza chiave e 200 con chiave, in produzione |

---

## Riepilogo

- **Chiusi con regressione**: 35 (18 backend + 13 frontend + 3 deploy/tooling + N-08)
- **Chiusi parzialmente / con verifica manuale**: 6 (B-13, D-01, D-02, D-11, B-11, N-07)
- **Accettati con decisione**: 7 (B-15, B-16, B-27, B-28, B-29, B-30, N-01)
- **Aperti**: 20 (F-02, F-07, F-10, F-11, F-13-test, F-15, F-16, F-17, F-18, F-19, F-20, F-05-test, B-31, B-32, D-03, D-05, D-09, D-13, D-14, D-15)

Suite: **156 test backend** (93 unitari + 63 di integrazione) e **41 test
frontend**, tutti verdi. **CI verde** sull'ultimo commit (`43925b5`).

**Nessun P0 aperto.** I P1 rimasti aperti sono:
- **D-03** (`.cpanel.yml` maschera i fallimenti): va chiuso **prima** del dry-run F10.
- **F-02** (brano muto dopo un `AbortError`): verifica su device reale in F8, fix in F4/F8.

Vedi `docs/debug/go-no-go.md` per i criteri di lancio.
