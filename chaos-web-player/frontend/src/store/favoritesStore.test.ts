// Chaos Radio — Test: `store/favoritesStore.ts`
//
// F-04: un refetch in volo non deve cancellare un toggle ottimistico.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => {
  class ApiError extends Error {
    status: number;
    code: string;
    details?: unknown;
    constructor(status: number, code: string, details?: unknown) {
      super(code);
      this.name = "ApiError";
      this.status = status;
      this.code = code;
      this.details = details;
    }
  }
  return {
    ApiError,
    AUTH_EXPIRED_EVENT: "chaos:auth-expired",
    api: {
      get: vi.fn(),
      post: vi.fn(),
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  };
});

import { api } from "../lib/api";
import { useFavoritesStore } from "./favoritesStore";
import type { Track } from "../types/api";

function track(id: number, title = `T${id}`): Track {
  return {
    id,
    title,
    artist: "A",
    year: null,
    genres: null,
    durationSeconds: 100,
    coverMime: null,
    addedAt: "2026-01-01T00:00:00.000Z",
    favoriteable: true,
  };
}

describe("favoritesStore", () => {
  beforeEach(() => {
    useFavoritesStore.setState({
      items: [],
      favoriteIds: new Set(),
      isLoading: false,
      error: null,
    });
    vi.mocked(api.get).mockReset();
    vi.mocked(api.post).mockReset();
    vi.mocked(api.delete).mockReset();
  });

  it("fetch() popola items e favoriteIds", async () => {
    vi.mocked(api.get).mockResolvedValue([track(1), track(2)]);
    await useFavoritesStore.getState().fetch();
    expect(useFavoritesStore.getState().items).toHaveLength(2);
    expect(useFavoritesStore.getState().favoriteIds.has(1)).toBe(true);
  });

  it("F-04: un refetch in volo NON cancella un toggle ottimistico", async () => {
    // Il fetch parte e resta appeso.
    let resolveFetch: (v: Track[]) => void = () => {};
    vi.mocked(api.get).mockImplementation(
      () => new Promise<Track[]>((resolve) => { resolveFetch = resolve; }),
    );
    vi.mocked(api.post).mockResolvedValue(undefined as never);

    const fetchPromise = useFavoritesStore.getState().fetch();

    // Intanto l'utente mette un preferito (ottimistico).
    await useFavoritesStore.getState().toggle(track(9));
    expect(useFavoritesStore.getState().favoriteIds.has(9)).toBe(true);

    // Il fetch arriva con una lista VECCHIA (senza il brano 9).
    resolveFetch([track(1)]);
    await fetchPromise;

    expect(
      useFavoritesStore.getState().favoriteIds.has(9),
      "il toggle ottimistico non deve essere perso dal refetch",
    ).toBe(true);
    expect(useFavoritesStore.getState().items.some((t) => t.id === 9)).toBe(true);
  });

  it("toggle() con favoriteable === false non fa nessuna richiesta", async () => {
    const pd = { ...track(3), favoriteable: false };
    const result = await useFavoritesStore.getState().toggle(pd);
    expect(result).toBe(false);
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });

  it("toggle() rollback: se la richiesta fallisce lo stato torna indietro", async () => {
    vi.mocked(api.get).mockResolvedValue([track(1)]);
    await useFavoritesStore.getState().fetch();

    vi.mocked(api.post).mockRejectedValue(new Error("boom"));
    await expect(useFavoritesStore.getState().toggle(track(2))).rejects.toThrow();
    expect(useFavoritesStore.getState().favoriteIds.has(2)).toBe(false);
    expect(useFavoritesStore.getState().items.some((t) => t.id === 2)).toBe(false);
  });

  it("reset() svuota tutto", async () => {
    vi.mocked(api.get).mockResolvedValue([track(1)]);
    await useFavoritesStore.getState().fetch();
    useFavoritesStore.getState().reset();
    expect(useFavoritesStore.getState().items).toHaveLength(0);
    expect(useFavoritesStore.getState().favoriteIds.size).toBe(0);
  });
});
