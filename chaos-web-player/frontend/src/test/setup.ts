// Chaos Radio — Setup dei test frontend (vitest)
//
// - `@testing-library/jest-dom`: matcher DOM (toBeInTheDocument, …).
// - `fetch` finto: le chiamate di rete non devono uscire dal test.
//   Ogni test che fa richieste reali li mocka con `vi.stubGlobal`.
//
// NB: `@testing-library/jest-dom` va importato QUI e non in ogni file:
// l'import è heavy e va fatto una volta sola.

import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Il worker del service worker non esiste in jsdom: `vite-plugin-pwa` e
// `lib/swUpdate.ts` lo cercano. Senza stub, i test che importano quei
// moduli falliscono con "navigator.serviceWorker is undefined".
if (typeof navigator !== "undefined" && !("serviceWorker" in navigator)) {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      addEventListener: () => {},
      removeEventListener: () => {},
      register: async () => ({ update: async () => {} }),
      controller: null,
    },
  });
}
