import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Config DEDICATA ai test (non eredita da vite.config.ts): il plugin
// PWA e il service worker non hanno senso in un test e rallenterebbero
// (o romperebbero) la suite.
//
// `__API_CONTRACT__` è definito anche qui, con la stessa sorgente del
// bundle (chaos-web-player/contract.json): i moduli che lo importano
// devono poterlo fare anche sotto test.
function readApiContract(): number {
  try {
    const raw = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../contract.json", import.meta.url)),
        "utf8",
      ),
    ) as { apiContract?: number };
    const n = Number(raw?.apiContract);
    if (Number.isInteger(n) && n > 0) return n;
  } catch {
    // fallback 1: stessa logica del backend
  }
  return 1;
}

export default defineConfig({
  plugins: [react()],
  define: { __API_CONTRACT__: JSON.stringify(readApiContract()) },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // I test girano su file .tsx: senza questo, Vite non trasforma i
    // file in /mnt/c (WSL) o su Windows con path con spazi.
    css: false,
    restoreMocks: true,
  },
});
