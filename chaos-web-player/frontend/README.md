# Chaos Radio — Frontend (PWA)

Web player on-demand per `radio.chaosroom.online`: PWA installabile, auth con cookie httpOnly, preferiti per utente, playlist (Show List + Pirate Day), notifiche, player audio con waveform reale.

## Stack

| | |
|---|---|
| Build | Vite 8 (template `react-ts`) |
| UI | React 19 + TypeScript 6 |
| Routing | React Router v7 (9 route) |
| State | Zustand 5 (auth, player, favorites, notifications, toast) |
| Stile | Tailwind CSS **v3.4.17 (pinnato — non usare v4)**, `lucide-react`, `@fontsource/source-code-pro` |
| PWA | `vite-plugin-pwa` (service worker con `registerType: "prompt"` — vedi [PWA e aggiornamenti](#pwa-e-aggiornamenti)) |

## Comandi

```bash
npm run dev       # dev server su 5173, proxy /api → :3001
npm run build     # build produzione in dist/ (committata nel repo)
npm run preview   # serve il build
npm run lint      # oxlint
```

> **Attenzione al `.gitignore`**: `frontend/.gitignore` ha `dist/` (generato da Vite) che **sovrascrive** l'eccezione `!chaos-web-player/frontend/dist/` del `.gitignore` root. Dopo ogni `npm run build` verifica con
> `git ls-files --others --exclude-standard dist/` che i nuovi bundle siano tracciati: se la lista è vuota ma `dist/index.html` cita hash nuovi, il `.gitignore` sta bloccando i bundle → pagina bianca in produzione.

## Struttura

```
src/
├── App.tsx                 # Router + wrapper: AuthBootstrap > VersionGuard > AudioEngineMount > LibrarySyncMount > NotifierMount > FavoritesMount
├── audio/useAudioEngine.ts # motore audio: singleton <audio>, Media Session, seek, preload
├── components/             # AppShell, Header, BottomNav, TrackListItem, Waveform, FavoriteButton, VersionGuard, …
├── features/               # una cartella per pagina: player, playlist, favorites, notifications, pirate-day, auth
├── hooks/                  # useTrackWaveform
├── lib/                    # api.ts (wrapper fetch), media.ts (URL), format.ts, throttledStorage.ts, queueSync.ts, contract.ts, versionCheck.ts, swUpdate.ts
├── store/                  # Zustand: auth, player, favorites, notifications, library, version, toast
└── types/api.ts            # contratti dei dati del backend
```

## Design system

Token in `tailwind.config.js`:

| Token | Valore | Uso |
|---|---|---|
| `chaos-black` | `#0d0d0d` | header e bottom nav |
| `chaos-surface` | `#141516` | sfondo del contenuto |
| `chaos-trackActive` | `#191b1c` | riga della traccia in play (poi interpolata in un gradiente) |
| `chaos-border` | `rgba(255,255,255,0.10)` | bordi |
| `chaos.muted` | `rgba(255,255,255,0.40)` | testo secondario |
| `accent` | `#FF5A1F` | testo e icone in evidenza, waveform riprodotta |

Il waveform mantiene due colori: **`#FF5A1F`** per la parte già riprodotta, **`rgba(255,255,255,0.35)`** per quella da riprodurre.

## Il player

### Motore audio (`audio/useAudioEngine.ts`)

Un **solo** `<audio>` in tutta l'app, creato fuori dal router (`AudioEngineMount` in `App.tsx`) così la riproduzione non si interrompe al cambio pagina.

**Architettura: desired state vs actual state.** `playerStore.isPlaying` è il **desired state** (l'intenzione dell'utente); l'elemento `<audio>` è l'attuatore. Gli eventi DOM dell'elemento non scrivono il desired state (salvo l'interrupt del sistema operativo), per evitare loop di feedback che desincronizzano store ed elemento.

Tre race condition gestite esplicitamente:

1. **`AbortError`** — `audio.play()` rifiuta con `AbortError` quando un cambio traccia abortisce il caricamento. Non è un errore: ignorarlo evita di mettere in pausa la traccia appena selezionata.
2. **Generation counter** — ogni cambio traccia invalida le richieste obsolete, i cui errori non toccano lo store.
3. **`pause` spurio** — `load()` firea un `pause` asincrono; quando `readyState` è `HAVE_NOTHING` quell'evento è causato dal reset e viene ignorato.

Il reconcile play/pause **non** controlla `audio.paused`: dopo un cambio traccia l'elemento potrebbe non essere ancora sincronizzato e il guard salterebbe la `play()`, lasciando il brano muto.

### Seek

Il seek è **throttled** (120 ms, leading edge + trailing edge): ogni seek è una nuova HTTP Range request, e click ripetuti sulla waveform genererebbero decine di richieste abortite. Il feedback visivo (`progress`) resta immediato, l'applicazione audio è throttled.

`Waveform.tsx` gestisce click, drag (pointer events con capture) e tastiera (frecce ±5 %, Home/End), ed espone `role="slider"` **operabile da tastiera**.

### Waveform

La waveform mostrata è **quella reale del brano**: 300 picchi calcolati lato server (vedi `backend/README.md` → "Waveform dei brani") e serviti da `GET /api/tracks/:id/waveform`. I picchi sono messi in cache in memoria (`hooks/useTrackWaveform.ts`) perché non cambiano mai per un brano.

Il numero di barre si adatta alla larghezza reale del contenitore (`ResizeObserver`): 320 px → 53 barre, 375 px → 62, 768 px → 128, 1200 px → 200, sempre ~4 px di spessore. I brani senza waveform (non ancora calcolata) usano le barre decorative di fallback.

### Carousel delle copertine

Lo stack delle copertine (`components/CoverCarousel.tsx`) è in stile
"album view" di iTunes per Mac: la copertina del brano in ascolto al centro,
quelle dei vicini ai lati. Il brano cambia in tre modi:

- **click** su una copertina laterale → salta a quel brano;
- **trascinamento (swipe)** a destra o a sinistra → brano precedente o
  successivo (mouse, touch e penna);
- cambio di brano dal player o dalla coda → lo stack scorre da solo.

Il trascinamento sposta il **rail** (l'asse delle 3 copertine) di una
frazione di slot, la stessa unità di misura dello scorrimento automatico:
la copertina segue il dito e i due spostamenti si compongono. Il gesto
diventa uno swipe oltre 0.35 slot (≈ 18% della larghezza del contenitore)
o con un "flick" (velocità > 0.5 px/ms); sotto la soglia il rail torna al
centro. La selezione passa da `onSelect` (come il click), quindi lo
scorrimento finale lo fa il meccanismo già esistente: un solo strumento per
lo stesso effetto, e lo stack non ricompatta da capo.

Dettagli implementativi:

- i listener del gesto sono su `window` e NON c'è pointer capture: un tap
  sulle copertine laterali deve ancora arrivare al bottone, e il click che
  segue un trascinamento viene soppresso esplicitamente;
- `touch-pan-y` sul contenitore: la pagina scorre in verticale, il pan
  orizzontale resta al carousel; un gesto verticale non seleziona nulla;
- durante il trascinamento la transizione CSS delle copertine è
  disattivata (`.cover-drag-active`): con i 450 ms dello scorrimento le
  copertine inseguirebbero il dito con troppo ritardo.

### Lock screen / Media Session

Su schermo bloccato la MediaSession **è** l'interfaccia: se l'elemento audio viene resettato, il browser stacca la sessione e i controlli spariscono fino a quando il brano non riparte. Per questo:

- la traccia **successiva e quella precedente** sono precaricate in background (cache hit invece di download da zero);
- l'assegnazione di `src` **non** è seguita da `load()`: è già il load algorithm, un secondo reset farebbe scoppiare un `pause` spurio;
- `mediaSession.playbackState` è impostato esplicitamente (il browser lo deducerebbe dall'elemento, che durante il cambio traccia è momentaneamente senza risorsa) e `setPositionState` dà al widget lo scrubber corretto;
- ogni `setActionHandler` è wrappato in `try/catch`: Safari non implementa `seekto` e il `NotSupportedError` abortava l'intero effect, lasciando non installati gli handler successivi.

### Persistenza

`playerStore` usa il middleware `persist`: dopo un reload l'utente ritrova brano, coda e posizione.

- `isPlaying` **non** viene persistito: l'autoplay policy bloccherebbe comunque il play automatico, e riprendere a suonare senza interazione sarebbe surprising. Il brano torna caricato e in pausa.
- Le scritture sono **throttled a 3 s** (`lib/throttledStorage.ts`): `progress` si aggiorna 4 volte al secondo e `localStorage` è sincrono. Flush automatico su `pagehide` / `visibilitychange`.

### Shuffle della coda

Il tasto shuffle (`PlayerPage`, accanto al placeholder "ripeti") **mescola i
brani già in coda**: non pesca nulla dalla lista opposta, quindi la coda resta
`show list` **XOR** `pirate day` (invariante I5) per costruzione — mescolare
non può unire i due cataloghi.

- La logica è pura e sta in `lib/shuffle.ts` (`buildShuffledQueue`,
  `buildRestoredQueue`, `shuffleArray` Fisher-Yates, `sameOrder`), così è
  testabile senza store né DOM.
- **Shuffle ON**: il brano in play resta in testa (la riproduzione non si
  interrompe e `progress` non viene azzerato), gli altri vengono permutati;
  `shuffleBaseOrder` salva l'ordine naturale (solo gli id, per non
  raddoppiare il peso in localStorage).
- **Shuffle OFF**: si torna all'ordine naturale ricostruendolo dagli id
  salvati (i brani spariti vengono saltati, quelli nuovi restano in coda).
- In coda `show-list` i brani con `favoriteable === false` (Pirate Day,
  invariante I3) vengono scartati prima di mescolare: difesa per code
  persistite da versioni vecchie o bug lato server.
- Il **"precedente"** in shuffle usa `shuffleHistory` (stack degli indici
  visitati): torna al brano ascoltato prima, non al vicino nell'ordine
  mescolato.
- Sostituire la coda (tap su un brano in SHOW LIST / PIRATE DAY, `setQueue`)
  **spegne** lo shuffle; saltare a un brano nella lista "ON QUEUE" (stessa
  coda, stesso ordine) lo **mantiene**.
- Lo stato è persistito (`isShuffled`, `shuffleBaseOrder`): dopo un reload la
  coda resta mescolata. `playerStore` è a `version: 3` (la v2 è valida → la
  coda si conserva).

## Preferiti: il flag `favoriteable`

I brani del **Pirate Day** non sono preferitabili (invariante I3): il server
li espone con `favoriteable: false` e risponde **403** a
`POST /api/favorites/:id`.

Il frontend si affida al flag, non al contesto:

- `FavoriteButton` **non renderizza nulla** se `track.favoriteable === false`
  → il controllo è dentro il componente, non nei caller: nessuna superficie
  (player, playlist, preferiti, code future) può mostrare un cuore che il
  server rifiuterebbe;
- `TrackListItem` rende il cuore solo se `showFavorite && track.favoriteable !== false`
  → `showFavorite` è l'override per *lista* ("qui niente cuori"), il flag
  governa il *brano*;
- `useFavoritesStore.toggle()` non parte su un brano non preferitabile (nessuna
  richiesta, nessun toast d'errore).

In più c'è il livello contestuale: la tab Pirate Day passa
`showFavorite={false}` e il player nasconde il cuore quando la coda è
`queueSource === "pirate-day"`. Sono ridondanze utili: se il backend non è
aggiornato (payload senza il flag), la UI continua a non offrire il cuore.

`playerStore` persiste lo stato con `version: 2`: la migrazione scarta la coda
salvata dalla v1 (che non aveva `queueSource`), altrimenti dopo un upgrade
il player mostrerebbe cuori su brani non preferitabili.

## PWA e aggiornamenti

Il service worker è in modalità **`prompt`**, non `autoUpdate`.

Con `autoUpdate` il plugin mette `skipWaiting` + `clientsClaim` nel SW e
registra senza alcun callback: il nuovo SW **si rimpiazza in silenzio**
sulla sessione aperta e la pagina continua a girare il bundle **vecchio**
per sempre (finché l'utente non ricarica a mano). È la causa diretta dello
skew tra frontend e backend: l'utente non riceve mai le correzioni.

Con `prompt` il nuovo SW resta in stato `waiting` finché l'app non lo
attiva esplicitamente. Il flusso è:

```
GET /api/version  →  il server dichiara un contratto diverso dal bundle
   ↓
registration.update()  →  il browser scarica il nuovo sw.js
   ↓
SKIP_WAITING           →  il SW in waiting si attiva
   ↓
controllerchange       →  il nuovo SW prende il controllo
   ↓
location.reload()      →  il reload serve il bundle NUOVO
```

> Il reload **deve** aspettare `controllerchange`: ricaricando prima, il
> reload verrebbe servito dal vecchio SW → l'utente resterebbe con il
> bundle vecchio.

Chi decide **quando** ricaricare è `components/VersionGuard.tsx`:

- il bundle è vecchio (`server-newer`) → si aggiorna il SW e si ricarica,
  ma **solo quando l'utente non sta ascoltando** (o dopo 10 minuti, se
  l'utente non mette mai in pausa): mai si interrompe un brano;
- il server è vecchio (`server-older`, deploy in corso) → **non** si
  ricarica (riloaderemmo lo stesso bundle): banner "Aggiornamento del
  server in corso" e retry ogni 10s.

Tre guardie anti-loop: una volta per contratto
(`sessionStorage["chaos:reload-for"]`), cooldown di 60s, e il reload
avviene solo se il SW è stato aggiornato con successo.

Dettagli: [`docs/sync.md`](../docs/sync.md).

## Libreria e coda: una sola copia

`store/libraryStore.ts` è l'unica copia della show list, dell'edizione
Pirate Day attiva e della libreria fisica. Prima ne esistevano **tre**,
una per pagina (`PlayerPage`, `PlaylistPage`, `FavoritesPage`), tutte
congelate al mount e quindi divergenti tra loro e dal server.

Il sync interroga il token di revisione del backend
(`GET /api/library/revision`): se è cambiato ricarica e **riconcilia la
coda** per id (`lib/queueSync.ts`), così un brano cancellato esce dalla
coda e un titolo cambiato si aggiorna. Dettagli:
[`docs/sync.md`](../docs/sync.md).

## Deploy

Il `dist/` è **committato nel repo** e il server lo serve così com'è: la
build la fai **in locale** e la committi, il `git pull` sul server porta
l'`index.html` e i bundle con i loro hash.

Sul server i file statici sono serviti dall'**app Express**
(`express.static` su `chaos-web-player/frontend/dist`), non da Apache: il
`.htaccess` del doc root è solo il blocco Passenger generato da CloudLinux.
La pipeline `.cpanel.yml` **non** ricostruisce il frontend (farebbe sporcare
il working tree del server e i pull successivi fallirebbero).

Dopo ogni modifica ai sorgenti:

```bash
npm run build
git add dist/
git commit -m "build: ..."
```

Poi in cPanel → Git Version Control → **"Update from Remote"**. Non usare "Run NPM Install" in Application Manager: quello riguarda solo il backend Node e bypassa `.cpanel.yml`.

`.env.local` e `.env.production` devono restare **vuoti**: `VITE_API_URL` ha priorità in `.env.local` e un URL assoluto farebbe puntare la build di produzione a localhost. La base URL è centralizzata in `src/lib/media.ts`.
