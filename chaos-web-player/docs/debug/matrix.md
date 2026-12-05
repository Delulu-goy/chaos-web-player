# Matrice endpoint × stato — API di Chaos Radio

> Costruita in F1.4 (verifica dei 404/400/500 sulle rotte). Ogni riga
> elenca gli status che l'endpoint può restituire e **da cosa dipende**.
> Le celle marcate ⚠ sono quelle che il codice non copriva (ora coperte
> da una regressione) o che restano una decisione esplicita.

Contratto API: **2** (bump del 2026-12-05: il DTO del brano non espone
più `filePath`/`coverPath`).

## Riepilogo dei formati di errore

Tutti gli errori passano da `errorHandler` (`src/middleware/error.js`):

| Body | Quando |
|---|---|
| `{ "error": "validation", "details": { "field": "…" } }` | input non valido (400) |
| `{ "error": "unauthorized" }` | manca la sessione o il token non è valido (401) |
| `{ "error": "forbidden" }` | sessione valida ma l'utente non ha il permesso (403) |
| `{ "error": "not_found" }` | risorsa assente **o** path fuori dalla root (404) |
| `{ "error": "conflict" }` | unicità violata (409) — **senza** dettagli sul DB |
| `{ "error": "payload_too_large" }` | body > 1 MB (413) |
| `{ "error": "rate_limited", "details": { … } }` | limite di frequenza (429) |
| `{ "error": "internal" }` | errore non previsto (500) |

Il 404 di `/api/debug` **senza chiave** è intenzionale: dal punto di vista
di chi scansiona la rotta non deve risultare che esista.

## `/api` (pubblico)

| Endpoint | 200 | 400 | 401 | 403 | 404 | 409 | 429 | 500 |
|---|---|---|---|---|---|---|---|---|
| `GET /api/health` | sempre | — | — | — | — | — | — | ⚠ mai (è il probe) |
| `GET /api/version` | sempre | — | — | — | — | — | — | ⚠ mai |
| `GET /api/debug` | con `X-Debug-Key` corretto | — | — | — | **senza chiave o chiave sbagliata** | — | — | ⚠ mai |
| `GET /api/avatars/:file` | file valido | — | — | — | nome fuori whitelist **o** file assente | — | — | ⚠ mai |
| `GET /api/route-inesistente` | — | — | — | — | `not_found` | — | — | ⚠ mai |

## `/api/auth`

| Endpoint | 200 | 201 | 204 | 400 | 401 | 404 | 409 | 429 |
|---|---|---|---|---|---|---|---|---|
| `POST /api/auth/register` | — | creato + cookie | — | email/password non validi, body non valido | — | — | email già registrata (senza dettagli sul campo) | oltre 5 req/15 min per IP |
| `POST /api/auth/login` | ok + cookie | — | — | email/password non validi (incluso tipo sbagliato) | credenziali errate **o** utente inesistente (stesso corpo, timing uniformato) | — | — | oltre 5 req/15 min per IP |
| `GET /api/auth/me` | sessione valida | — | — | — | manca/malformato il cookie | — | — | — |
| `POST /api/auth/logout` | — | — | ok, cookie rimosso | — | — | — | — | — |

## `/api/tracks` (tutti richiedono sessione)

| Endpoint | 200 | 400 | 401 | 403 | 404 | 429 | 500 |
|---|---|---|---|---|---|---|---|
| `GET /api/tracks` | lista DTO (con `favoriteable`, `coverMime`) | — | senza sessione | — | — | — | ⚠ mai |
| `GET /api/tracks/:id` | DTO **identico** alla lista | id non intero (incl. `"12abc"`) | senza sessione | — | brano assente | — | ⚠ mai |
| `GET /api/tracks/:id/stream` | file audio (206 con Range) | id non intero | senza sessione | — | brano assente **o** file fuori da `MUSIC_DIR` **o** file mancante | oltre 120 req/min per IP | ⚠ mai |
| `GET /api/tracks/:id/cover` | immagine | id non intero | senza sessione | — | brano/cover assente **o** path fuori da `COVERS_DIR` | — | ⚠ mai |
| `GET /api/tracks/:id/waveform` | picchi (base64) | id non intero | senza sessione | — | waveform non calcolata | — | ⚠ mai |

## `/api/favorites` (sessione richiesta)

| Endpoint | 200 | 204 | 400 | 401 | 403 | 404 | 500 |
|---|---|---|---|---|---|---|---|
| `GET /api/favorites` | lista DTO dei preferiti | — | — | senza sessione | — | — | ⚠ mai |
| `POST /api/favorites/:trackId` | — | ok (idempotente) | id non intero | senza sessione | **brano non preferitabile** (Pirate Day) | brano assente | ⚠ mai |
| `DELETE /api/favorites/:trackId` | — | ok (idempotente) | id non intero | senza sessione | — | — | ⚠ mai |

## `/api/playlists` (sessione richiesta)

| Endpoint | 200 | 400 | 401 | 403 | 404 | 500 |
|---|---|---|---|---|---|---|
| `GET /api/playlists/show-list` | `{ title, items }` senza i brani Pirate Day | — | senza sessione | — | — | ⚠ mai |
| `GET /api/playlists/pirate-day` | edizione **in onda** (`startsAt ≤ now < endsAt`) | — | senza sessione | — | nessuna edizione in onda | ⚠ mai |

## `/api/notifications` (sessione richiesta)

| Endpoint | 200 | 201 | 204 | 400 | 401 | 403 | 404 | 409 | 429 |
|---|---|---|---|---|---|---|---|---|---|
| `GET /api/notifications` | `{items,total,page,limit,hasMore,unreadCount}` con `page`/`limit` clampati | — | — | senza sessione | — | — | — | — |
| `POST /api/notifications` | — | creata | — | body mancante, `title` non stringa, `meta` non oggetto, `dedupeKey` > 191, `userId` non intero | senza sessione | **non admin** | `userId` inesistente | `dedupeKey` già presente | oltre 30 req/ora per IP |
| `POST /api/notifications/:id/read` | — | — | ok (idempotente) | id non intero | senza sessione | notifica **di un altro utente** | notifica assente | — | — |
| `POST /api/notifications/read-all` | — | — | ok (idempotente, può essere chiamato N volte) | — | senza sessione | — | — | — | — |
| `DELETE /api/notifications/:id` | — | — | ok | id non intero | senza sessione | **non admin** | notifica assente | — | oltre 30 req/ora per IP |

## `/api/library` (sessione richiesta)

| Endpoint | 200 | 401 | 500 |
|---|---|---|---|
| `GET /api/library/revision` | `{ revision: "<32 hex>" }` (stabile a parità di contenuto) | senza sessione | ⚠ mai |

---

## Note di confine (i 404 che NON sono "non trovato")

Due 404 hanno un significato diverso e sono **scelte di sicurezza**:

1. **`GET /api/debug` senza chiave** → 404. La rotta non "esiste" per
   chi non ha la chiave.
2. **`GET /api/tracks/:id/stream` con path fuori da `MUSIC_DIR`** → 404,
   non 403. Un 403 confermerebbe che il brano esiste ma è vietato:
   informa un utente non autorizzato. Il 404 dice solo "non c'è niente
   qui".

## Cosa NON c'è (verificato)

- Nessuna rotta restituisce 500 per input malformato: i controlli di
  tipo e di forma sono prima del contatto con il DB.
- Nessun 409 rivela il nome di una colonna o di un indice.
- Nessun endpoint `/api/*` espone path del filesystem.
