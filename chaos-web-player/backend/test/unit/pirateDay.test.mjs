// Chaos Radio — Test unitari: `src/lib/pirateDay.js`
//
// `isFavoriteable` è l'UNICO predicato della regola "i brani del Pirate
// Day non si possono preferitare" (invariante I3): lo usa sia per il flag
// `favoriteable` dei DTO sia per il guard 403 di POST /api/favorites/:id.
// Se i due usassero criteri diversi, la UI potrebbe promettere un cuore
// che il server rifiuta.

import "../helpers/env.mjs";

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import {
  isFavoriteable,
  isPirateDayPath,
  toTrackDto,
} from "../../src/lib/pirateDay.js";
import { pirateDayDir } from "../../src/lib/paths.js";

const PD_DIR = pirateDayDir();

function track(overrides = {}) {
  return {
    id: 1,
    filePath: path.resolve("/srv/audio/brano.mp3"),
    title: "Brano",
    artist: "Artista",
    coverPath: null,
    ...overrides,
  };
}

test("isFavoriteable: un brano normale è preferitabile", () => {
  assert.equal(isFavoriteable(track(), new Set()), true);
});

test("isFavoriteable: un brano in una playlist PIRATE_DAY non è preferitabile", () => {
  assert.equal(isFavoriteable(track({ id: 7 }), new Set([7])), false);
});

test("isFavoriteable: un brano dentro PIRATE_DAY_DIR non è preferitabile (criterio per path)", () => {
  const t = track({ filePath: path.join(PD_DIR, "brano.mp3") });
  assert.equal(isFavoriteable(t, new Set()), false);
});

test("isFavoriteable: track nullo → false", () => {
  assert.equal(isFavoriteable(null, new Set()), false);
  assert.equal(isFavoriteable(undefined, new Set()), false);
});

test("isPirateDayPath: path fuori dalla cartella → false", () => {
  assert.equal(isPirateDayPath(path.resolve("/srv/audio/altro.mp3")), false);
  assert.equal(isPirateDayPath(""), false);
  assert.equal(isPirateDayPath(null), false);
});

// ── B-03: il DTO non deve esporre i path assoluti del server ──────────
// `filePath` e `coverPath` sono path ASSOLUTI del filesystem del server
// (es. /home/<user>/radio.chaosroom.online/chaos-web-player/backend/private/…).
// Esporli a ogni client autenticato è information disclosure inutile:
// rivela la struttura del filesystem del server.

test("toTrackDto: NON espone filePath", () => {
  const dto = toTrackDto(track(), new Set());
  assert.equal("filePath" in dto, false, "filePath non deve finire nel DTO");
  assert.equal(JSON.stringify(dto).includes("/srv/audio"), false);
});

test("toTrackDto: NON espone coverPath", () => {
  const dto = toTrackDto(track({ coverPath: path.resolve("/srv/covers/c.png") }), new Set());
  assert.equal("coverPath" in dto, false, "coverPath non deve finire nel DTO");
});

test("toTrackDto: espone coverMime (dal tipo del file), non il path", () => {
  assert.equal(toTrackDto(track({ coverPath: "/srv/c/c.jpg" }), new Set()).coverMime, "image/jpeg");
  assert.equal(toTrackDto(track({ coverPath: "/srv/c/c.png" }), new Set()).coverMime, "image/png");
  assert.equal(toTrackDto(track({ coverPath: "/srv/c/c.webp" }), new Set()).coverMime, "image/webp");
  assert.equal(toTrackDto(track({ coverPath: null }), new Set()).coverMime, null);
});

test("toTrackDto: espone il flag favoriteable (unico predicato)", () => {
  assert.equal(toTrackDto(track(), new Set()).favoriteable, true);
  assert.equal(toTrackDto(track({ id: 7 }), new Set([7])).favoriteable, false);
});

test("toTrackDto: conserva i campi utili al client", () => {
  const dto = toTrackDto(track({ title: "Titolo", artist: "Artista", durationSeconds: 123 }), new Set());
  assert.equal(dto.id, 1);
  assert.equal(dto.title, "Titolo");
  assert.equal(dto.artist, "Artista");
  assert.equal(dto.durationSeconds, 123);
});
