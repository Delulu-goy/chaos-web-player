# Sincronizzazione — libreria e deploy

Questo documento spiega come Chaos Radio tiene allineati **frontend** e
**backend** quando la libreria cambia o quando viene fatto un deploy, e
come fare diagnosi quando qualcosa non torna.

Ci sono due "skew" distinti, e due meccanismi distinti:

| # | Skew | Sintomo | Meccanismo |
|---|---|---|---|
| **S1** | **Libreria** | un brano nuovo non compare finché non si ricarica; un brano **cancellato** resta in coda e il suo stream risponde 404 → *"Impossibile riprodurre il brano"* e la riproduzione si ferma | token di revisione + riconciliazione della coda per id |
| **S2** | **Deploy** | dopo un deploy l'utente connesso continua a girare il bundle vecchio contro il backend nuovo; e per la durata del deploy il bundle **nuovo** viene servito dal backend **vecchio** | contratto API + service worker in modalità `prompt` |

Piano di implementazione: `plans/skew-libreria-e-deploy.md`.

## Indice

1. [Il token di revisione della libreria](#1-il-token-di-revisione-della-libreria)
2. [La riconciliazione della coda](#2-la-riconciliazione-della-coda)
3. [Il brano cancellato a metà ascolto](#3-il-brano-cancellato-a-metà-ascolto)
4. [Il contratto API](#4-il-contratto-api)
5. [Cosa succede durante un deploy](#5-cosa-succede-durante-un-deploy)
6. [Diagnosi](#6-diagnosi)
7. [Problemi frequenti](#7-problemi-frequenti)

## 1. Il token di revisione della libreria

Il server espone un token piccolissimo che dice "la libreria è cambiata"
senza far scaricare nulla:

```
GET /api/library/revision   (auth) → 200 { "revision": "<32 caratteri hex>" }
```

Il token è l'hash SHA-256 (troncato a 32 caratteri) del **contenuto
semantico** di tre tabelle:

- `tracks` — `id`, `title`, `artist`, `year`, `genres`, `durationSeconds`, `coverPath`, `addedAt`
- `playlist_items` — `playlistId`, `trackId`, `position`
- `playlists` — `id`, `slug`, `kind`, `startsAt`, `endsAt`

**Perché non un `MAX(added_at)`**: lo scanner (`backend/scripts/lib/audioScan.mjs`)
aggiorna `title`/`artist`/`year`/`genres`/`durationSeconds`/`coverPath` ma
**non** `addedAt`. Un token basato sui timestamp non vedrebbe le modifiche
ai metadati e la coda continuerebbe a mostrare il titolo vecchio.

**Perché non gli id delle righe di `playlist_items`**: lo scanner
ricostruisce da zero gli item della show list a ogni giro, quindi gli id
cambiano anche quando il contenuto è identico. Si usa la terna
`(playlistId, trackId, position)`.

**Il token non può usare "la libreria" come proxy della show list**: la
libreria (`/tracks`) *include* i brani del Pirate Day, la show list no. Sono
due liste diverse e restano diverse.

Il token è calcolato al volo con una **cache in-process di 30s**: il
polling è per-client (60s), ma la libreria è globale — senza cache, N
utenti connessi = N query di hashing ogni 60s. Con la cache c'è **una**
query ogni 30s, indipendentemente dal numero di client. Il ritardo massimo
di rilevamento è 30s.

Nessuna modifica allo schema del DB: il token è *derivato* dalle righe
esistenti.

### Il polling lato client

`frontend/src/store/libraryStore.ts` tiene l'unica copia della libreria
(show list, edizione Pirate Day attiva, libreria fisica). Il sync:

1. chiede `GET /api/library/revision`;
2. se il token è **uguale** a quello memorizzato → non fa nulla (è il caso
   normale: una richiesta da ~40 byte ogni 60s);
3. se è **diverso** → ricarica `/tracks`, `/playlists/show-list` e
   `/playlists/pirate-day`, aggiorna lo store e **riconcilia la coda**;
4. infine rifetch dei preferiti (un brano cancellato deve sparire anche
   dai cuori).

Il polling gira ogni 60s e **immediatamente** quando l'utente torna sulla
tab (`visibilitychange` / `focus`): un utente che riapre l'app dopo un'ora
deve vedere la libreria aggiornata subito.

Prima di questo meccanismo la show list veniva scaricata **tre volte**, in
tre pagine diverse (`PlayerPage`, `PlaylistPage`, `FavoritesPage`): tre
copie indipendenti, tutte congelate al mount, che divergevano tra loro e
dal server.

### Se il backend è vecchio (fallback)

Il bundle nuovo dipende da `/api/library/revision`, che un backend vecchio
non espone (404). Senza un fallback il caso "bundle nuovo + server vecchio"
— cioè **proprio il deploy in corso** — romperebbe l'app: le pagine
mostrerebbero un errore invece della show list.

Il client therefore degrada con garbo: se l'endpoint risponde 404, il
`libraryStore` passa in **modalità legacy** (`revisionSupported = false`) e
continua a scaricare la libreria direttamente a ogni sync, senza token. Il
banner "Aggiornamento del server in corso" copre la finestra e, quando il
backend riparte, il token torna disponibile e il polling torna normale.

### Sync sovrapposti

Due sync possono partire insieme (il polling da 60s e il refetch su focus,
oppure il doppio mount di StrictMode in dev). Ogni sync prende un numero
di **generazione** e scrive solo se nessun sync più recente è partito: senza
questa guardia, il sync più vecchio che arriva per ultimo sovrascriverebbe i
dati freschi con dati vecchi — e la coda verrebbe riconciliata contro una
libreria vecchia (brani rimossi dal server troppo presto).

## 2. La riconciliazione della coda

La coda del player è una **copia locale** dei brani, persistita in
localStorage. Quando la libreria cambia, la copia va riallineata per id.

La logica è **pura** e isolata in `frontend/src/lib/queueSync.ts`
(`reconcileQueue`): nessuno store, nessun DOM, testabile da sola.

| Situazione | Cosa succede |
|---|---|
| brano sparito dal server | **esce** dalla coda |
| brano ancora presente | i **metadati** vengono aggiornati (title/artist/genres/duration/cover) |
| brano nuovo | **entra** in coda, in fondo alla lista |
| brano in riproduzione | **non cambia mai** id (se esiste ancora resta lui, con i metadati freschi) |

Se il brano in riproduzione è sparito, il player **avanza** al successivo
valido (o si ferma se la coda è vuota): l'utente sente subito un brano
invece del silenzio.

**L'ordine della coda resta quello locale, non quello del server.** Se
l'admin riordina la show list, la coda di chi sta ascoltando NON viene
rimessa in fila: rimescolargli sotto i piedi è sgradito. I brani nuovi
vanno in fondo per lo stesso motivo. (Il token cambia lo stesso, perché
`position` è hashata: il client si accorge che la libreria è cambiata e
ricarica i dati, ma non tocca l'ordine della coda.)

**La provenienza della coda non cambia mai** (invariante I5): la coda è
show list **XOR** Pirate Day. La riconciliazione opera su **una sola**
sorgente per volta, in base a `queueSource`.

**Lo shuffle viene spento** se la coda è cambiata: lo shuffle è una
*permutazione* dei brani già in coda, quindi se la coda cambia sotto i
piedi la permutazione non vale più. Riallinearlo significherebbe
rimescolare la coda mentre l'utente ascolta. Viene azzerato anche
`shuffleHistory`, che contiene **indici** nella coda: dopo una
ricostruzione gli indici non valgono più.

## 3. Il brano cancellato a metà ascolto

La finestra più stretta: il file viene rimosso **fra due sync**, mentre si
sta ascoltando. `/stream` risponde 404, l'elemento `<audio>` firea
`error`, e prima la riproduzione si fermava con il toast *"Impossibile
riprodurre il brano"*.

`<audio>` non espone lo status HTTP della richiesta fallita, quindi in
`onError` viene fatta una verifica esplicita (`GET /api/tracks/:id`):

- **404** → il brano non esiste più → si **avanza** al successivo, senza
  toast (non è un errore: è un brano che non c'è più);
- **qualsiasi altro errore** (rete, 401, 500) → comportamento di sempre:
  la riproduzione si ferma e l'utente vede *"Errore di rete durante la
  riproduzione"* (o *"Impossibile riprodurre il brano"*).

La verifica costa **una richiesta in più, solo in caso di errore audio**
(raro). Se la rete è assente, la verifica fallisce → vale il comportamento
di oggi.

## 4. Il contratto API

`chaos-web-player/contract.json` è la fonte unica:

```json
{ "apiContract": 1 }
```

Il numero è il "dialetto" dell'API. Il backend implementa il dialetto `N`;
un bundle costruito per il dialetto `M` funziona col server `N` solo se
`M == N` (o se il client sa gestire `N > M`, che è esattamente ciò che fa
il version guard).

- Il **backend** lo legge in modo sincrono **al boot** e lo espone
  nell'header `X-Chaos-Contract` (su ogni risposta `/api/*`) e in
  `GET /api/version`. Non cambia mai a runtime: dopo un `git pull` che
  sostituisce il file su disco, il processo dichiara ancora il *proprio*
  contratto.
- Anche lo **SHA del commit** è congelato al boot (`bootSha`): dopo un
  `git pull` il `.git` su disco è già quello nuovo, ma il processo gira
  ancora con il codice vecchio. Leggerlo a richiesta farebbe dichiarare
  il commit nuovo mentre gira il vecchio.
- Il **frontend** lo bakea nel bundle (`frontend/src/lib/contract.ts`) e lo
  confronta con quello del server.

Il client **rifiuta** una risposta malformata da `/api/version` (un
`contract` che non è un numero): senza la validazione, un payload strano
diventerebbe "server-older" → banner fisso e un interrogatorio del server
ogni 10s, per sempre. Meglio non sapere niente che mostrare un banner
sbagliato.

**Regola di bumping**: si alza il numero solo per i cambiamenti che
possono rompere un client più vecchio (campo rinominato/rimosso, endpoint
cambiato, semantica diversa). Un endpoint nuovo o un campo nuovo
*opzionale* **non** richiedono il bump: altrimenti ogni deploy farebbe
ricaricare tutti gli utenti connessi.

## 5. Cosa succede durante un deploy

Il `frontend/dist` è **committato** e servito da Express dallo stesso
checkout. La sequenza di un deploy su Stellar è:

```
cPanel:  git pull        →  frontend/dist NUOVO su disco, backend ANCORA VECCHIO in memoria
         npm install …    →  (minuti)
         prisma generate / migrate
         touch tmp/restart.txt → Passenger ricarica il processo → backend NUOVO
```

Finché il restart non avviene, Express serve il **bundle nuovo** (letto da
disco a ogni richiesta) con il **backend vecchio** (codice in memoria).

### I due casi visti dal client

| Chi è vecchio | Cosa vede il client | Cosa fa |
|---|---|---|
| il **bundle** (server nuovo, bundle vecchio) | `server-newer` | aggiorna il service worker e **ricarica**, ma solo quando l'utente non sta ascoltando (o dopo 10 minuti) |
| il **server** (bundle nuovo, server vecchio) | `server-older` | **non** ricarica (riloaderemmo lo stesso bundle): mostra *"Aggiornamento del server in corso"* e riprova ogni 10s |

Quando il backend riparte, il contratto torna allineato e il banner
sparisce da solo. **Non** serve riavviare il server a mano.

### Il service worker

Il service worker è in modalità **`prompt`**, non `autoUpdate`:

- con `autoUpdate` il plugin mette `skipWaiting` + `clientsClaim` nel SW e
  registra senza callback: il nuovo SW **si rimpiazza in silenzio** sulla
  sessione aperta e la pagina continua a girare il bundle vecchio per
  sempre;
- con `prompt` il nuovo SW resta in stato `waiting` finché l'app non lo
  attiva esplicitamente (`frontend/src/lib/swUpdate.ts`).

Il reload avviene **solo** dopo che il nuovo SW ha preso il controllo
(`controllerchange`): ricaricando prima, il reload verrebbe servito dal
vecchio SW → l'utente resterebbe con il bundle vecchio.

### Guardie anti-loop

Il reload non può entrare in loop (bundle vecchio → reload → bundle vecchio
→ reload → …):

1. **una volta per contratto**: `sessionStorage["chaos:reload-for"]`;
2. **cooldown**: non più di un reload ogni 60s;
3. il reload avviene **solo** se il service worker è stato aggiornato con
   successo: se fallisce, il banner resta e si riprova.

## 6. Diagnosi

```bash
# Quale contratto dichiara il server? Quale codice gira?
curl -s https://radio.chaosroom.online/api/version
# → {"contract":1,"build":{"sha":"ca4a815","source":"git"},"bootedAt":"…","uptime":42}

# L'header del contratto è su ogni risposta /api/*
curl -sI https://radio.chaosroom.online/api/tracks | grep -i chaos-contract
# → x-chaos-contract: 1

# La libreria è cambiata? (serve la sessione)
curl -s -b cookie.txt https://radio.chaosroom.online/api/library/revision
# → {"revision":"62a47086be6be6a328b7e22e6da36096"}
```

Confronta `contract` con quello del bundle in uso (è dentro il JS servito,
o si legge da `frontend/dist` in locale). Se i due numeri differiscono, il
frontend mostra un banner: è il comportamento previsto.

Il commit in esecuzione si vede da `/api/version` (`build.sha`) o da
`/api/debug` (`git.sha`): entrambi usano lo snapshot **al boot**.

## 7. Problemi frequenti

**"Il banner 'Aggiornamento del server in corso' non sparisce"**
Il backend non è ripartito con il codice nuovo: `curl /api/version` e
controlla `build.sha`. Se lo SHA è quello vecchio, il restart non è
avvenuto (vedi `deploy/DEPLOY.md`).

**"Il banner 'Aggiornamento dell'app in corso' resta e la pagina non si
ricarica"**
Il service worker non è riuscito ad aggiornarsi (cache HTTP aggressive
sul `sw.js`, o il bundle non è stato ricostruito e committato). Il reload
non avviene in quel caso, per non entrare in loop.

**"Un brano cancellato resta nella coda"**
Il token di revisione non è cambiato. Controlla che il brano sia stato
**rimosso dal DB** (`scan.js` rimuove gli orfani): se il file è sparito ma
la riga è ancora in `tracks`, il token non cambia e il brano continua a
esistere per il server.

**"La coda mostra il titolo vecchio"**
Il token è basato sui timestamp e non vede le modifiche ai metadati. Non
dovrebbe succedere: il token usa il contenuto (`title`, `artist`,
`durationSeconds`, …). Verifica che `upsertTrack` aggiorni davvero quei
campi.

**"Il polling è pesante"**
Una query di hashing ogni 30s, indipendentemente dal numero di client.
Se la libreria crescesse a decine di migliaia di brani, sostituire l'hash
con una query `BIT_XOR(CRC32(...))` in `$queryRaw`.
