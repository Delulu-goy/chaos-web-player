// Chaos Radio — Test unitari: script/cron (`walkMp3Tree`, `acquireLock`)
//
// Qui si chiudono i due difetti P1 dei cron:
//  - B-19: una cartella non leggibile non deve far cancellare i brani
//    che contiene;
//  - B-24: due giri sovrapposti non devono poter coesistere.

import "../helpers/env.mjs";

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { walkMp3, walkMp3Tree } from "../../scripts/lib/audioScan.mjs";
import { acquireLock } from "../../scripts/lib/lock.mjs";

/**
 * Crea una directory temporanea con file .mp3 e .txt.
 */
function makeTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chaos-walk-"));
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  fs.writeFileSync(path.join(root, "a.mp3"), "x");
  fs.writeFileSync(path.join(root, "b.txt"), "x");
  fs.writeFileSync(path.join(root, "sub", "c.MP3"), "x");
  return root;
}

test("walkMp3Tree → trova i .mp3 ricorsivamente", () => {
  const root = makeTree();
  try {
    const { files, failedDirs } = walkMp3Tree(root, { log() {}, warn() {}, error() {} });
    assert.equal(files.length, 2, "deve trovare a.mp3 e sub/c.MP3");
    assert.ok(files.some((f) => f.endsWith("a.mp3")));
    assert.ok(files.some((f) => f.endsWith("c.MP3")));
    assert.equal(failedDirs.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("walkMp3Tree → ignora i file non .mp3", () => {
  const root = makeTree();
  try {
    const { files } = walkMp3Tree(root, { log() {}, warn() {}, error() {} });
    assert.equal(files.some((f) => f.endsWith(".txt")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("B-19: una root non leggibile finisce in failedDirs (NON viene ignorata)", () => {
  const missing = path.join(os.tmpdir(), `chaos-missing-${Date.now()}`);
  const { files, failedDirs } = walkMp3Tree(missing, {
    log() {},
    warn() {},
    error() {},
  });
  assert.equal(files.length, 0);
  assert.equal(failedDirs.length, 1, "la cartella illeggibile va segnalata");
  assert.equal(failedDirs[0], missing);
});

test("B-19: walkMp3 (compatibilità) restituisce solo i file", () => {
  const root = makeTree();
  try {
    const files = walkMp3(root, { log() {}, warn() {}, error() {} });
    assert.ok(Array.isArray(files));
    assert.equal(files.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ── Lock ──────────────────────────────────────────────────────────────

test("acquireLock → il primo giro prende il lock, il secondo no", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chaos-lock-"));
  const lockPath = path.join(dir, "scan.lock");
  try {
    const first = acquireLock(lockPath);
    assert.equal(first.ok, true);

    const second = acquireLock(lockPath);
    assert.equal(second.ok, false, "il secondo giro deve essere saltato");
    assert.ok(second.reason);

    first.release();
    const third = acquireLock(lockPath);
    assert.equal(third.ok, true, "dopo il release il lock è di nuovo disponibile");
    third.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("acquireLock → un lock abbandonato (PID morto) viene ripreso", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chaos-lock-"));
  const lockPath = path.join(dir, "scan.lock");
  try {
    // PID 999999999: quasi certamente non esiste.
    fs.writeFileSync(lockPath, "999999999:2026-01-01T00:00:00.000Z");
    const lock = acquireLock(lockPath);
    assert.equal(lock.ok, true, "un lock con processo morto non deve bloccare per sempre");
    lock.release();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("acquireLock → release è idempotente", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chaos-lock-"));
  const lockPath = path.join(dir, "scan.lock");
  try {
    const lock = acquireLock(lockPath);
    assert.equal(lock.ok, true);
    lock.release();
    lock.release();
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
