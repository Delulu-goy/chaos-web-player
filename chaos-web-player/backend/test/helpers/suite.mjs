// Chaos Radio — Setup condiviso dei test di integrazione
//
// Ogni file di test gira in un processo separato (`node --test`): qui si
// centralizza l'avvio dell'app e la disponibilità del DB.

import { startServer } from "./server.mjs";
import { dbAvailable, dbUnavailableReason, closePrisma } from "./db.mjs";
import { makeJar, http } from "./http.mjs";

/**
 * Avvia l'app di test.
 * @returns {Promise<{baseUrl: string, skip: string|null, close: () => Promise<void>}>}
 */
export async function setupSuite() {
  const server = await startServer();
  const ok = await dbAvailable();
  return {
    baseUrl: server.baseUrl,
    // Se il DB non c'è i test di integrazione vengono saltati: la suite
    // unit resta verde e il motivo è stampato.
    skip: ok ? null : `DB non disponibile: ${dbUnavailableReason()}`,
    close: async () => {
      await server.close();
      await closePrisma();
    },
  };
}

/**
 * Registra un utente e restituisce la sessione (cookie jar).
 *
 * Se l'email esiste già (test ripetuti sullo stesso DB) si fa LOGIN:
 * l'obiettivo è avere una sessione, non testare la registrazione.
 *
 * @param {string} baseUrl
 * @param {object} [opts]
 * @returns {Promise<{jar: object, user: object, password: string, email: string}>}
 */
export async function registerAndLogin(baseUrl, opts = {}) {
  const jar = makeJar();
  const password = opts.password ?? "Password123!";
  const email = opts.email ?? `it-${Date.now()}-${Math.floor(Math.random() * 1e6)}@test.chaos`;
  let res = await http(baseUrl, "POST", "/api/auth/register", {
    jar,
    body: { email, password, displayName: opts.displayName ?? "Tester" },
  });
  if (res.status === 409) {
    // Utente già presente: login.
    res = await http(baseUrl, "POST", "/api/auth/login", { jar, body: { email, password } });
  }
  if (res.status !== 201 && res.status !== 200) {
    throw new Error(`registrazione/login fallita: ${res.status} ${res.text}`);
  }
  return { jar, user: res.json.user, password, email };
}

export { makeJar, http };
