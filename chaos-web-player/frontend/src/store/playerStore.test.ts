// Chaos Radio — Test: `store/playerStore.ts`
//
// F-01: `setQueue` non deve avviare la riproduzione da solo (al login
// il browser blocca l'autoplay e l'app mostrava "Autoplay bloccato").
// F-09: il logout deve azzerare la coda.

import { beforeEach, describe, expect, it } from "vitest";

import { usePlayerStore } from "./playerStore";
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

describe("playerStore", () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
    usePlayerStore.setState({
      queue: [],
      queueIndex: -1,
      currentTrack: null,
      isPlaying: false,
      isShuffled: false,
      shuffleBaseOrder: null,
      shuffleHistory: [],
      queueSource: "show-list",
      progress: 0,
    });
  });

  it("F-01: setQueue NON avvia la riproduzione", () => {
    usePlayerStore.getState().setQueue([track(1), track(2)], 0, "show-list");
    const s = usePlayerStore.getState();
    expect(s.queue).toHaveLength(2);
    expect(s.currentTrack?.id).toBe(1);
    expect(
      s.isPlaying,
      "setQueue non è una richiesta dell'utente di ascoltare",
    ).toBe(false);
  });

  it("F-01: setQueue durante la riproduzione mantiene isPlaying", () => {
    usePlayerStore.getState().setPlaying(true);
    usePlayerStore.getState().setQueue([track(3)], 0, "show-list");
    expect(usePlayerStore.getState().isPlaying).toBe(true);
  });

  it("playTrack (azione esplicita dell'utente) avvia la riproduzione", () => {
    usePlayerStore.getState().playTrack(track(4), [track(4)], "show-list");
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(usePlayerStore.getState().currentTrack?.id).toBe(4);
  });

  it("reset() svuota coda e brano", () => {
    usePlayerStore.getState().playTrack(track(5), [track(5)], "show-list");
    usePlayerStore.getState().reset();
    const s = usePlayerStore.getState();
    expect(s.queue).toHaveLength(0);
    expect(s.currentTrack).toBeNull();
    expect(s.queueIndex).toBe(-1);
    expect(s.isPlaying).toBe(false);
  });

  it("setProgress è clampato a [0, 1]", () => {
    usePlayerStore.getState().setProgress(2);
    expect(usePlayerStore.getState().progress).toBe(1);
    usePlayerStore.getState().setProgress(-1);
    expect(usePlayerStore.getState().progress).toBe(0);
  });

  it("toggle() inverte isPlaying", () => {
    usePlayerStore.getState().toggle();
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    usePlayerStore.getState().toggle();
    expect(usePlayerStore.getState().isPlaying).toBe(false);
  });
});
