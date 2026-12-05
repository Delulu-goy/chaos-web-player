// Chaos Radio — Lock per i cron
//
// I cron girano "ogni 5 minuti": se un giro dura più di 5 minuti (un
// MP3 lento, una cover da convertire, una waveform pesante) il giro
// successivo si avviccia. Senza lock i due giri:
//   - creano due notifiche "nu mix" per gli stessi brani;
//   - cancellano a vicenda le cover (l'uno pulisce la cover che l'altro
//     sta ancora usando);
//   - fanno churn sugli item della show list.
//
// Il lock è un file creato in modo ESCLUSIVO (`open` con flag "wx"): se
// esiste, il giro è già in corso.
//
// Se il processo che ha preso il lock muore (crash, kill), il lock
// resta sul disco: per questo si controlla anche che il PID dentro non
// sia più vivo e che il file non sia troppo vecchio.

import fs from "node:fs";
import path from "node:path";

/** Età massima di un lock prima di considerarlo "abbandonato". */
const DEFAULT_STALE_MS = 30 * 60 * 1000; // 30 minuti

/**
 * Il processo è ancora vivo?
 * @param {number} pid
 * @returns {boolean}
 */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM = il processo esiste ma non è di nostro → è vivo.
    return err.code === "EPERM";
  }
}

/**
 * Il lock è "vecchio" (processo morto o file troppo vecchio)?
 * @param {string} lockPath
 * @param {number} staleMs
 * @returns {boolean}
 */
function isStale(lockPath, staleMs) {
  let raw = "";
  try {
    raw = fs.readFileSync(lockPath, "utf8");
  } catch {
    return true; // non leggibile → considerato vecchio
  }
  const pid = parseInt(String(raw).split(":")[0] ?? "", 10);
  if (!pidAlive(pid)) return true;
  try {
    const stat = fs.statSync(lockPath);
    if (Date.now() - stat.mtimeMs > staleMs) return true;
  } catch {
    return true;
  }
  return false;
}

/**
 * Prende il lock. Se un altro giro è in corso → `ok: false`.
 *
 * @param {string} lockPath path del file di lock
 * @param {object} [opts]
 * @param {number} [opts.staleMs]
 * @returns {{ok: boolean, release: () => void, reason?: string}}
 */
export function acquireLock(lockPath, { staleMs = DEFAULT_STALE_MS } = {}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      fs.writeSync(fd, `${process.pid}:${new Date().toISOString()}`);
      fs.closeSync(fd);
      let released = false;
      return {
        ok: true,
        release() {
          if (released) return;
          released = true;
          try {
            fs.rmSync(lockPath, { force: true });
          } catch {
            /* best-effort */
          }
        },
      };
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      if (attempt === 0 && isStale(lockPath, staleMs)) {
        // Lock abbandonato: lo si rimuove e si riprova una volta.
        try {
          fs.rmSync(lockPath, { force: true });
        } catch {
          /* best-effort */
        }
        continue;
      }
      return {
        ok: false,
        release() {},
        reason: "un altro giro è già in corso",
      };
    }
  }

  return { ok: false, release() {}, reason: "lock non acquisibile" };
}
