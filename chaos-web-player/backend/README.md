# Chaos Radio backend — README sviluppatore

Backend Express + Prisma per il web player Chaos Radio, **live su [radio.chaosroom.online](https://radio.chaosroom.online)**.

## Stack

- **Node.js 22** (cPanel Stellar prod, dev WSL) — richiede **≥ 22.6** per `--experimental-strip-types` sui `.ts` del client Prisma; da **22.18** il type-stripping è nativo (nessun flag)
- **Express 5**
- **Prisma 7.10** con `@prisma/adapter-mariadb` + driver `mariadb` (MariaDB è compatibile con MySQL 8)
- **MySQL 8** (via WSL in dev, via cPanel in prod)
- **JWT** in cookie httpOnly, **bcrypt** per le password
- **TypeScript runtime**: type-stripping nativo di Node (nessuna dipendenza `tsx`)

## Quickstart (dev locale)

### Prerequisiti

- **WSL 2** con Ubuntu 24.04 (o distro simile con systemd attivo)
- **MySQL 8** installato in WSL con `bind-address = 0.0.0.0` e utente `chaos_app` con `mysql_native_password` + `ALL PRIVILEGES ON *.* WITH GRANT OPTION`
- **Node.js 22** in WSL (da NodeSource `setup_22.x`)

### Setup

```bash
# 1. Dipendenze
npm install
# dotenv è in dependencies: NON viene importato da src/ (le env vars
# dell'app arrivano dal pannello cPanel / dal process.env). Resta per
# prisma7.config.ts e per gli script CLI (--env-file).

# 2. Configurazione env
cp .env.example .env
# Modifica .env: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, JWT_SECRET

# 3. Migration
DB_HOST=127.0.0.1 npx prisma migrate dev --name init
# (genera il client TypeScript in generated/prisma/ e applica migration al DB)

# 4. Avvio server (dev)
npm run dev
```

Server in ascolto su `http://localhost:3001`. Health check: `GET /api/health`.

### Setup MySQL da zero (riferimento rapido, in WSL)

```bash
wsl -u root apt install -y mysql-server
wsl -u root sed -i 's/^bind-address.*=.*127.0.0.1/bind-address = 0.0.0.0/' /etc/mysql/mysql.conf.d/mysqld.cnf
wsl -u root service mysql restart

wsl -u root mysql -e "
  CREATE DATABASE IF NOT EXISTS chaos_radio;
  CREATE USER IF NOT EXISTS 'chaos_app'@'%' IDENTIFIED WITH mysql_native_password BY 'devpass';
  GRANT ALL PRIVILEGES ON *.* TO 'chaos_app'@'%' WITH GRANT OPTION;
  FLUSH PRIVILEGES;
"
```

## Setup portproxy Windows (riferimento rapido)

Da PowerShell come amministratore:
```powershell
$wslIp = wsl hostname -I
netsh interface portproxy add v4tov4 listenaddress=127.0.0.1 listenport=3001 connectaddress=$wslIp connectport=3001
New-NetFirewallRule -DisplayName "WSL MySQL" -Direction Inbound -LocalPort 3306 -Protocol TCP -Action Allow
```

Dopo un riavvio di WSL, rieseguire il blocco con il nuovo `$wslIp`.

## Script

| Script | Cosa fa |
|---|---|
| `npm run dev` | `node --experimental-strip-types --watch src/index.js` (dev) |
| `npm start` | `node --experimental-strip-types src/index.js` (produzione) |
| `npm run scan` | scansiona `private/audio/*.mp3`, estrae tag ID3 + cover, sincronizza `tracks` e calcola le waveform mancanti (vedi `scripts/scan.js`) |
| `npm run waveforms` | calcola la waveform (picchi) dei brani che non ce l'hanno ancora — vedi `scripts/generate-waveforms.js`. `-- --force` ricalcola tutti |
| `npm run pirate-day` | pubblica l'edizione Pirate Day dal `manifest.json` (o la ripulisce se scaduta) — vedi `scripts/pirate-day.js` |
| `npm run pirate-day:init` | genera/aggiorna il `manifest.json` dell'edizione successiva (curatore, descrizione, data) — vedi `scripts/pirate-day-init.js` |
| `npm run seed` | popola DB con dati demo (admin, playlist show-list, playlist pirate-day-23, 5 notifiche) — vedi `scripts/seed.js` |
| `npm run test:smoke` | E2E smoke test (auth, tracks, favorites, playlists, notifications, regole Pirate Day). |
| `npm run prisma:studio` | GUI Prisma per ispezionare il DB |
| `npm run prisma:generate` | rigenera il client TypeScript in `generated/prisma/` |
| `npm run prisma:migrate` | `prisma migrate dev` (crea/aggiorna migration) |
| `npm run prisma:deploy` | `prisma migrate deploy` (per produzione) |

Dettagli su ogni script: vedi `scripts/README.md`.

## Endpoint API

Base: `/api`. Tutti richiedono autenticazione (cookie `token` httpOnly) tranne:
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/health` (pubblico: stato del processo)
- `GET /api/version` (pubblico: contratto API, build in esecuzione, boot time)
- `GET /api/debug` (pubblico: processo, env check, `git.sha`, strumenti di sistema)
- `GET /api/avatars/:file` (pubblico: avatar del curatore del Pirate Day)

> `GET /api/debug` è **protetto**: richiede l'header `X-Debug-Key` con lo
> stesso valore di `DEBUG_KEY` (confronto a tempo costante).
>
> - `DEBUG_KEY` **non impostata** → la rotta risponde **404**: non
>   esiste. Un deploy che dimentica la chiave non lascia un endpoint
>   aperto (fail-closed).
> - chiave sbagliata o assente → **404** (non 401/403: dal punto di
>   vista di chi scansiona la rotta non deve risultare che esista).
>
> Espone `DB_HOST`, `DB_USER`, `DB_NAME`, `DB_PORT`, il cwd, il PID e la
> **lunghezza** del JWT secret (non il valore): è una diagnostica utile
> (serve a capire quale codice sta girando) ma è information disclosure,
> quindi va protetta.
>
> La chiave si imposta nel file `.env` dell'application root (non nel
> pannello cPanel: lì sarebbe leggibile da tutti i task).
>
> ```bash
> curl -s -H "X-Debug-Key: $DEBUG_KEY" https://radio.chaosroom.online/api/debug
> ```

### Header `X-Chaos-Contract`

**Ogni** risposta `/api/*` (inclusi 404 e 500) porta l'header:

```
X-Chaos-Contract: 1
```

Il valore è il contratto API dichiarato dal processo, **congelato al boot**
(vedi `src/lib/contract.js` e la sezione "Contratto API e skew" più in
basso). Il frontend lo confronta con il contratto baked nel proprio bundle:
è così che un utente connesso scopre che il bundle è vecchio (e si
ricarica) o che il server è vecchio (e gli si dice "aggiornamento in
corso").

### Contratto API e skew

`chaos-web-player/contract.json` è la **fonte unica** del contratto API:

```json
{ "apiContract": 1 }
```

- **Regola di bumping**: si alza il numero solo per i cambiamenti che
  possono rompere un client più vecchio (campo rinominato/rimosso,
  endpoint cambiato, semantica diversa). Un endpoint nuovo o un campo
  nuovo *opzionale* **non** richiedono il bump: altrimenti ogni deploy
  farebbe ricaricare tutti gli utenti connessi.
- Il **backend** lo legge in modo sincrono **al boot** (`src/lib/contract.js`)
  e lo espone nell'header `X-Chaos-Contract` e in `GET /api/version`. Non
  cambia mai a runtime, nemmeno dopo un `git pull` che sostituisce il file
  su disco: il processo in esecuzione dichiara il *proprio* contratto.
- Anche lo **SHA del commit** è congelato al boot (`bootSha` in
  `src/lib/deployInfo.js`): dopo un `git pull` il `.git` su disco è già
  quello nuovo, ma il processo continua a girare con il codice vecchio.
  Leggerlo a richiesta farebbe dichiarare il commit nuovo mentre gira il
  vecchio — il debug mentirebbe proprio quando serve.
- Il **frontend** lo bakea nel bundle (`frontend/src/lib/contract.ts`, via
  la `define` di `vite.config.ts`) e lo confronta con quello del server
  (`frontend/src/components/VersionGuard.tsx`).

Diagnostica rapida:

```bash
curl -s https://radio.chaosroom.online/api/version
# → {"contract":1,"build":{"sha":"ca4a815","source":"git"},"bootedAt":"…","uptime":123}
```

Se `contract` del server ≠ contratto del bundle, l'utente vedrà un banner
("Aggiornamento del server in corso" / "Aggiornamento dell'app in corso"),
non un errore. Vedi `docs/sync.md`.

### Versione e revisione

```
GET /api/version                   (pubblico) → 200 { contract, build: {sha, source}, bootedAt, uptime }
GET /api/library/revision          (auth)     → 200 { revision: "<32 hex>" }
```

`GET /api/library/revision` restituisce un token di revisione della
libreria: l'hash del **contenuto semantico** di `tracks`,
`playlist_items` e `playlists` (non dei timestamp: `upsertTrack` aggiorna
i metadati senza toccare `addedAt`). Il client lo interroga ogni 60s e
ricarica la libreria solo se il token è cambiato. Il token è calcolato al
volo con una cache in-process di 30s: una query ogni 30s indipendentemente
dal numero di client connessi. Nessuna modifica allo schema del DB
(invariante I10).

### Contratto `Track`

Ogni brano esposto dalle API (`/api/tracks`, `/api/playlists/*`,
`/api/favorites`) è il record Prisma **più** il flag:

```jsonc
{
  "id": 12,
  "title": "Fetish For Sampling",
  "artist": "Marco Hack",
  "filePath": "/…/private/audio/pirate-day/01 - ….mp3",
  "coverPath": "/…/private/covers/cover-….jpg",   // .jpg oppure .png (vedi sotto)
  "addedAt": "2026-11-13T22:35:53.407Z",
  "favoriteable": false        // ← false = il brano NON è preferitabile
}
```

`favoriteable` è calcolato dal server con **un solo predicato**
(`isFavoriteable` in `src/lib/pirateDay.js`): un brano non è preferitabile
se appartiene a una playlist `PIRATE_DAY` **oppure** se il suo file sta
dentro `PIRATE_DAY_DIR`. Lo stesso predicato fa da guard in
`POST /api/favorites/:id` → **403 forbidden**: la UI non può quindi mostrare
un cuore che il server rifiuterebbe (i brani del Pirate Day non sono
preferitabili, invariante I3).

### Tracks

```
GET /api/tracks                    (auth) → 200 [Track] ordinati per addedAt desc
GET /api/tracks/:id                (auth) → 200 Track | 404
GET /api/tracks/:id/stream         (auth) → 200 audio/mpeg, Range supportato → 206
GET /api/tracks/:id/cover          (auth) → 200 image/jpeg | image/png | 404
GET /api/tracks/:id/waveform       (auth) → 200 { waveform: "<base64>" } | 404
```

`GET /api/tracks/:id/stream` risponde **206 Partial Content** a una richiesta `Range` (non 200 con il file intero): vedi la sezione hardening più in basso.

`GET /api/tracks/:id/waveform` restituisce i 300 picchi del brano serializzati in base64 (400 caratteri). Restituisce 404 se la waveform non è ancora stata calcolata: in quel caso il frontend mostra la waveform decorativa di fallback.

### Favorites

```
GET    /api/favorites              (auth) → 200 [Track] (i non preferitabili sono esclusi)
POST   /api/favorites/:trackId     (auth) → 204 | 403 (brano non preferitabile) | 404
DELETE /api/favorites/:trackId     (auth) → 204
```

### Playlists

```
GET /api/playlists/show-list       (auth) → 200 { title, items: [Track] }
GET /api/playlists/pirate-day      (auth) → 200 { title, curator, description, startsAt, endsAt, items: [Track] } | 404 (nessuna edizione attiva)
```

La show list **non** contiene mai i brani del Pirate Day (filtro per path
**e** per dati).

### Avatars

```
GET /api/avatars/:file              (pubblico) → 200 image/* | 404 { error: "avatar_not_found" }
```

L'avatar del curatore è un **file** in `private/avatars/`, non una colonna
del DB (vedi `src/lib/avatarStore.js`): il path è derivato dal nome, che
segue il pattern `curator-<edizione>.<ext>`.

- **Rotta pubblica**: un avatar non è un dato riservato e deve caricare in
  un `<img>` anche senza sessione valida.
- **Whitelist sul nome**: `isValidAvatarName` accetta solo
  `curator-<numero>.<png|jpg|jpeg|webp|avif>` → niente slash, niente `..`,
  niente path traversal.
- **404 distintivo**: `avatar_not_found` (≠ il `not_found` del catch-all
  `/api`) dice se la rotta è montata ma il file manca.
- **Cache**: `public, max-age=86400`. Il nome cambia a ogni edizione, quindi
  un giorno di cache non lascia a schermo l'avatar precedente.
- Il frontend ci mette dentro la URL **relativa** (`/api/avatars/curator-25.jpg`):
  risolta sull'origin, in dev passa dal proxy Vite `/api`.

Il cleanup del Pirate Day (`scripts/pirate-day.js`) cancella l'avatar
dell'edizione scaduta insieme ai brani.

Env: `AVATARS_DIR` (default `private/avatars`; in produzione path assoluto,
uguale per l'app e per i cron).

### Notifications

```
GET    /api/notifications?page=0&limit=20  (auth) → 200 { items, total, page, limit, unreadCount }
POST   /api/notifications                   (auth + admin) → 201 { id, title, body, kind, createdAt, read } | 400 | 403 | 404 | 409
POST   /api/notifications/read-all          (auth) → 204
POST   /api/notifications/:id/read          (auth) → 204 | 403 (notifica target di un altro utente) | 404
DELETE /api/notifications/:id               (auth + admin) → 204 | 404
```

Le notifiche sono uno **storico**: `GET` restituisce tutto quello che
l'utente può vedere (broadcast `user_id IS NULL` + notifiche target a lui),
dal più recente al più vecchio, **inclusi quelle già lette**.

- `read` / `readAt` dicono se (e quando) l'utente le ha viste: lo stato è
  per utente e vive in `notification_reads`.
- `unreadCount` è calcolato dal server (con la paginazione non può essere
  derivato dal client).
- `kind` dice l'origine: `NEW_TRACKS` (brani nuovi in show list),
  `PIRATE_DAY` (nuova edizione) o `CUSTOM` (creata a mano).
- `meta` porta i dati strutturati (brani arrivati, edizione, slug…).

**Lettura**: il solo fatto di **visitare** la pagina notifiche chiama
`POST /api/notifications/read-all`, che marca come lette **tutte** le
notifiche visibili (non solo la pagina caricata). Non serve cliccare le
notifiche.

**Creazione (admin)**: `POST /api/notifications` accetta
`{ title?, body, userId?, dedupeKey? }` — `body` obbligatorio (max 2000
caratteri), `userId` omesso = broadcast. Sono ammessi solo gli admin
(elencati in `ADMIN_EMAILS`): se la variabile non è impostata l'endpoint
è chiuso a tutti. `dedupeKey` rende la creazione idempotente.

> **Riferimento completo** (payload, codici di errore, esempi, test,
> troubleshooting): [`docs/notifications.md`](../docs/notifications.md).

### Auth flow

```
POST /api/auth/register  { email, password, displayName? }  → 201 { user } + Set-Cookie
POST /api/auth/login     { email, password }               → 200 { user } + Set-Cookie
POST /api/auth/logout    (auth)                           → 204 + Clear-Cookie
GET  /api/auth/me         (auth)                           → 200 { user }
```

`/auth/login` e `/auth/register` sono protetti da un rate limit: **20
richieste ogni 15 minuti per IP** in produzione, configurabile con
`AUTH_RATE_LIMIT_MAX`.

Il default è 20 (decisione del 2026-12-05): 5 era troppo stretto per un
servizio pubblico — su una IP condivisa (NAT aziendale, CGNAT degli
operatori mobili) il login legittimo finiva in 429. 20 resta stretto
abbastanza da non rendere utile il brute force (3000 tentativi per 15
minuti per IP).

## Vincoli Prisma 7 / driver adapter

Prisma 7 ha introdotto breaking changes rispetto a Prisma 5:

1. **Richiede un driver adapter esplicito**. Non esiste un adapter MySQL ufficiale, ma `@prisma/adapter-mariadb` (con driver `mariadb`) è compatibile con MySQL 8.
2. **Genera solo TypeScript** (`generated/prisma/client.ts`, no più `.js`). Per importare il client: `import { PrismaClient } from "../generated/prisma/client.ts"` (path relativo + estensione `.ts` esplicita).
3. **Config file separato**: `prisma7.config.ts` contiene `DATABASE_URL` (letto da env via `dotenv/config`).
4. **Output custom**: il client viene generato in `generated/prisma/` (non più in `node_modules/@prisma/client`).
5. **Database URL separate env vars**: `PrismaMariaDb` non accetta connection string, richiede `host`, `port`, `user`, `password`, `database` come campi separati.

Per eseguire il backend serve **Node ≥ 22.6** (per `--experimental-strip-types` sui `.ts` di Prisma). Da **Node 22.18** il flag non serve: il type-stripping è attivo di default. `tsx` non è più usato né è una dipendenza.

## Struttura

```
backend/
├── prisma/
│   ├── schema.prisma        # 7 modelli + 2 enum
│   └── migrations/          # versionate, applicate in prod via phpMyAdmin import
├── prisma7.config.ts        # config Prisma 7 (URL derivata da DB_* / DATABASE_URL)
├── generated/
│   └── prisma/              # client TS generato (committato, gitignored per build future)
├── src/
│   ├── app.js               # costruzione dell'app Express (Nessun listener: è il punto di aggancio dei test)
│   ├── index.js             # entry point: avvia l'app (helmet, CORS, routes, static, SPA fallback, /api/debug)
│   ├── db.js                # Prisma singleton + driver adapter MariaDB
│   ├── lib/
│   │   ├── jwt.js           # sign/verify HS256, fail-fast se SECRET mancante
│   │   ├── paths.js         # percorsi condivisi (PIRATE_DAY_DIR, isPathInside)
│   │   ├── notifications.js # creazione notifiche condivisa da API e script (createNotification, notifyNewTracks, notifyPirateDay)
│   │   ├── pirateDay.js     # predicati Pirate Day: pirateDayTrackIds, isPirateDayPath, isFavoriteable, toTrackDto
│   │   ├── avatarStore.js   # path dei file avatar del curatore (nessuna colonna nel DB)
│   │   ├── deployInfo.js    # SHA del commit in esecuzione (env DEPLOY_SHA, git, o lettura di .git/HEAD)
│   │   └── waveformStore.js # path dei file di waveform (nessuna colonna nel DB)
│   ├── middleware/
│   │   ├── auth.js          # requireAuth (legge cookie, popola req.user)
│   │   ├── admin.js         # requireAdmin (email in ADMIN_EMAILS; vuoto = endpoint chiuso)
│   │   ├── error.js         # HttpError + errorHandler (Prisma-aware: P2002, P2025, 4xx del body parser)
│   │   └── rateLimit.js     # authRateLimit (20/15min prod, AUTH_RATE_LIMIT_MAX) + streamRateLimit + notificationsRateLimit
│   └── routes/
│       ├── auth.routes.js
│       ├── tracks.routes.js
│       ├── favorites.routes.js
│       ├── playlists.routes.js
│       ├── notifications.routes.js
│       └── avatars.routes.js  # rotta PUBBLICA: avatar del curatore (private/avatars/)
└── scripts/
    ├── _shared.mjs            # env loader (dotenv), prisma factory, helpers
    ├── lib/                   # moduli condivisi dagli script (prisma, audioScan, curator)
    ├── scan.js                # cron: scansiona /private/audio, ID3 → tracks, waveform, notifica nuovi brani
    ├── generate-waveforms.js  # ricalcola solo le waveform mancanti
    ├── pirate-day.js          # cron: pubblica l'edizione dal manifest / ripulisce quella scaduta
    ├── pirate-day-init.js     # genera il manifest dell'edizione successiva
    ├── seed.js                # admin + playlist + notifiche demo
    └── smoke-test.mjs         # E2E smoke test
```

## Note su deploy produzione (Namecheap Stellar)

In produzione, il backend gira su cPanel Application Manager (Phusion Passenger). Differenze dal dev:

- **Env vars via pannello cPanel**, non da un file: il backend **non** carica `.env` (importare `dotenv/config` su cPanel shared rompe per la cache di Passenger — vedi `deploy/DEPLOY.md`). Il file `backend/.env` esiste solo per gli **script CLI e i cron**, che lo leggono con `node --env-file=.env`.
- **`dotenv` resta in `dependencies`** per `prisma7.config.ts` e per gli script.
- **Portproxy Windows → WSL** solo per dev. In prod, il backend gira direttamente su Stellar.
- **MySQL** è in `localhost` (sulla stessa macchina Stellar).
- **MySQL auth plugin**: `mysql_native_password` (NON `caching_sha2_password` di default in MySQL 8.x, che causa `PROTOCOL_CONNECTION_LOST` con `mariadb` driver).
- **Prisma `migrate deploy`** NON può essere eseguito senza terminale: si applica la migration via phpMyAdmin import del file `prisma/migrations/<timestamp>_init/migration.sql`.
- **Il frontend è servito dall'app Express** (`express.static` su `chaos-web-player/frontend/dist`), non da Apache: il `.htaccess` del doc root è solo il blocco di configurazione Passenger generato da CloudLinux.

Per dettagli sul deploy, vedi `../deploy/DEPLOY.md`.

## Scanner audio (cron)

L'admin carica MP3 via FTP/SFTP in `backend/private/audio/`. Lo script `npm run scan` legge i tag ID3, estrae cover art embedded, e popola la tabella `tracks`.

In produzione Stellar il job è schedulato con **cPanel Cron Jobs** (è attivo):

```
*/5 * * * * cd /home/USER/radio.chaosroom.online/chaos-web-player/backend && /usr/bin/node --experimental-strip-types scripts/scan.js >> logs/scan.log 2>&1
```

> Sostituisci `USER` col tuo username cPanel. La cartella `logs/` viene creata automaticamente da `.cpanel.yml` ad ogni deploy. Gli script leggono le env vars da `backend/.env` (`node --env-file=.env`): `PIRATE_DAY_DIR` va impostata con un path **assoluto** (vedi `deploy/DEPLOY.md`), altrimenti il criterio "è un brano del Pirate Day?" dell'app e quello dello scanner possono divergere.

Env opzionali:
- `MUSIC_DIR` (default: `private/audio`) — dove cercare i `.mp3`
- `COVERS_DIR` (default: `private/covers`) — dove salvare le cover estratte
- `SCAN_BATCH_SIZE` (default: 20) — file processati in parallelo per batch
- `WAVEFORMS_DIR` (default: `private/waveforms`) — dove salvare i picchi delle waveform
- `WAVEFORM_TIMEOUT_MS` (default: 60000) — timeout per brano durante il calcolo della waveform

### Le cover

La cover embedded nel tag ID3 viene salvata in `COVERS_DIR` con un nome
derivato dall'hash del path audio (`cover-<hash>.jpg`).

**Il formato segue il file reale, non viene forzato**:

| Sorgente | Cosa viene salvato | Content-Type servito |
|---|---|---|
| JPEG | `cover-<hash>.jpg` | `image/jpeg` |
| PNG | `cover-<hash>.jpg` **se** sull'host c'è ImageMagick (più leggero da servire) | `image/jpeg` |
| PNG | `cover-<hash>.png` **altrimenti** | `image/png` |

Il Content-Type lo mette `res.sendFile` in base all'estensione, quindi
l'API serve sempre il tipo giusto. Il frontend non guarda mai il path
(usa sempre `/api/tracks/:id/cover`), quindi i due casi sono equivalenti
lato UI.

ImageMagick **non è un requisito**: su Stellar non è installato, e la
conversione PNG→JPEG è solo un'ottimizzazione (un JPEG da ~100 KB contro
un PNG da ~1 MB, servito a ogni client). Senza convertitore la cover PNG
viene comunque salvata e servita. Il convertitore viene cercato **una
volta sola** per host (`magick`, poi `convert`) e i temporanei vanno in
`os.tmpdir()`, mai nella cartella delle cover.

> Attenzione: il comando `convert` su **Windows** non è ImageMagick, è il
> convertitore FAT→NTFS di sistema (`C:\Windows\System32\convert.exe`).
> Per questo la sonda usa `convert -version` (che quel programma
> rifiuta) e non si fida del nome del binario.

Lo script è idempotente: rieseguendolo non duplica righe (UPSERT su `file_path`) e cancella i track orfani (file presenti in DB ma non più su disco). Vedere `scripts/README.md` per i dettagli.

**Notifica "nu mix in Show List"**: a ogni giro lo scanner confronta i
file trovati con quelli già in `tracks`: se sono entrati brani nuovi (e non
sono brani del Pirate Day, che hanno già la notifica dedicata) crea **una
notifica broadcast per batch** con l'elenco dei brani. Il giro senza novità
non genera nulla.

## Waveform dei brani (picchi)

Il player mostra la forma d'onda reale di ogni brano: 300 bucket con l'ampiezza del segmento corrispondente, serializzati in base64 e salvati in `private/waveforms/waveform-<trackId>.txt`.

**Dove viene calcolata**: dallo `scan` (e da `npm run waveforms`), che ricalcola **solo** i brani senza file. Dopo il primo passaggio non costa più nulla.

**Come viene calcolata**: su Stellar **non c'è ffmpeg** (verificabile con `GET /api/debug` → `tools.ffmpeg.available === false`), e i brani in libreria sono **CBR 320 kbps**, quindi l'euristica "dimensione del frame ∝ energia" produrrebbe una linea piatta. Serve un decoder vero: si usa **`mpg123-decoder`**, la build WebAssembly di mpg123 (nessuna dipendenza nativa, gira su Node 20+).

Tre scelte, ognuna verificata su un MP3 reale di produzione:

- **Decode a chunk**: i frame MPEG vengono passati a `decodeFrames()` a gruppi di 64, così il PCM non viene mai materializzato per intero. Picco di memoria **60 MB** invece di 172 MB (importante su hosting condiviso). Un brano da 171 s decodifica in ~400 ms.
- **RMS, non max**: il valore massimo per bucket su un master moderno compresso è a pieno scala ovunque, e la waveform risulterebbe piatta. L'RMS riflette l'energia media del bucket.
- **Normalizzazione adattiva**: la finestra in dB non è fissa (-60..0 dB schiaccia i brani loud in cima al 100%) ma calcolata sul brano stesso, dal 5° al 95° percentile.

**Perché un file e non una colonna nel DB**: Stellar non ha terminale e `prisma migrate deploy` su quell'hosting è inaffidabile (stesso problema del client WASM di Prisma 7). Una migrazione non applicata che aggiunge una colonna a `tracks` farebbe fallire **tutte** le query sui brani, portando giù l'app intera. Il path del file si deriva dal `trackId`, quindi non serve nessuna colonna.

## Hardening di Fase 8

Miglioramenti di sicurezza/robustezza applicati durante l'implementazione della Fase 8 del piano:

- **JWT_SECRET minimo 32 caratteri** (`src/lib/jwt.js`): il backend rifiuta di avviarsi se `JWT_SECRET` è troppo corto. Genera uno nuovo con `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`.
- **Validazione email robusta** (`src/routes/auth.routes.js`): regex + cap di lunghezza (254 char, RFC 5321) invece del semplice `includes("@")` originale.
- **Cap lunghezza password e displayName** (anti-abuse): password 8–128 char, displayName ≤ 64 char.
- **Defensive path check nello scanner** (`scripts/scan.js`): evita symlink loop, scarta file fuori da `MUSIC_DIR`, validazione magic bytes JPEG sulle cover (max 5 MB).

## Range request sullo stream audio

`GET /api/tracks/:id/stream` usa **`res.sendFile()`**, non `fs.createReadStream().pipe(res)`.

La differenza è cruciale: `sendFile` (wrapper di `send`) gestisce nativamente le Range request, e `createReadStream` **no**. La vecchia implementazione dichiarava `Accept-Ranges: bytes` ma **ignorava** l'header `Range`: ogni seek del player riscaricava l'intero MP3.

Misurato su un brano da 14,5 MB:

| Implementazione | `Range: bytes=100-199` | Byte ricevuti |
|---|---|---|
| `createReadStream().pipe(res)` | `200 OK`, nessun `Content-Range` | **14.500.000** (file intero) |
| `res.sendFile()` | `206 Partial Content`, `Content-Range: bytes 100-199/14524451` | **100** |

`sendFile` inoltre imposta `ETag`/`Last-Modified` e **chiude lo stream quando il client abortisce** la connessione: il browser lo fa a ogni seek, e senza quella gestione il server continuava a leggere il file da disco scrivendo in un socket morto.

C'è un test di regressione nello smoke test (`Range: bytes=0-99` → deve dare `206` + `Content-Range` + 100 byte).

## Diagnostica dell'ambiente host

`GET /api/debug` espone anche `tools`, con la disponibilità degli strumenti di sistema calcolata **al boot** (non per richiesta: la sonda lancia dei processi):

```json
"tools": {
  "ffmpeg":  { "available": false, "reason": "non installato" },
  "ffprobe": { "available": false, "reason": "non installato" }
}
```

Serve a capire cosa si può usare su quel server. La stessa sonda è anche in `.cpanel.yml` (`[deploy] ffmpeg: ...`), quindi l'informazione compare anche nel log del deploy.

**`git.sha`** dice quale commit sta **davvero** in esecuzione:

```json
"git": { "sha": "951be15", "source": "gitdir" }
```

`source` può essere `env` (`DEPLOY_SHA`), `git` (comando `git` disponibile) o
`gitdir` (lettura diretta di `.git/HEAD` + `.git/refs/heads/<branch>`: è il
caso di Passenger, dove `git` non è nel PATH). Con questo campo la trappola
"frontend nuovo, backend vecchio" è visibile al primo colpo d'occhio.

> **Attenzione**: `/api/debug` è **protetto** dall'header `X-Debug-Key` (vedi "Endpoint API"). Senza `DEBUG_KEY` configurata la rotta non esiste (404).
- **Smoke test E2E** (`scripts/smoke-test.mjs`): verifiche automatizzate sugli endpoint principali (auth, tracks, favorites, playlists, notifications, Range request, waveform, regole Pirate Day). Da usare prima di ogni deploy in prod:

  ```bash
  # Contro dev locale
  npm run test:smoke

  # Contro produzione (PowerShell)
  $env:SMOKE_BASE_URL="https://radio.chaosroom.online"; npm run test:smoke

  # Contro produzione (bash)
  SMOKE_BASE_URL=https://radio.chaosroom.online npm run test:smoke
  ```

  In produzione il rate limit su `/auth/*` (20 req / 15 min per IP) può
  essere esaurito dal test stesso: i check che lo toccano diventano
  **skip** (non fallimenti) e il test si ferma con un messaggio esplicito.
  Per eseguirlo per intero serve `AUTH_RATE_LIMIT_MAX` abbastanza alto
  (≥ 30) nel pannello env vars.
