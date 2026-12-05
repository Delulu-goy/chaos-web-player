// Chaos Radio — Player store (Zustand)
// Stato globale del player: traccia corrente, coda, stato di riproduzione.
// L'<audio> effettivo vive in useAudioEngine e sincronizza qui dentro.
//
// Lo stato viene persistito in localStorage: dopo un reload l'utente
// ritrova lo stesso brano, la stessa coda e riprende da dove era.
// Le scritture sono throttled (vedi lib/throttledStorage) perché `progress`
// viene aggiornato ~4 volte al secondo durante la riproduzione.

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  createThrottledStorage,
  getLocalStorage,
  memoryStorage,
} from "../lib/throttledStorage";
import {
  buildRestoredQueue,
  buildShuffledQueue,
  sameOrder,
} from "../lib/shuffle";
import type { ReconcileResult } from "../lib/queueSync";
import type { QueueSource, Track } from "../types/api";

const PLAYER_STORAGE_KEY = "chaos-radio-player";
const PERSIST_THROTTLE_MS = 3000;

/**
 * Provenienza della coda (definita in types/api.ts, condivisa con
 * lib/shuffle.ts).
 *
 * - "show-list"  → la coda è la show list (brani della libreria).
 * - "pirate-day" → la coda è l'edizione Pirate Day corrente.
 *
 * La coda è SEMPRE una delle due (invariante I5): mai una miscela. Il
 * PlayerPage usa questa informazione per non mostrare il cuore dei
 * preferiti quando suona un brano del Pirate Day (che non è preferitabile).
 */
export type { QueueSource };

const localStorage = getLocalStorage();

const playerStorage = createJSONStorage(() =>
  localStorage
    ? createThrottledStorage(localStorage, PERSIST_THROTTLE_MS)
    : memoryStorage,
);

interface PlayerState {
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  /** Provenienza della coda (show list o pirate day). */
  queueSource: QueueSource;

  /**
   * Modalità shuffle attiva: la coda è una permutazione casuale dei
   * brani che erano già in coda (invariante I5: lo shuffle non unisce
   * show list e pirate day, li permuta).
   */
  isShuffled: boolean;
  /**
   * Ordine NATURALE della coda (id dei brani), salvato quando lo shuffle
   * viene attivato: serve per tornare all'ordine originale quando lo
   * shuffle viene spento. Solo id (non i brani interi): lo stato
   * persistito in localStorage non raddoppia di peso.
   */
  shuffleBaseOrder: number[] | null;
  /**
   * Stack degli indici già riprodotti in modalità shuffle: il "precedente"
   * torna davvero al brano ascoltato prima, non al brano "a sinistra"
   * nell'ordine mescolato.
   */
  shuffleHistory: number[];

  isPlaying: boolean;
  isMuted: boolean;
  volume: number; // 0..1
  progress: number; // 0..1 (derivato da audio.currentTime / duration)

  // Actions
  setQueue: (
    tracks: Track[],
    startIndex?: number,
    source?: QueueSource,
  ) => void;
  playTrack: (track: Track, queue?: Track[], source?: QueueSource) => void;
  /**
   * Attiva/disattiva lo shuffle della coda.
   *
   * @param tracks coda da usare se lo store ne è vuota (la show list
   *   caricata dalla pagina player).
   * @param source provenienza di quella coda.
   */
  toggleShuffle: (tracks: Track[], source: QueueSource) => void;
  toggle: () => void;
  setPlaying: (b: boolean) => void;
  next: () => void;
  prev: () => void;
  /**
   * Applica il risultato della riconciliazione con la libreria.
   *
   * La funzione PURA che produce il risultato è `lib/queueSync.ts`:
   * qui dentro ci mettiamo solo le conseguenze sul player.
   */
  reconcileQueue: (result: ReconcileResult) => void;
  setProgress: (p: number) => void;
  setMuted: (b: boolean) => void;
  setVolume: (v: number) => void;
  reset: () => void;
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => ({
      currentTrack: null,
      queue: [],
      queueIndex: -1,
      queueSource: "show-list",

      isShuffled: false,
      shuffleBaseOrder: null,
      shuffleHistory: [],

      isPlaying: false,
      isMuted: false,
      volume: 1,
      progress: 0,

      setQueue: (tracks, startIndex = 0, source = "show-list") => {
        if (tracks.length === 0) {
          set({
            currentTrack: null,
            queue: [],
            queueIndex: -1,
            queueSource: source,
            isPlaying: false,
            isShuffled: false,
            shuffleBaseOrder: null,
            shuffleHistory: [],
          });
          return;
        }
        const idx = Math.max(0, Math.min(startIndex, tracks.length - 1));
        set({
          queue: tracks,
          queueIndex: idx,
          currentTrack: tracks[idx],
          queueSource: source,
          progress: 0,
          // `isPlaying` NON viene acceso (finding F-01).
          //
          // `setQueue` viene chiamata dalla riconciliazione della libreria
          // (sessione nuova, brano sparito, edizione scaduta): NON è
          // sempre una richiesta esplicita dell'utente di ascoltare.
          // Prima metteva `isPlaying: true`, quindi al login il motore
          // audio chiamava `play()` senza interazione: il browser lo
          // bloccava (autoplay policy) e l'app mostrava "Autoplay bloccato
          // dal browser" senza mai partire.
          //
          // Ora lo stato di riproduzione resta com'è: se l'utente stava
          // ascoltando, la coda nuova continua a suonare; se era in pausa
          // (o è una sessione nuova), resta in pausa e l'utente preme play.
          isPlaying: get().isPlaying,
          // Coda nuova → lo shuffle precedente non vale più.
          isShuffled: false,
          shuffleBaseOrder: null,
          shuffleHistory: [],
        });
      },

      playTrack: (track, queue, source = "show-list") => {
        const finalQueue = queue ?? [track];
        const idx = finalQueue.findIndex((t) => t.id === track.id);
        set((s) => {
          // Stessa coda (stessi brani, stesso ordine) → è solo un "salta a
          // questo brano": lo shuffle resta attivo e l'indice corrente
          // entra nella cronologia. Coda diversa → lista nuova: lo shuffle
          // si spegne e la lista naturale prende il posto.
          const keepShuffle = sameOrder(s.queue, finalQueue) && s.isShuffled;
          return {
            queue: finalQueue,
            queueIndex: idx >= 0 ? idx : 0,
            currentTrack: track,
            queueSource: source,
            progress: 0,
            isPlaying: true,
            isShuffled: keepShuffle,
            shuffleBaseOrder: keepShuffle ? s.shuffleBaseOrder : null,
            shuffleHistory:
              keepShuffle && s.queueIndex >= 0
                ? [...s.shuffleHistory, s.queueIndex]
                : [],
          };
        });
      },

      // ── Shuffle ───────────────────────────────────────────────────────
      //
      // Lo shuffle mescola i brani GIÀ PRESENTI nella coda: è una
      // PERMUTAZIONE, non un mix. Nessun brano entra dalla lista opposta,
      // quindi l'invariante I5 (coda = show list XOR pirate day) resta
      // valido per costruzione.
      toggleShuffle: (tracks, source) =>
        set((s) => {
          // Coda dello store se c'è, altrimenti quella passata dalla UI
          // (la show list di fallback della pagina player).
          const queue = s.queue.length > 0 ? s.queue : tracks;
          if (queue.length === 0) return s;

          if (s.isShuffled) {
            // Shuffle OFF → si torna all'ordine naturale della coda.
            const base = s.shuffleBaseOrder;
            if (!base) return { isShuffled: false, shuffleHistory: [] };
            const { queue: restored, queueIndex } = buildRestoredQueue(
              queue,
              base,
              s.currentTrack,
            );
            return {
              queue: restored,
              queueIndex,
              currentTrack: restored[queueIndex] ?? s.currentTrack,
              isShuffled: false,
              shuffleBaseOrder: null,
              shuffleHistory: [],
            };
          }

          // Shuffle ON → il brano in play resta il primo della coda, gli
          // altri vengono mescolati.
          const { queue: shuffled, queueIndex, baseOrder } = buildShuffledQueue(
            queue,
            s.currentTrack,
            source,
          );
          return {
            queue: shuffled,
            queueIndex,
            currentTrack: shuffled[queueIndex] ?? s.currentTrack,
            isShuffled: true,
            shuffleBaseOrder: baseOrder,
            shuffleHistory: [],
            // `progress` NON viene azzerato: il brano continua a suonare da
            // dove era. Se invece non c'era nessun brano in play, la coda
            // mescolata parte da capo.
            ...(s.currentTrack ? {} : { progress: 0, isPlaying: true }),
          };
        }),

      // Forma funzionale: legge lo stato più recente senza passare per get(),
      // che può essere stale se più azioni sono accodate nello stesso tick.
      toggle: () => set((s) => ({ isPlaying: !s.isPlaying })),

      // ── Riconciliazione con la libreria ─────────────────────────────
      //
      // Applica il risultato di `lib/queueSync.ts`. Tre conseguenze:
      //
      //  1. lo shuffle viene SPENTO se la coda è cambiata: lo shuffle è
      //     una permutazione dei brani GIÀ in coda, quindi se la coda
      //     cambia sotto i piedi la permutazione non vale più.
      //     Riallineare lo shuffle significherebbe rimescolare la coda
      //     mentre l'utente ascolta → sgradito. (Come fa già `setQueue`
      //     quando la coda è nuova.)
      //
      //  2. `shuffleHistory` contiene INDICI nella coda, non id: se la
      //     coda viene ricostruita gli indici non valgono più → vanno
      //     azzerati insieme allo shuffle.
      //
      //  3. `progress` viene azzerato SOLO se il brano in play è cambiato:
      //     `useAudioEngine` legge `progress` al momento del cambio traccia
      //     per il restore, quindi azzerarlo nella stessa `set()` fa in
      //     modo che il brano nuovo parta dall'inizio e non dalla
      //     posizione del brano precedente.
      reconcileQueue: (result) =>
        set((s) => {
          const queueChanged = result.added > 0 || result.removed > 0;
          const currentChanged = result.currentTrack?.id !== s.currentTrack?.id;

          const shuffleReset = queueChanged
            ? { isShuffled: false, shuffleBaseOrder: null, shuffleHistory: [] }
            : {};

          // Solo metadati freschi: la coda è identica, nient'altro da fare.
          if (!queueChanged && !currentChanged) {
            return {
              ...shuffleReset,
              queue: result.queue,
              queueIndex: result.queueIndex,
              currentTrack: result.currentTrack,
            };
          }

          // Il brano in play è sparito → avanza al successivo valido.
          if (result.currentTrackMissing) {
            if (result.queue.length > 0) {
              return {
                ...shuffleReset,
                queue: result.queue,
                queueIndex: 0,
                currentTrack: result.queue[0],
                progress: 0,
                // Il brano sparito non può più suonare: si mette subito il
                // successivo, così l'utente sente un brano invece del
                // silenzio. Se il player era in pausa, resta in pausa
                // (niente audio automatico non richiesto).
                isPlaying: s.isPlaying,
              };
            }
            return {
              ...shuffleReset,
              queue: [],
              queueIndex: -1,
              currentTrack: null,
              progress: 0,
              isPlaying: false,
            };
          }

          return {
            ...shuffleReset,
            queue: result.queue,
            queueIndex: result.queueIndex,
            currentTrack: result.currentTrack,
            ...(currentChanged ? { progress: 0 } : {}),
          };
        }),

      setPlaying: (b) => set({ isPlaying: b }),

      next: () =>
        set((s) => {
          if (s.queueIndex >= s.queue.length - 1) return s; // fine coda: no-op
          const nextIdx = s.queueIndex + 1;
          return {
            queueIndex: nextIdx,
            currentTrack: s.queue[nextIdx],
            progress: 0,
            isPlaying: true,
            // In shuffle il "precedente" torna alla cronologia reale.
            shuffleHistory:
              s.isShuffled && s.queueIndex >= 0
                ? [...s.shuffleHistory, s.queueIndex]
                : s.shuffleHistory,
          };
        }),

      prev: () =>
        set((s) => {
          // In modalità shuffle il "precedente" riprende l'ultimo brano
          // ascoltato (cronologia), non il brano a sinistra nell'ordine
          // mescolato.
          if (s.isShuffled && s.shuffleHistory.length > 0) {
            const prevIdx = s.shuffleHistory[s.shuffleHistory.length - 1];
            if (prevIdx >= 0 && prevIdx < s.queue.length) {
              return {
                queueIndex: prevIdx,
                currentTrack: s.queue[prevIdx],
                progress: 0,
                isPlaying: true,
                shuffleHistory: s.shuffleHistory.slice(0, -1),
              };
            }
          }
          if (s.queueIndex <= 0) return s; // inizio coda: no-op
          const prevIdx = s.queueIndex - 1;
          return {
            queueIndex: prevIdx,
            currentTrack: s.queue[prevIdx],
            progress: 0,
            isPlaying: true,
          };
        }),

      setProgress: (p) => set({ progress: Math.min(1, Math.max(0, p)) }),

      setMuted: (b) => set({ isMuted: b }),

      setVolume: (v) => set({ volume: Math.min(1, Math.max(0, v)) }),

      reset: () =>
        set({
          currentTrack: null,
          queue: [],
          queueIndex: -1,
          queueSource: "show-list",
          isPlaying: false,
          progress: 0,
          isShuffled: false,
          shuffleBaseOrder: null,
          shuffleHistory: [],
        }),
    }),
    {
      name: PLAYER_STORAGE_KEY,
      // Se in futuro la forma dello stato persistito cambia, bumpare la
      // versione: Zustand scarta lo stato salvato invece di corromperlo.
      //
      // v2: la v1 non aveva `queueSource`. Uno stato salvato da quella
      // versione (coda = edizione Pirate Day) veniva riletto come
      // "show-list" → il player mostrava il cuore dei preferiti su brani
      // NON preferitabili (invariante I3). La migrazione scarta la coda:
      // l'utente riparte dalla show list, senza cuori fuori posto.
      //
      // v3: aggiunti `isShuffled` e `shuffleBaseOrder` (lo stato di
      // shuffle viaggia con la coda). La coda v2 è valida (ha già
      // `queueSource`) → si conserva, non si scarta.
      version: 3,
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as Partial<PlayerState>;
        if (version < 2) {
          return {
            queue: [],
            queueIndex: -1,
            currentTrack: null,
            queueSource: "show-list" as const,
            isShuffled: false,
            shuffleBaseOrder: null,
            progress: typeof state.progress === "number" ? state.progress : 0,
            isMuted: state.isMuted ?? false,
            volume: state.volume ?? 1,
            isPlaying: false,
          };
        }
        return {
          queue: state.queue ?? [],
          queueIndex: state.queueIndex ?? -1,
          currentTrack: state.currentTrack ?? null,
          queueSource: state.queueSource ?? ("show-list" as const),
          isShuffled: state.isShuffled ?? false,
          shuffleBaseOrder: state.shuffleBaseOrder ?? null,
          progress: typeof state.progress === "number" ? state.progress : 0,
          isMuted: state.isMuted ?? false,
          volume: state.volume ?? 1,
          isPlaying: false,
        };
      },
      storage: playerStorage,
      partialize: (state) => ({
        queue: state.queue,
        queueIndex: state.queueIndex,
        currentTrack: state.currentTrack,
        // La provenienza della coda viaggia con lei: dopo un reload
        // l'utente deve ritrovare "sto ascoltando il pirate day" (e non
        // vedere il cuore dei preferiti su un brano non preferitabile).
        queueSource: state.queueSource,
        // Anche lo shuffle viaggia con la coda: dopo un reload l'utente
        // ritrova la coda mescolata e può tornare all'ordine naturale.
        isShuffled: state.isShuffled,
        shuffleBaseOrder: state.shuffleBaseOrder,
        progress: state.progress,
        isMuted: state.isMuted,
        volume: state.volume,
        // `isPlaying` NON viene persistito: dopo un reload l'autoplay policy
        // dei browser bloccherebbe comunque il play automatico, e riprendere
        // a suonare senza interazione sarebbe surprising. Il brano resta
        // caricato ma in pausa.
        isPlaying: false,
      }),
    },
  ),
);
