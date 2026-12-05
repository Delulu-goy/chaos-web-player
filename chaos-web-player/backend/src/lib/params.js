// Chaos Radio — Validazione dei parametri di richiesta
//
// `parseInt("12abc")` restituisce 12: un id parziale diventava un id
// valido e la rotta rispondeva 200 su una richiesta malformata (finding
// B-09). Qui i parametri sono accettati solo se sono INTERI COMPLETI.
//
// I limiti sono centralizzati perché le rotte devono clampingare uguale:
// `page`/`limit` non possono becoming unbounded (il client può chiedere
// 10^9 elementi e far Explodere la query).

/** Limite massimo di `limit` per le paginazioni. */
export const MAX_PAGE_LIMIT = 100;

/** Limite massimo di `page` (oltre, la paginazione non ha più senso). */
export const MAX_PAGE_NUMBER = 100_000;

/**
 * Parsing STRICT di un id numerico.
 *
 * Accetta solo stringhe intere (con segno opzionale). `"12abc"`, `"1.5"`,
 * `"1e3"`, `""` → null (= errore di validazione).
 *
 * @param {unknown} raw
 * @returns {number|null} l'id, o null se non è un intero valido
 */
export function parseIdParam(raw) {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) ? raw : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * Parsing di `page` (indice 0-based) con clamping.
 *
 * @param {unknown} raw
 * @param {number} [fallback]
 * @returns {number} page nel range [0, MAX_PAGE_NUMBER]
 */
export function parsePageParam(raw, fallback = 0) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = parseIdParam(raw);
  if (n === null || n < 0) return 0;
  return Math.min(n, MAX_PAGE_NUMBER);
}

/**
 * Parsing di `limit` con clamping.
 *
 * @param {unknown} raw
 * @param {number} fallback
 * @returns {number} limit nel range [1, MAX_PAGE_LIMIT]
 */
export function parseLimitParam(raw, fallback = 20) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = parseIdParam(raw);
  if (n === null || n < 1) return fallback;
  return Math.min(n, MAX_PAGE_LIMIT);
}
