// Chaos Radio — Test: `store/authStore.ts`
//
// F-06: il logout deve azzerare le notifiche dell'utente precedente.
// F-09: il logout deve azzerare (e cancellare dal localStorage) la coda
// del player: la persistenza è throttled, quindi senza `clearStorage`
// la coda vecchia restava sul disco.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({
  AUTH_EXPIRED_EVENT: "chaos:auth-expired",
  ApiError: class ApiError extends Error {
    status: number;
    code: string;
    details?: unknown;
    constructor(status: number, code: string, details?: unknown) {
      super(code);
      this.status = status;
      this.code = code;
      this.details = details;
    }
  },
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../audio/useAudioEngine", () => ({
  stopPlayback: vi.fn(),
  useAudioEngine: () => ({}),
}));

vi.mock("./toastStore", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { api } from "../lib/api";
import { useAuthStore } from "./authStore";
import { usePlayerStore } from "./playerStore";
import { useNotificationsStore } from "./notificationsStore";
import { useFavoritesStore } from "./favoritesStore";
import { useLibraryStore } from "./libraryStore";
import type { Track } from "../types/api";

function track(id: number): Track {
  return {
    id,
    title: `T${id}`,
    artist: "A",
    year: null,
    genres: null,
    durationSeconds: 100,
    coverMime: null,
    addedAt: "2026-01-01T00:00:00.000Z",
    favoriteable: true,
  };
}

describe("authStore — logout", () => {
  beforeEach(() => {
    vi.mocked(api.post).mockReset();
    vi.mocked(api.post).mockResolvedValue(undefined as never);
    useAuthStore.setState({ user: null, error: null, isLoading: false, isInitialized: true });
  });

  it("F-06: il logout azzera le notifiche dell'utente precedente", async () => {
    useNotificationsStore.setState({
      items: [
        {
          id: 1,
          title: "T",
          body: "B",
          kind: "CUSTOM",
          createdAt: "2026-01-01T00:00:00.000Z",
          read: false,
          readAt: null,
          meta: null,
        },
      ],
      total: 1,
      unreadCount: 1,
    });

    await useAuthStore.getState().logout();

    expect(useAuthStore.getState().user).toBeNull();
    expect(
      useNotificationsStore.getState().items,
      "le notifiche del vecchio utente non devono sopravvivere",
    ).toHaveLength(0);
    expect(useNotificationsStore.getState().unreadCount).toBe(0);
  });

  it("F-09: il logout azzera la coda del player", async () => {
    usePlayerStore.getState().playTrack(track(1), [track(1)], "show-list");
    expect(usePlayerStore.getState().queue).toHaveLength(1);

    await useAuthStore.getState().logout();

    expect(usePlayerStore.getState().queue).toHaveLength(0);
    expect(usePlayerStore.getState().currentTrack).toBeNull();
  });

  it("F-09: il logout cancella lo stato persistito del player", async () => {
    // Il player persiste in localStorage (throttled): senza clearStorage
    // il valore vecchio verrebbe scritto DOPO il logout.
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    usePlayerStore.getState().playTrack(track(2), [track(2)], "show-list");

    await useAuthStore.getState().logout();

    expect(removeItem).toHaveBeenCalled();
    removeItem.mockRestore();
  });

  it("il logout azzera anche i preferiti e la libreria", async () => {
    useFavoritesStore.setState({ items: [track(3)], favoriteIds: new Set([3]) });
    useLibraryStore.setState({ showList: [track(4)], tracks: [track(4)] });

    await useAuthStore.getState().logout();

    expect(useFavoritesStore.getState().items).toHaveLength(0);
    expect(useFavoritesStore.getState().favoriteIds.size).toBe(0);
    expect(useLibraryStore.getState().showList).toHaveLength(0);
    expect(useLibraryStore.getState().tracks).toHaveLength(0);
  });

  it("il logout funziona anche se la chiamata al server fallisce", async () => {
    vi.mocked(api.post).mockRejectedValue(new Error("network"));
    await useAuthStore.getState().logout();
    expect(useAuthStore.getState().user).toBeNull();
  });
});
