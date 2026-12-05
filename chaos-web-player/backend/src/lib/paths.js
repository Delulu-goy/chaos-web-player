// Chaos Radio — Percorsi condivisi fra API e script CLI
//
// La cartella del Pirate Day sta dentro MUSIC_DIR (V1/V2 del piano):
// fuori, `scan.js` la tratterebbe come track orfani e cancellerebbe i
// brani ogni 5 minuti, e le waveform non verrebbero mai calcolate.
//
// La risoluzione è uguale in API e script: `process.cwd()` come base,
// env var che può essere assoluta o relativa. Così il backend in
// produzione (cwd = backend/) e gli script CLI parlano della stessa
// cartella.

import path from "node:path";

/** Valore di default della cartella del Pirate Day (relativo alla cwd). */
export const PIRATE_DAY_DIR_DEFAULT = "private/audio/pirate-day";

/** Valore di default della libreria audio (relativo alla cwd). */
export const MUSIC_DIR_DEFAULT = "private/audio";

/** Valore di default della cartella delle cover (relativo alla cwd). */
export const COVERS_DIR_DEFAULT = "private/covers";

/**
 * Risolve una env var di directory: assoluta → usata così com'è,
 * relativa → risolta rispetto alla cwd (che in produzione è
 * l'application root del backend, la stessa degli script CLI).
 *
 * @param {string} name nome della env var
 * @param {string} fallback default relativo alla cwd
 * @returns {string} path assoluto
 */
function resolveDirEnv(name, fallback) {
  const raw = process.env[name] || fallback;
  return path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
}

/**
 * Cartella della libreria audio (la "libreria fisica").
 *
 * È la root entro cui l'API può servire un brano: `GET /api/tracks/:id/stream`
 * rifiuta i path fuori da qui (finding B-04 — prima non c'era nessun
 * controllo di contenimento sui path presi dal DB).
 *
 * @returns {string} path assoluto
 */
export function musicDir() {
  return resolveDirEnv("MUSIC_DIR", MUSIC_DIR_DEFAULT);
}

/**
 * Cartella delle cover.
 *
 * Root entro cui l'API può servire una cover (`GET /api/tracks/:id/cover`).
 *
 * @returns {string} path assoluto
 */
export function coversDir() {
  return resolveDirEnv("COVERS_DIR", COVERS_DIR_DEFAULT);
}

/**
 * Cartella del Pirate Day.
 * @returns {string} path assoluto
 */
export function pirateDayDir() {
  return resolveDirEnv("PIRATE_DAY_DIR", PIRATE_DAY_DIR_DEFAULT);
}

/**
 * Verifica se un path è dentro una directory.
 *
 * Non usa `startsWith`: "/private/audio/pirate-day2" NON è dentro
 * "/private/audio/pirate-day" (il prefisso di stringa è più corto ma
 * sufficiente a far scivolare un file estraneo nella cartella).
 * `path.relative` è l'unico confronto sicuro.
 *
 * @param {string} root directory radice
 * @param {string} candidate path da verificare
 * @returns {boolean}
 */
export function isPathInside(root, candidate) {
  if (!root || !candidate) return false;
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  if (rel === "") return true;
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}
