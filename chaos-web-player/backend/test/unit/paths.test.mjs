// Chaos Radio — Test unitari: `src/lib/paths.js`
//
// Il predicato di contenimento dei path è la difesa che separa "un file
// dentro la libreria" da "un file qualsiasi del server": se fallisce,
// lo stream può servire un file fuori dalla root (B-04) e lo scanner può
// cancellare file fuori dalla root (B-20).

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { isPathInside, pirateDayDir, PIRATE_DAY_DIR_DEFAULT } from "../../src/lib/paths.js";

const ROOT = path.resolve("/tmp/chaos-root");

test("isPathInside: un file direttamente nella root è dentro", () => {
  assert.equal(isPathInside(ROOT, path.join(ROOT, "brano.mp3")), true);
});

test("isPathInside: la root stessa è dentro (rel vuota)", () => {
  assert.equal(isPathInside(ROOT, ROOT), true);
});

test("isPathInside: una sottocartella è dentro", () => {
  assert.equal(isPathInside(ROOT, path.join(ROOT, "sub", "dir", "brano.mp3")), true);
});

test("isPathInside: path con .. che risale fuori → false", () => {
  assert.equal(isPathInside(ROOT, path.join(ROOT, "..", "altro", "brano.mp3")), false);
});

test("isPathInside: path con .. che resta dentro → true", () => {
  assert.equal(isPathInside(ROOT, path.join(ROOT, "sub", "..", "brano.mp3")), true);
});

test("isPathInside: prefisso di stringa NON basta (pirate-day2 vs pirate-day)", () => {
  const root = path.resolve("/tmp/chaos-root/pirate-day");
  const candidate = path.resolve("/tmp/chaos-root/pirate-day2/brano.mp3");
  assert.equal(isPathInside(root, candidate), false);
});

test("isPathInside: un path esterno → false", () => {
  assert.equal(isPathInside(ROOT, path.resolve("/etc/passwd")), false);
});

test("isPathInside: root o candidate vuoti → false", () => {
  assert.equal(isPathInside("", path.join(ROOT, "x.mp3")), false);
  assert.equal(isPathInside(ROOT, ""), false);
  assert.equal(isPathInside(undefined, undefined), false);
});

test("isPathInside: root e candidate sono path relativi risolti dalla cwd", () => {
  assert.equal(isPathInside("private/audio", "private/audio/x.mp3"), true);
  assert.equal(isPathInside("private/audio", "private/other/x.mp3"), false);
});

test("pirateDayDir: default relativo alla cwd", () => {
  const saved = process.env.PIRATE_DAY_DIR;
  delete process.env.PIRATE_DAY_DIR;
  try {
    assert.equal(
      pirateDayDir(),
      path.resolve(process.cwd(), PIRATE_DAY_DIR_DEFAULT),
    );
  } finally {
    if (saved !== undefined) process.env.PIRATE_DAY_DIR = saved;
  }
});

test("pirateDayDir: un path assoluto viene usato così com'è", () => {
  const saved = process.env.PIRATE_DAY_DIR;
  process.env.PIRATE_DAY_DIR = path.resolve("/tmp/pd");
  try {
    assert.equal(pirateDayDir(), path.resolve("/tmp/pd"));
  } finally {
    if (saved !== undefined) process.env.PIRATE_DAY_DIR = saved;
    else delete process.env.PIRATE_DAY_DIR;
  }
});
