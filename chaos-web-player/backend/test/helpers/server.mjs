// Chaos Radio — Avvio dell'app Express per i test di integrazione
//
// L'app viene costruita con `createApp()` (nessun listener) e montata su
// una porta effettiva: i test parlano con lei via HTTP reale, quindi
// middleware, cookie, status e body sono quelli di produzione.

import { createApp } from "../../src/app.js";

/**
 * Avvia l'app su una porta libera.
 * @returns {Promise<{baseUrl: string, close: () => Promise<void>}>}
 */
export async function startServer() {
  const app = createApp();
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
    s.on("error", reject);
  });
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}
