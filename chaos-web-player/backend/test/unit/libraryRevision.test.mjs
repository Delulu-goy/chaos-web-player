// Chaos Radio — Test unitari: `src/lib/libraryRevision.js`
//
// Il token di revisione dice al client "la libreria è cambiata". Se
// NON copre un campo che il client mostra, il client continua a
// mostrare il valore vecchio senza accorgersene (finding B-25).

import "../helpers/env.mjs";

import test from "node:test";
import assert from "node:assert/strict";

import {
  libraryRevision,
  resetLibraryRevisionCache,
} from "../../src/lib/libraryRevision.js";

/**
 * Client Prisma finto: restituisce sempre gli stessi dati.
 */
function fakeClient({ tracks = [], items = [], playlists = [] } = {}) {
  return {
    track: { findMany: async () => tracks },
    playlistItem: { findMany: async () => items },
    playlist: { findMany: async () => playlists },
  };
}

const TRACK = {
  id: 1,
  title: "Titolo",
  artist: "Artista",
  year: 2020,
  genres: ["rock"],
  durationSeconds: 100,
  coverPath: "/covers/c.jpg",
  filePath: "/audio/a.mp3",
  addedAt: new Date("2026-01-01T00:00:00.000Z"),
};

async function tokenFor(data) {
  resetLibraryRevisionCache();
  return libraryRevision(fakeClient(data));
}

test("il token è un esadecimale di 32 caratteri", async () => {
  const t = await tokenFor({ tracks: [TRACK] });
  assert.match(t, /^[0-9a-f]{32}$/);
});

test("a parità di dati il token è stabile", async () => {
  const a = await tokenFor({ tracks: [TRACK] });
  const b = await tokenFor({ tracks: [TRACK] });
  assert.equal(a, b);
});

test("un cambio di title cambia il token", async () => {
  const a = await tokenFor({ tracks: [TRACK] });
  const b = await tokenFor({ tracks: [{ ...TRACK, title: "Altro" }] });
  assert.notEqual(a, b);
});

test("un cambio di artist cambia il token", async () => {
  const a = await tokenFor({ tracks: [TRACK] });
  const b = await tokenFor({ tracks: [{ ...TRACK, artist: "Altro" }] });
  assert.notEqual(a, b);
});

test("un cambio di generi cambia il token", async () => {
  const a = await tokenFor({ tracks: [TRACK] });
  const b = await tokenFor({ tracks: [{ ...TRACK, genres: ["jazz"] }] });
  assert.notEqual(a, b);
});

test("un cambio di durata cambia il token", async () => {
  const a = await tokenFor({ tracks: [TRACK] });
  const b = await tokenFor({ tracks: [{ ...TRACK, durationSeconds: 101 }] });
  assert.notEqual(a, b);
});

// ── B-25: i campi che il client mostra ma il token NON copriva ────────
test("B-25: un cambio di filePath cambia il token", async () => {
  const a = await tokenFor({ tracks: [TRACK] });
  const b = await tokenFor({ tracks: [{ ...TRACK, filePath: "/audio/b.mp3" }] });
  assert.notEqual(a, b, "filePath non era nel token");
});

test("B-25: un cambio di coverPath cambia il token", async () => {
  const a = await tokenFor({ tracks: [TRACK] });
  const b = await tokenFor({ tracks: [{ ...TRACK, coverPath: "/covers/d.jpg" }] });
  assert.notEqual(a, b);
});

const PLAYLIST = {
  id: 1,
  slug: "pirate-day-25",
  kind: "PIRATE_DAY",
  title: "Edizione 25",
  curatorName: "DJ Skeleton",
  curatorRole: "Resident",
  curatorAvatar: "curator-25.jpg",
  curatorLinks: { spotify: "https://open.spotify.com/x" },
  description: "descrizione",
  startsAt: new Date("2026-01-01T00:00:00.000Z"),
  endsAt: new Date("2026-01-02T00:00:00.000Z"),
};

test("B-25: un cambio del curatore cambia il token", async () => {
  const a = await tokenFor({ playlists: [PLAYLIST] });
  const b = await tokenFor({ playlists: [{ ...PLAYLIST, curatorName: "DJ Altro" }] });
  assert.notEqual(a, b, "curatorName non era nel token");
});

test("B-25: un cambio dei link del curatore cambia il token", async () => {
  const a = await tokenFor({ playlists: [PLAYLIST] });
  const b = await tokenFor({
    playlists: [{ ...PLAYLIST, curatorLinks: { spotify: "https://altro" } }],
  });
  assert.notEqual(a, b, "curatorLinks non era nel token");
});

test("B-25: l'ordine delle chiavi dei link NON cambia il token (no flapping)", async () => {
  const a = await tokenFor({
    playlists: [{ ...PLAYLIST, curatorLinks: { spotify: "a", youtube: "b" } }],
  });
  const b = await tokenFor({
    playlists: [{ ...PLAYLIST, curatorLinks: { youtube: "b", spotify: "a" } }],
  });
  assert.equal(a, b, "le chiavi JSON in ordine diverso non devono cambiare il token");
});

test("B-25: un cambio della descrizione cambia il token", async () => {
  const a = await tokenFor({ playlists: [PLAYLIST] });
  const b = await tokenFor({ playlists: [{ ...PLAYLIST, description: "altra" }] });
  assert.notEqual(a, b);
});

test("un cambio nella show list cambia il token", async () => {
  const a = await tokenFor({ items: [{ playlistId: 1, trackId: 1, position: 0 }] });
  const b = await tokenFor({ items: [{ playlistId: 1, trackId: 1, position: 1 }] });
  assert.notEqual(a, b);
});
