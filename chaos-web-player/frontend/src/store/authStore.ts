// Chaos Radio — Auth store (Zustand)
// Gestisce: user loggato, login, register, logout, hydrate.

import { create } from "zustand";
import { api, ApiError, AUTH_EXPIRED_EVENT } from "../lib/api";
import { stopPlayback } from "../audio/useAudioEngine";
import { toast } from "./toastStore";
import { usePlayerStore } from "./playerStore";
import { useNotificationsStore } from "./notificationsStore";
import { useFavoritesStore } from "./favoritesStore";
import { useLibraryStore } from "./libraryStore";
import type { AuthResponse, User } from "../types/api";

interface AuthState {
  user: User | null;
  isLoading: boolean;
  isInitialized: boolean;
  error: string | null;

  // Actions
  hydrate: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

// Promise cache: garantisce una sola chiamata /auth/me anche se più
// componenti montano in contemporanea (es. App + ProtectedRoute).
let hydrateInFlight: Promise<void> | null = null;

// Listener globale: ogni 401 non-pubblico dal client API triggera logout
// silenzioso + toast informativo. Mounted una sola volta al primo import.
if (typeof window !== "undefined" && !(window as { __chaosAuthExpiredBound?: boolean }).__chaosAuthExpiredBound) {
  (window as { __chaosAuthExpiredBound?: boolean }).__chaosAuthExpiredBound = true;
  window.addEventListener(AUTH_EXPIRED_EVENT, () => {
    const state = useAuthStore.getState();
    if (state.user) {
      // La sessione è morta lato server: la riproduzione va interrotta
      // esattamente come in un logout esplicito.
      stopPlayback();
      // Logout silenzioso (non serve un altro POST /auth/logout: il cookie è già
      // morto lato server se il 401 è tornato). Pulisci comunque lo store.
      useAuthStore.setState({ user: null, error: null });
      // Anche qui i dati del vecchio utente devono sparire: la sessione
      // scaduta lascia comunque il dispositivo in uno stato "loggato"
      // (F-06, F-09).
      resetUserData();
      toast.info("Sessione scaduta. Effettua di nuovo l'accesso.");
    }
  });
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isLoading: false,
  isInitialized: false,
  error: null,

  hydrate: async () => {
    // Deduplica: più componenti chiamano hydrate() al boot.
    // Se un'invocazione è già in corso, riusa la sua promise.
    if (hydrateInFlight) return hydrateInFlight;

    set({ isLoading: true });
    hydrateInFlight = (async () => {
      try {
        const { user } = await api.get<AuthResponse>("/auth/me");
        set({ user, isLoading: false, isInitialized: true });
      } catch (err) {
        // 401 (nessuna sessione) e 429 (rate limit) sono entrambi stati
        // "non loggato" dal punto di vista utente: nessun errore visibile.
        const isExpected =
          err instanceof ApiError && (err.status === 401 || err.status === 429);
        set({
          user: null,
          isLoading: false,
          isInitialized: true,
          error: isExpected ? null : "Impossibile verificare la sessione",
        });
      } finally {
        hydrateInFlight = null;
      }
    })();

    return hydrateInFlight;
  },

  login: async (email, password) => {
    set({ isLoading: true, error: null });
    try {
      const { user } = await api.post<AuthResponse>("/auth/login", {
        email,
        password,
      });
      set({ user, isLoading: false });
      toast.success(`Benvenuto, ${user.displayName || user.email}!`);
    } catch (err) {
      const message =
        err instanceof ApiError && err.status === 401
          ? "Credenziali non valide"
          : err instanceof ApiError && err.status === 429
            ? "Troppi tentativi, riprova più tardi"
            : "Errore di login";
      set({ error: message, isLoading: false });
      toast.error(message);
      throw err;
    }
  },

  register: async (email, password, displayName) => {
    set({ isLoading: true, error: null });
    try {
      const { user } = await api.post<AuthResponse>("/auth/register", {
        email,
        password,
        displayName,
      });
      set({ user, isLoading: false });
      toast.success("Account creato con successo!");
    } catch (err) {
      const message =
        err instanceof ApiError && err.status === 409
          ? "Email già registrata"
          : err instanceof ApiError && err.code === "validation"
            ? "Controlla i campi inseriti"
            : "Errore di registrazione";
      set({ error: message, isLoading: false });
      toast.error(message);
      throw err;
    }
  },

  logout: async () => {
    // Prima di tutto: ferma la riproduzione e svuota il player.
    // L'elemento <audio> è un singleton montato a livello app e
    // sopravvive al cambio pagina: senza questo teardown il brano
    // continuerebbe a suonare anche sulla pagina di login.
    stopPlayback();
    try {
      await api.post("/auth/logout");
    } catch {
      // ignora: stiamo facendo logout, qualunque errore va ignorato
    } finally {
      set({ user: null, error: null });
      resetUserData();
      toast.info("Disconnesso.");
    }
  },

  clearError: () => set({ error: null }),
}));

/**
 * Azzera tutti i dati che appartengono all'utente precedente.
 *
 * Senza questo, dopo un logout:
 *  - le NOTIFICHE dell'utente precedente restavano visibili (conteggio
 *    non lette e storico): finding F-06;
 *  - la CODA del player restava in localStorage (la persistenza è
 *    throttled a 3 s: il flush automatico scriveva la coda vecchia
 *    DOPO il logout): finding F-09. Su un dispositivo condiviso il
 *    brano dell'utente precedente restava in chiaro.
 *
 * `clearStorage()` sul player è necessario oltre a `reset()`: la
 * persistenza è throttled, quindi il valore vuoto verrebbe scritto solo
 * 3 s dopo — nel frattempo la coda vecchia è ancora sul disco.
 */
function resetUserData() {
  try {
    usePlayerStore.getState().reset();
    usePlayerStore.persist.clearStorage();
  } catch {
    /* il player può non essere ancora inizializzato */
  }
  try {
    useNotificationsStore.getState().reset();
  } catch {
    /* idem */
  }
  try {
    useFavoritesStore.getState().reset();
  } catch {
    /* idem */
  }
  try {
    useLibraryStore.getState().reset();
  } catch {
    /* idem */
  }
}