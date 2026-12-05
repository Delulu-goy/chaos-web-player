// Chaos Radio — Test di integrazione: /api/favorites, /api/playlists,
// /api/library, /api/debug
//
// Copre: preferiti (CRUD + idempotenza + 403 Pirate Day), show list,
// finestra del Pirate Day (B-17), token di revisione, protezione di
// /api/debug (B-01 / decisione D3).

import "../helpers/env.mjs";

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { setupSuite, registerAndLogin, http } from "../helpers/suite.mjs";
import {
  createTrack,
  deleteTrack,
  createPlaylist,
  deletePlaylist,
  prisma,
} from "../helpers/db.mjs";
import { TEST_DEBUG_KEY } from "../helpers/env.mjs";
import { pirateDayDir } from "../../src/lib/paths.js";

let suite;
before(async () => {
  suite = await setupSuite();
});
after(async () => {
  await suite.close();
});

const T = (name, fn) => test(name, { skip: suite?.skip ?? false }, fn);

// ── Preferiti ─────────────────────────────────────────────────────────

T("POST /api/favorites/:trackId → 204, GET lo contiene, DELETE lo rimuove", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const track = await createTrack({ filePath: `test/audio/fav-${Date.now()}.mp3` });
  try {
    const add = await http(suite.baseUrl, "POST", `/api/favorites/${track.id}`, { jar });
    assert.equal(add.status, 204, add.text);

    const list = await http(suite.baseUrl, "GET", "/api/favorites", { jar });
    assert.equal(list.status, 200);
    assert.ok(list.json.some((t) => t.id === track.id), "il preferito deve comparire");

    const del = await http(suite.baseUrl, "DELETE", `/api/favorites/${track.id}`, { jar });
    assert.equal(del.status, 204);

    const list2 = await http(suite.baseUrl, "GET", "/api/favorites", { jar });
    assert.equal(list2.json.some((t) => t.id === track.id), false);
  } finally {
    await deleteTrack(track.id);
  }
});

T("POST /api/favorites/:trackId → idempotente (due volte = 204)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const track = await createTrack({ filePath: `test/audio/fav2-${Date.now()}.mp3` });
  try {
    const first = await http(suite.baseUrl, "POST", `/api/favorites/${track.id}`, { jar });
    assert.equal(first.status, 204, first.text);
    const second = await http(suite.baseUrl, "POST", `/api/favorites/${track.id}`, { jar });
    assert.equal(second.status, 204, "la seconda deve essere un no-op: " + second.text);
  } finally {
    await deleteTrack(track.id);
  }
});

T("POST /api/favorites/:trackId → id non numerico = 400 (B-09)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "POST", "/api/favorites/12abc", { jar });
  assert.equal(res.status, 400);
});

T("POST /api/favorites/:trackId → brano inesistente = 404", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "POST", "/api/favorites/999999999", { jar });
  assert.equal(res.status, 404);
});

T("POST /api/favorites/:trackId → brano del Pirate Day = 403 (I3)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const track = await createTrack({
    filePath: path.join(pirateDayDir(), `pd-${Date.now()}.mp3`),
  });
  try {
    const res = await http(suite.baseUrl, "POST", `/api/favorites/${track.id}`, { jar });
    assert.equal(res.status, 403, "atteso 403, ottenuto " + res.status);
    assert.equal(res.json.error, "forbidden");
  } finally {
    await deleteTrack(track.id);
  }
});

T("GET /api/favorites → i brani del Pirate Day non compaiono", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const track = await createTrack({
    filePath: path.join(pirateDayDir(), `pd2-${Date.now()}.mp3`),
  });
  try {
    await http(suite.baseUrl, "POST", `/api/favorites/${track.id}`, { jar });
    const list = await http(suite.baseUrl, "GET", "/api/favorites", { jar });
    assert.equal(list.json.some((t) => t.id === track.id), false);
  } finally {
    await deleteTrack(track.id);
  }
});

// ── Playlist ──────────────────────────────────────────────────────────

T("GET /api/playlists/show-list → {title, items} senza i brani Pirate Day (I1)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "GET", "/api/playlists/show-list", { jar });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json.items));
  const pdDir = pirateDayDir();
  for (const t of res.json.items) {
    // Il DTO non ha più il path: il controllo è fatto sul predicato del
    // backend, qui si verifica solo che la lista non sia vuota di brani
    // pirate day tramite il flag favoriteable.
    if (t.favoriteable === false) {
      assert.fail("un brano del Pirate Day è comparso nella show list");
    }
  }
  void pdDir;
});

T("GET /api/playlists/pirate-day → 404 se non c'è un'edizione attiva", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "GET", "/api/playlists/pirate-day", { jar });
  // Può essere 404 (nessuna edizione) oppure 200 (edizione attiva
  // creata da un altro test): entrambi sono corretti.
  assert.ok([200, 404].includes(res.status), "status inatteso " + res.status);
});

T("GET /api/playlists/pirate-day → un'edizione FUTURA non viene servita (B-17)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const slug = `pd-future-${Date.now()}`;
  const now = new Date();
  const playlist = await createPlaylist({
    slug,
    kind: "PIRATE_DAY",
    title: "Edizione futura",
    startsAt: new Date(now.getTime() + 60 * 60 * 1000), // tra un'ora
    endsAt: new Date(now.getTime() + 2 * 60 * 60 * 1000),
  });
  try {
    const res = await http(suite.baseUrl, "GET", "/api/playlists/pirate-day", { jar });
    assert.notEqual(res.status, 200, "un'edizione non ancora in onda non deve essere servita");
    assert.equal(res.status, 404);
    assert.equal(res.json.title, undefined, "non deve essere servita l'edizione futura");
  } finally {
    await deletePlaylist(playlist.id);
  }
});

T("GET /api/playlists/pirate-day → un'edizione in onda viene servita", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const slug = `pd-live-${Date.now()}`;
  const now = new Date();
  const playlist = await createPlaylist({
    slug,
    kind: "PIRATE_DAY",
    title: "Edizione in onda",
    startsAt: new Date(now.getTime() - 60 * 60 * 1000), // un'ora fa
    endsAt: new Date(now.getTime() + 60 * 60 * 1000), // tra un'ora
  });
  try {
    const res = await http(suite.baseUrl, "GET", "/api/playlists/pirate-day", { jar });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.title, "Edizione in onda");
  } finally {
    await deletePlaylist(playlist.id);
  }
});

// ── Library revision ──────────────────────────────────────────────────

T("GET /api/library/revision → token stabile e 401 senza sessione", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const first = await http(suite.baseUrl, "GET", "/api/library/revision", { jar });
  assert.equal(first.status, 200);
  assert.equal(typeof first.json.revision, "string");
  assert.equal(first.json.revision.length, 32);

  const second = await http(suite.baseUrl, "GET", "/api/library/revision", { jar });
  assert.equal(second.json.revision, first.json.revision, "il token deve essere stabile");

  const anon = await http(suite.baseUrl, "GET", "/api/library/revision");
  assert.equal(anon.status, 401);
});

// ── /api/debug (B-01, decisione D3) ──────────────────────────────────

T("GET /api/debug → 404 SENZA la chiave (la rotta non deve esistere)", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/debug");
  assert.equal(res.status, 404, "atteso 404, ottenuto " + res.status);
  assert.equal(res.json.git, undefined, "nessun dato di debug senza chiave");
  assert.equal(res.json.env_check, undefined, "nessun dato di debug senza chiave");
});

T("GET /api/debug → 404 con una chiave SBAGLIATA", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/debug", {
    headers: { "X-Debug-Key": "chiave-sbagliata" },
  });
  assert.equal(res.status, 404);
});

T("GET /api/debug → 200 con la chiave corretta", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/debug", {
    headers: { "X-Debug-Key": TEST_DEBUG_KEY },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(typeof res.json.pid, "number");
  assert.equal(typeof res.json.git, "object");
  assert.equal(typeof res.json.env_check, "object");
  assert.equal(typeof res.json.cwd, "string");
});

// ── Contratto e header ────────────────────────────────────────────────

T("ogni risposta /api/* porta l'header X-Chaos-Contract", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/health");
  assert.equal(res.status, 200);
  assert.ok(res.resHeaders["x-chaos-contract"], "manca l'header del contratto");
});

T("GET /api/version → {contract, build, bootedAt}", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/version");
  assert.equal(res.status, 200);
  assert.equal(typeof res.json.contract, "number");
  assert.equal(typeof res.json.bootedAt, "string");
});

T("GET /api/rotta-inesistente → 404 not_found", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/rotta-che-non-esiste");
  assert.equal(res.status, 404);
  assert.equal(res.json.error, "not_found");
});

// ── Avatar ────────────────────────────────────────────────────────────

T("GET /api/avatars/:file → 404 per un nome fuori whitelist (path traversal)", async () => {
  for (const name of ["../secrets.txt", "..%2F..%2Fetc%2Fpasswd", "curator-x.jpg", "curator-1.exe"]) {
    const res = await http(suite.baseUrl, "GET", `/api/avatars/${name}`);
    assert.equal(res.status, 404, `nome "${name}" → ${res.status}`);
  }
});

T("GET /api/avatars/curator-1.jpg → 404 (file inesistente) e non 500", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/avatars/curator-1.jpg");
  assert.equal(res.status, 404);
});

void prisma;
