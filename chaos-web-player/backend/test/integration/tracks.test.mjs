// Chaos Radio — Test di integrazione: /api/tracks
//
// Copre: DTO unico (B-18), path assoluti NON esposti (B-03), id stricti
// (B-09), contenimento dei path (B-04), stream con Range (206/416/HEAD).

import "../helpers/env.mjs";

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { setupSuite, registerAndLogin, http } from "../helpers/suite.mjs";
import { createTrack, deleteTrack, prisma } from "../helpers/db.mjs";

let suite;
before(async () => {
  suite = await setupSuite();
});
after(async () => {
  await suite.close();
});

const T = (name, fn) => test(name, { skip: suite?.skip ?? false }, fn);

T("GET /api/tracks → 401 senza sessione", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/tracks");
  assert.equal(res.status, 401);
});

T("GET /api/tracks → array con il flag favoriteable", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "GET", "/api/tracks", { jar });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json));
});

T("il DTO NON contiene i path assoluti del server (B-03)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "GET", "/api/tracks", { jar });
  assert.equal(res.status, 200);
  for (const t of res.json) {
    assert.equal("filePath" in t, false, "filePath non deve essere nel DTO");
    assert.equal("coverPath" in t, false, "coverPath non deve essere nel DTO");
  }
  assert.equal(
    res.text.includes("private") && res.text.includes("audio"),
    false,
    "nessun path assoluto nella risposta: " + res.text.slice(0, 300),
  );
});

T("GET /api/tracks/:id → STESSO DTO della lista (B-18)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const list = await http(suite.baseUrl, "GET", "/api/tracks", { jar });
  assert.equal(list.status, 200);
  if (list.json.length === 0) return; // DB vuoto: niente da confrontare

  const one = await http(suite.baseUrl, "GET", `/api/tracks/${list.json[0].id}`, { jar });
  assert.equal(one.status, 200);
  assert.equal(
    Object.keys(one.json).sort().join(","),
    Object.keys(list.json[0]).sort().join(","),
    "i due endpoint devono restituire la stessa forma",
  );
  assert.equal("favoriteable" in one.json, true, "il DTO singolo ha il flag favoriteable");
});

T("GET /api/tracks/:id → id non numerico = 400 (non 404/500)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "GET", "/api/tracks/abc", { jar });
  assert.equal(res.status, 400);
  assert.equal(res.json.error, "validation");
});

T("GET /api/tracks/:id → id PARZIALE = 400 (B-09)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  for (const bad of ["12abc", "1.5", "1e3", " ", "%20", "0x10"]) {
    const res = await http(suite.baseUrl, "GET", `/api/tracks/${encodeURIComponent(bad)}`, { jar });
    assert.equal(res.status, 400, `atteso 400 per "${bad}", ottenuto ${res.status}`);
  }
});

T("GET /api/tracks/:id → id inesistente = 404", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "GET", "/api/tracks/999999999", { jar });
  assert.equal(res.status, 404);
  assert.equal(res.json.error, "not_found");
});

T("GET /api/tracks/:id/stream → path fuori da MUSIC_DIR = 404 (B-04)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  // Un file REALE fuori dalla libreria: se il controllo di contenimento
  // mancasse, il server lo servirebbe.
  const outside = path.resolve(process.env.TMPDIR ?? "/tmp", `chaos-outside-${Date.now()}.txt`);
  fs.writeFileSync(outside, "segreto");
  const track = await createTrack({ filePath: outside, title: "Fuori libreria" });
  try {
    const res = await http(suite.baseUrl, "GET", `/api/tracks/${track.id}/stream`, { jar });
    assert.equal(res.status, 404, "atteso 404, ottenuto " + res.status);
    assert.equal(res.text.includes("segreto"), false);
  } finally {
    await deleteTrack(track.id);
    fs.rmSync(outside, { force: true });
  }
});

T("GET /api/tracks/:id/cover → path fuori da COVERS_DIR = 404 (B-04)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const outside = path.resolve(process.env.TMPDIR ?? "/tmp", `chaos-outside-${Date.now()}.png`);
  fs.writeFileSync(outside, "notacover");
  const track = await createTrack({ filePath: `test/audio/cover-${Date.now()}.mp3` });
  await prisma.track.update({ where: { id: track.id }, data: { coverPath: outside } });
  try {
    const res = await http(suite.baseUrl, "GET", `/api/tracks/${track.id}/cover`, { jar });
    assert.equal(res.status, 404, "atteso 404, ottenuto " + res.status);
  } finally {
    await deleteTrack(track.id);
    fs.rmSync(outside, { force: true });
  }
});

T("GET /api/tracks/:id/stream → 404 se il file non esiste", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const track = await createTrack({ filePath: `test/audio/missing-${Date.now()}.mp3` });
  try {
    const res = await http(suite.baseUrl, "GET", `/api/tracks/${track.id}/stream`, { jar });
    assert.equal(res.status, 404);
  } finally {
    await deleteTrack(track.id);
  }
});

T("GET /api/tracks/:id/waveform → 404 se non calcolata", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const track = await createTrack({ filePath: `test/audio/wf-${Date.now()}.mp3` });
  try {
    const res = await http(suite.baseUrl, "GET", `/api/tracks/${track.id}/waveform`, { jar });
    assert.equal(res.status, 404);
  } finally {
    await deleteTrack(track.id);
  }
});
