// Chaos Radio — Protezione di GET /api/debug
//
// Decisione D3 del piano di debug pre-lancio: la rotta `/api/debug`
// espone host/utente/nome del DB, cwd, PID, strumenti di sistema e la
// lunghezza del JWT_SECRET. Non può restare pubblica.
//
// Regole:
//  - `DEBUG_KEY` non impostata → la rotta NON ESISTE (404). Fail-closed:
//    un deploy che dimentica la chiave non lascia un endpoint aperto.
//  - la chiave viaggia nell'header `X-Debug-Key`.
//  - il confronto è a tempo costante (`timingSafeEqual`): senza, un
//    attaccante potrebbe ricostruire la chiave byte per byte misurando
//    le risposte.
//
// La chiave NON va nel pannello cPanel come valore leggibile da tutti i
// task: va nel file `.env` dell'application root (o nelle env var del
// pannello, se il pannello le protegge).

import crypto from "node:crypto";

/** Header che trasporta la chiave. */
export const DEBUG_KEY_HEADER = "x-debug-key";

/**
 * @returns {string|null} la chiave configurata, o null se assente
 */
export function debugKey() {
  const raw = process.env.DEBUG_KEY;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Confronto a tempo costante fra due stringhe.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function safeEqual(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  // `timingSafeEqual` pretende la stessa lunghezza: se differiscono
  // l'uguaglianza è già falsa, e non serve confrontare byte per byte.
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * La richiesta è autorizzata a vedere `/api/debug`?
 *
 * @param {string|undefined|null} provided valore dell'header X-Debug-Key
 * @returns {boolean}
 */
export function debugKeyOk(provided) {
  const expected = debugKey();
  // Nessuna chiave configurata → la rotta non esiste.
  if (!expected) return false;
  if (typeof provided !== "string" || provided.length === 0) return false;
  return safeEqual(provided, expected);
}
