// Chaos Radio — Library store (Zustand)
//
// Unica fonte di verità sulla libreria: show list, edizione Pirate Day
// attiva e libreria fisica.
//
// Prima la show list veniva scaricata TRE volte, in tre pagine diverse
// (PlayerPage, PlaylistPage, FavoritesPage): tre copie indipendenti,
// tutte congelate al mount, che divergevano tra loro e dal server.
// Qui sotto c'è una sola copia, aggiornata da un token di revisione.
//
// Il token (`GET /api/library/revision`) è un hash del CONTENUTO della
// libreria: il polling è di 60s ma costa una richiesta minuscola, e il
// refetch completo avviene solo quando qualcosa è cambiato davvero.

import { create } from "zustand";
import { api, ApiError } from "../lib/api";
import { reconcileQueue } from "../lib/queueSync";
import { usePlayerStore } from "./playerStore";
import { useFavoritesStore } from "./favoritesStore";
import type { PirateDayResponse, ShowListResponse, Track } from "../types/api";

interface LibraryState {
  /** Token di revisione dell'ultima sync (null = mai sincronizzato). */
  revision: string | null;
  /**
   * Il backend espone `GET /api/library/revision`?
   *
   * Se il backend è VECCHIO l'endpoint non esiste (404): il bundle
   * nuovo deve comunque funzionare, altrimenti durante un deploy
   * l'app sarebbe mezza rotta invece di mostrare solo un banner
   * ("Aggiornamento del server in corso"). In quel caso si torna al
   * comportamento di prima: fetch diretto della libreria a ogni sync.
   */
  revisionSupported: boolean;
  /** Brani della show list (server). */
  showList: Track[];
  /** Brani dell'edizione Pirate Day attiva (server), null se non c'è. */
  pirateDay: Track[] | null;
  /** Libreria fisica: tutti i brani (inclusi i pirate day). */
  tracks: Track[];
  /** La prima sync è andata a buon fine? */
  isLoaded: boolean;
  /** Errore dell'ultima sync (null se tutto bene). */
  error: string | null;
  lastSyncAt: number | null;
  /**
   * Impronta del contenuto della libreria (id dei brani).
   *
   * In modalità legacy (backend vecchio, nessun token di revisione) è
   * l'unico modo di sapere se la libreria è cambiata: senza, i preferiti
   * non venivano mai ricaricati (finding F-05).
   */
  libraryFingerprint: string | null;

  sync: () => Promise<void>;
  reset: () => void;
}

/**
 * Generazione dei sync: ogni sync prende un numero e, al termine,
 * scrive solo se nessun sync più recente è partito nel frattempo.
 *
 * Senza questo, due sync sovrapposti (es. il polling da 60s e il
 * refetch su focus) possono completare in ordine inverso: quello
 * VECCHIO, arrivando per ultimo, sovrascriverebbe i dati freschi con
 * dati vecchi — e la coda verrebbe riconciliata contro una libreria
 * vecchia (brani rimossi dal server troppo presto).
 */
let syncGeneration = 0;

/**
 * Quante volte abbiamo riprovato il token di revisione in modalità legacy.
 *
 * In modalità legacy (backend vecchio, nessun endpoint) il token viene
 * riprovato ogni 5 sync (5 minuti): se il backend è stato aggiornato,
 * il polling torna normale da solo e i preferiti tornano a essere
 * ricaricati quando la libreria cambia.
 */
let legacyProbes = 0;

/**
 * Impronta del contenuto della libreria (id dei brani, in ordine).
 *
 * Serve in MODALITÀ LEGACY (backend vecchio, nessun token di revisione):
 * lì non c'è un token da confrontare, ma i preferiti vanno comunque
 * ricaricati quando la libreria cambia (invariante I4: un brano cancellato
 * deve sparire anche dai cuori). Senza questa impronta, in modalità
 * legacy i preferiti non venivano MAI ricaricati (finding F-05).
 */
function libraryFingerprint(tracks: Track[]): string {
  return tracks.map((t) => t.id).join(",");
}

/**
 * Riallinea la coda del player con la libreria appena scaricata.
 *
 * Tre casi speciali prima della riconciliazione "pura" (che opera per
 * id e sa solo allineare i metadati):
 *
 *  1. Il brano ripristinato dal localStorage non esiste più → si
 *     riparte dalla show list (era il comportamento di PlayerPage).
 *  2. L'edizione Pirate Day è scaduta → la coda "pirate day" va
 *     svuotata e il player torna alla show list (I7/I8).
 *  3. Sessione nuova (coda e brano in play vuoti) → la show list
 *     diventa la coda di default.
 */
function reconcilePlayer(
  showList: Track[],
  pirateDay: Track[] | null,
  tracks: Track[],
) {
  const player = usePlayerStore.getState();

  const backToShowList = () => {
    if (showList.length > 0) {
      player.setQueue(showList, 0, "show-list");
    } else {
      player.reset();
    }
  };

  // 1. Il brano in play non è più in libreria.
  const current = player.currentTrack;
  if (current && !tracks.some((t) => t.id === current.id)) {
    backToShowList();
    return;
  }

  // 2. L'edizione Pirate Day non c'è più (scaduta o non ancora
  //    pubblicata): la coda "pirate day" non può sopravvivere.
  if (player.queueSource === "pirate-day" && !pirateDay) {
    backToShowList();
    return;
  }

  // 3. Sessione nuova: la show list è la coda di default.
  if (player.queue.length === 0 && player.currentTrack === null) {
    if (showList.length > 0) {
      player.setQueue(showList, 0, "show-list");
    }
    return;
  }

  // 4. Caso normale: riconciliazione per id.
  const result = reconcileQueue({
    queue: player.queue,
    queueIndex: player.queueIndex,
    currentTrack: player.currentTrack,
    source: player.queueSource,
    showList,
    pirateDay,
  });
  player.reconcileQueue(result);
}

export const useLibraryStore = create<LibraryState>()((set, get) => ({
  revision: null,
  revisionSupported: true,
  showList: [],
  pirateDay: null,
  tracks: [],
  isLoaded: false,
  error: null,
  lastSyncAt: null,
  libraryFingerprint: null,

  sync: async () => {
    const myGeneration = ++syncGeneration;

    // ── 1. Il token di revisione ─────────────────────────────────────
    let revision: string | null = null;
    let useToken = get().revisionSupported;

    // In modalità legacy il token viene riprovato ogni 5 sync: se il
    // backend è stato aggiornato, il polling torna normale da solo
    // (senza questo, il client resterebbe "legacy" per tutta la
    // sessione, con un refetch completo ogni 60s).
    if (!useToken) {
      legacyProbes++;
      if (legacyProbes % 5 === 0) useToken = true;
    }

    if (useToken) {
      try {
        const res = await api.get<{ revision: string }>("/library/revision");
        revision = res.revision;
        legacyProbes = 0;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          // Backend VECCHIO: l'endpoint non esiste. Si continua con il
          // fetch diretto della libreria (niente token, niente polling
          // "cambiato"): il bundle nuovo deve funzionare anche contro
          // il server vecchio.
          useToken = false;
          revision = null;
        } else {
          // Non è un errore da mostrare a tutto schermo: il polling
          // riproverà tra 60s. La 401 è gestita a monte (auth store fa
          // logout).
          set({
            error:
              err instanceof ApiError
                ? `Impossibile sincronizzare la libreria (${err.status})`
                : "Errore di rete",
          });
          return;
        }
      }
    }

    // Token invariato → la libreria non è cambiata: caso normale, una
    // richiesta piccola ogni 60s e basta.
    //
    // L'errore va comunque azzerato: questa sync è riuscita, quindi un
    // errore precedente è vecchio. Senza questo resterebbe nello store
    // per sempre (le pagine lo mostrano solo a libreria non caricata,
    // quindi sarebbe uno stato falso e invisibile).
    const hadRevision = get().revision !== null;
    if (useToken && revision === get().revision) {
      if (get().error) set({ error: null });
      return;
    }

    // ── 2. Il refetch completo ───────────────────────────────────────
    try {
      const [tracks, showList, pirateDay] = await Promise.all([
        api.get<Track[]>("/tracks"),
        api.get<ShowListResponse>("/playlists/show-list"),
        // 404 = nessuna edizione attiva: NON è un errore.
        api
          .get<PirateDayResponse>("/playlists/pirate-day")
          .catch((err) =>
            err instanceof ApiError && err.status === 404 ? null : Promise.reject(err),
          ),
      ]);

      // Nel frattempo è partito un sync più recente: i suoi dati sono
      // più freschi → questo risultato scarta (stale write).
      if (myGeneration !== syncGeneration) return;

      // I preferiti sono una copia anch'essi: un brano cancellato deve
      // sparire anche dai cuori (invariante I4). Il refetch va innescato
      // ANCHE quando cambia il token di revisione, non solo al focus.
      //
      // In MODALITÀ LEGACY non c'è un token: il confronto è sull'impronta
      // del contenuto della libreria (finding F-05). Prima, in legacy, i
      // preferiti non venivano MAI ricaricati.
      //
      // Al PRIMO sync non serve: i preferiti vengono caricati da
      // `FavoritesMount` al login e sono già freschi.
      const fingerprint = libraryFingerprint(tracks);
      const previousFingerprint = get().libraryFingerprint;
      const libraryChanged =
        previousFingerprint !== null && previousFingerprint !== fingerprint;

      set({
        revision,
        revisionSupported: useToken,
        showList: showList.items,
        pirateDay: pirateDay ? pirateDay.items : null,
        tracks,
        isLoaded: true,
        error: null,
        lastSyncAt: Date.now(),
        libraryFingerprint: fingerprint,
      });

      // La coda del player va riallineata con la libreria nuova.
      reconcilePlayer(showList.items, pirateDay ? pirateDay.items : null, tracks);

      if (hadRevision || libraryChanged) {
        void useFavoritesStore.getState().fetch();
      }
    } catch (err) {
      if (myGeneration !== syncGeneration) return;
      set({
        error:
          err instanceof ApiError
            ? `Impossibile sincronizzare la libreria (${err.status})`
            : "Errore di rete",
      });
    }
  },

  reset: () =>
    set({
      revision: null,
      revisionSupported: true,
      showList: [],
      pirateDay: null,
      tracks: [],
      isLoaded: false,
      error: null,
      lastSyncAt: null,
      libraryFingerprint: null,
    }),
}));
