// Chaos Radio — Validazione degli URL esterni
//
// I link del curatore (Spotify, SoundCloud, …) arrivano dal SERVER
// (manifest del Pirate Day → `playlists.curatorLinks`). Sono dati
// decisi da chi prepara l'edizione: se uno di loro fosse
// `javascript:alert(1)`, il click lo eseguirebbe nel contesto della
// pagina (finding F-14).
//
// Regola: si accettano solo URL con schema `http:` o `https:` (e i
// path relativi interni, che non possono eseguire codice). Tutto il
// resto viene scartato: il link non viene renderizzato.

/** Schemi ammessi per un link esterno. */
const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * L'URL è sicuro da mettere in un `href`?
 *
 * @param value valore grezzo (dal server o dalla config)
 * @returns {string|null} l'URL se sicuro, altrimenti null
 */
export function safeExternalUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Path interno: nessuno schema → non può eseguire codice.
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;

  // Schema esplicito: deve essere http/https. Nota: `new URL` normalizza
  // "JAVASCRIPT:alert(1)" in "javascript:alert(1)", quindi il confronto
  // sul protocol normalizzato è affidabile.
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null;
  return trimmed;
}

/**
 * Come `safeExternalUrl` ma per un attributo `src` (avatar, cover).
 *
 * Stesse regole: niente `javascript:` (in `img src` non esegue, ma la
 * lista è unita per non avere due criteri diversi).
 */
export function safeImageSrc(value: unknown): string | null {
  return safeExternalUrl(value);
}
