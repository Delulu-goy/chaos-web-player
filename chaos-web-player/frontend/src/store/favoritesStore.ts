// Chaos Radio — Favorites store (Zustand)
//
// Unica fonte di verità sullo stato "preferito" dell'utente: i cuori in
// tutta l'app (player, playlist, preferiti, pirate day) leggono e scrivono
// qui, nessun componente duplica lo stato.
//
// `items` = lista completa dei preferiti (dal server), usata da FavoritesPage
// per il rendering. `favoriteIds` = gli ID, per lookup O(1) nei selettori
// dei singoli cuori.

import { create } from "zustand";
import { api, ApiError } from "../lib/api";
import { toast } from "./toastStore";
import type { Track } from "../types/api";

interface FavoritesState {
  /** Brani preferiti dell'utente corrente (dal server). */
  items: Track[];
  /** ID dei preferiti, per lookup O(1). */
  favoriteIds: Set<number>;
  isLoading: boolean;
  error: string | null;

  fetch: () => Promise<void>;
  isFavorite: (trackId: number) => boolean;
  toggle: (track: Track) => Promise<boolean>;
  reset: () => void;
}

/**
 * Toggle in corso: id → stato desiderato (true = preferito).
 *
 * Un refetch dei preferiti che parte PRIMA del toggle e arriva DOPO
 * portava con sé la lista vecchia e cancellava il toggle ottimistico
 * (finding F-04): il cuore spariva e la richiesta al server era già
 * stata fatta → stato locale e server in disaccordo.
 *
 * Tenendo qui i toggle in corso, il risultato del fetch viene MERGATO:
 * la lista del server fa da base, i toggle in corso vengono riapplicati
 * sopra.
 */
const pendingToggles = new Map<number, boolean>();

/** Brano associato a un toggle in corso (serve per reinserirlo nella lista). */
const pendingTracks = new Map<number, Track>();

/** Contatore di mutazioni: serve a sapere se un fetch è partito prima di un toggle. */
let mutationGeneration = 0;

export const useFavoritesStore = create<FavoritesState>((set, get) => ({
  items: [],
  favoriteIds: new Set(),
  isLoading: false,
  error: null,

  fetch: async () => {
    set({ isLoading: true, error: null });
    const generationAtStart = mutationGeneration;
    try {
      const tracks = await api.get<Track[]>("/favorites");
      set(() => {
        // Base: la lista del server.
        let items = tracks;
        let favoriteIds = new Set(tracks.map((t) => t.id));

        // Merge: i toggle in corso hanno la precedenza (F-04).
        for (const [id, desired] of pendingToggles) {
          if (desired) {
            if (!favoriteIds.has(id)) {
              const track = pendingTracks.get(id);
              if (track) items = [track, ...items];
            }
            favoriteIds.add(id);
          } else {
            items = items.filter((t) => t.id !== id);
            favoriteIds.delete(id);
          }
        }

        return { items, favoriteIds, isLoading: false };
      });

      // Se nessun toggle è avvenuto mentre il fetch era in volo, la lista
      // del server è completa: i toggle pendenti possono essere dimenticati.
      if (mutationGeneration === generationAtStart) {
        pendingToggles.clear();
        pendingTracks.clear();
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // Non loggato: reset silenzioso
        set({ items: [], favoriteIds: new Set(), isLoading: false });
        return;
      }
      set({ error: "Impossibile caricare i preferiti", isLoading: false });
    }
  },

  isFavorite: (trackId) => get().favoriteIds.has(trackId),

  toggle: async (track) => {
    // I brani non preferitabili (Pirate Day) non si possono salvare nei
    // preferiti: niente richiesta, niente toast d'errore. Il cuore non
    // viene neppure renderizzato (FavoriteButton torna null), ma il guard
    // qui chiude il caso di un caller legacy che lo invoca lo stesso.
    if (track.favoriteable === false) return false;

    const wasFavorite = get().favoriteIds.has(track.id);
    const next = !wasFavorite;

    // Snapshot PRIMA dell'ottimistica: è ciò che va ripristinato se la
    // chiamata fallisce. (Prima si leggeva lo stato DOPO l'ottimistica:
    // il rollback era un no-op e l'errore restava invisibile.)
    const previousIds = get().favoriteIds;
    const previousItems = get().items;

    const optimisticIds = new Set(previousIds);
    if (next) {
      optimisticIds.add(track.id);
    } else {
      optimisticIds.delete(track.id);
    }

    // La lista dei preferiti si aggiorna subito: il nuovo preferito entra
    // in testa, quello tolto esce. Così FavoritesPage si aggiorna in tempo
    // reale senza refetch.
    const optimisticItems = next
      ? [track, ...previousItems.filter((t) => t.id !== track.id)]
      : previousItems.filter((t) => t.id !== track.id);

    // Il toggle è "in corso": un refetch che arriva adesso non deve
    // cancellarlo (F-04).
    mutationGeneration++;
    pendingToggles.set(track.id, next);
    pendingTracks.set(track.id, track);

    set({ favoriteIds: optimisticIds, items: optimisticItems });

    try {
      if (next) {
        await api.post(`/favorites/${track.id}`);
      } else {
        await api.delete(`/favorites/${track.id}`);
      }
      return next;
    } catch (err) {
      // Rollback: ripristiniamo lo stato precedente, non quello ottimistico.
      pendingToggles.delete(track.id);
      pendingTracks.delete(track.id);
      set({ favoriteIds: previousIds, items: previousItems });
      if (err instanceof ApiError) {
        console.warn(`Favorite[${track.id}] toggle failed:`, err.code);
        if (err.status === 403) {
          // I brani del Pirate Day non sono preferitabili: l'API risponde
          // 403 (invariante I3). Toast dedicato invece di quello generico.
          toast.error(
            "I brani del Pirate Day non si possono salvare nei preferiti.",
          );
        } else {
          toast.error("Impossibile aggiornare i preferiti. Riprova.");
        }
      } else {
        toast.error("Impossibile aggiornare i preferiti. Riprova.");
      }
      throw err;
    }
  },

  reset: () => {
    pendingToggles.clear();
    pendingTracks.clear();
    mutationGeneration++;
    set({ items: [], favoriteIds: new Set(), error: null });
  },
}));
