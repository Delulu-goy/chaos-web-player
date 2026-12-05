// Chaos Radio — Scrittura atomica dei file derivati
//
// Un file derivato (waveform, cover) scritto direttamente sul file
// finale può restare TRONCO se il processo muore a metà (timeout, kill
// del cron, spazio esaurito). E se il controllo "è già fatto" è un
// `existsSync`, un file troncato non viene MAI ricalcolato: il dato
// corrotto resta per sempre (finding B-26).
//
// La soluzione è la classica: si scrive su un file temporaneo nella
// STESSA directory e poi si rinomina. Su POSIX la rinomina è atomica:
// il file finale è sempre completo, mai a metà.

import fs from "node:fs";

/**
 * Scrive un file in modo atomico.
 *
 * @param {string} out percorso finale
 * @param {string|Buffer} content contenuto
 */
export function writeFileAtomic(out, content) {
  const tmp = `${out}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, out);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* best-effort */
    }
    throw err;
  }
}

/**
 * Il file esiste ed è UTILIZZABILE (non vuoto)?
 *
 * Sostituisce `existsSync`: un file di 0 byte è un file troncato, non
 * un file valido.
 *
 * @param {string} file
 * @returns {boolean}
 */
export function fileUsable(file) {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}
