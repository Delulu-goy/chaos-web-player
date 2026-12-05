// Chaos Radio — Notifications store (Zustand)
//
// Le notifiche non spariscono: `GET /api/notifications` restituisce lo
// storico paginato e il conteggio delle non lette calcolato dal server
// (con la paginazione non può essere derivato dal client).
//
// Il solo fatto di visitare la pagina notifiche le marca come lette:
// `markAllRead()` chiama POST /api/notifications/read-all. Non c'è
// un update ottimistico: lo stato si riallinea al caricamento successivo.

import { create } from "zustand";
import { api } from "../lib/api";
import type { NotificationItem, NotificationsResponse } from "../types/api";

const PAGE_SIZE = 20;

interface NotificationsState {
  items: NotificationItem[];
  total: number;
  /**
   * Pagina PIÙ ALTA caricata (0 = solo la prima).
   *
   * Non è "la pagina del server": il polling ricarica la pagina 0 ma non
   * deve azzerare il puntatore, altrimenti "CARICA ALTRE" ricaricherebbe
   * la pagina 1 già in lista → righe e chiavi React duplicate (finding
   * F-03).
   */
  page: number;
  limit: number;
  hasMore: boolean;
  unreadCount: number;
  isLoading: boolean;
  error: string | null;

  /** Carica una pagina. `append` concatena (scroll infinito). */
  fetch: (opts?: { page?: number; append?: boolean }) => Promise<void>;
  /** Carica la pagina successiva (se c'è). */
  loadMore: () => Promise<void>;
  /** Marca come lette tutte le notifiche visibili. */
  markAllRead: () => Promise<void>;
  /** Svuota tutto (logout). */
  reset: () => void;
}

export const useNotificationsStore = create<NotificationsState>((set, get) => ({
  items: [],
  total: 0,
  page: 0,
  limit: PAGE_SIZE,
  hasMore: false,
  unreadCount: 0,
  isLoading: false,
  error: null,

  fetch: async ({ page = 0, append = false } = {}) => {
    // isLoading è impostato anche per le pagine successive: è il guard che
    // impedisce a `loadMore` di caricare due volte la stessa pagina.
    set({ isLoading: true, error: null });
    try {
      const res = await api.get<NotificationsResponse>(
        `/notifications?page=${page}&limit=${PAGE_SIZE}`,
      );
      set((state) => {
        if (append) {
          // Pagina successiva: si concatena, senza duplicati (F-03).
          const seen = new Set(state.items.map((i) => i.id));
          const fresh = res.items.filter((i) => !seen.has(i.id));
          const items = [...state.items, ...fresh];
          return {
            items,
            total: res.total,
            page: Math.max(state.page, res.page),
            limit: res.limit,
            hasMore: items.length < res.total,
            unreadCount: res.unreadCount,
            isLoading: false,
            error: null,
          };
        }

        // Refresh della prima pagina (polling): la prima pagina è più
        // fresca, le pagine già caricate restano (niente salti di scroll).
        //
        // Il merge è per ID, non per posizione: se è arrivata una notifica
        // nuova, la pagina 0 slitta di uno e tagliare per indice
        // ("slice") lascerebbe un buco e raddoppierebbe un id.
        const freshIds = new Set(res.items.map((i) => i.id));
        const older = state.items.filter((i) => !freshIds.has(i.id));
        const items = [...res.items, ...older];

        return {
          items,
          total: res.total,
          // La pagina più alta caricata NON si azzera: è il puntatore
          // che "CARICA ALTRE" usa (F-03).
          page: state.page,
          limit: res.limit,
          hasMore: items.length < res.total,
          unreadCount: res.unreadCount,
          isLoading: false,
          error: null,
        };
      });
    } catch {
      set({ error: "Impossibile caricare le notifiche", isLoading: false });
    }
  },

  loadMore: async () => {
    const { page, hasMore, isLoading } = get();
    if (!hasMore || isLoading) return;
    await get().fetch({ page: page + 1, append: true });
  },

  markAllRead: async () => {
    try {
      await api.post("/notifications/read-all");
    } catch {
      // Fallimento silenzioso: non deve disturbare la pagina. Lo stato
      // "letto" si riallinea al prossimo fetch.
    }
  },

  reset: () =>
    set({
      items: [],
      total: 0,
      page: 0,
      limit: PAGE_SIZE,
      hasMore: false,
      unreadCount: 0,
      isLoading: false,
      error: null,
    }),
}));
