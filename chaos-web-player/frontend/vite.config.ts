import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// ── Contratto API ────────────────────────────────────────────────────
//
// La stessa fonte del backend (chaos-web-player/contract.json): il
// numero viene BAKED nel bundle. Il frontend lo confronta con quello
// dichiarato dal server (GET /api/version) per capire chi dei due è
// vecchio:
//
//   server > bundle → il MIO bundle è vecchio → aggiornamento + reload
//   server < bundle → il SERVER è vecchio → "aggiornamento in corso"
//
// Se il file non esiste o è malformato si usa il fallback 1 (lo stesso
// del backend): meglio un contratto sbagliato che un bundle che non
// parte. Stessa logica di backend/src/lib/contract.js.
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
    console.warn("[contract] apiContract non valido in contract.json:", raw);
  } catch (err) {
    console.warn(
      "[contract] contract.json non leggibile, uso il fallback 1:",
      err instanceof Error ? err.message : err,
    );
  }
  return 1;
}

const apiContract = readApiContract();

// https://vite.dev/config/
export default defineConfig({
  // Il contratto API è un costante: il bundle dice sempre con quale
  // "dialetto" dell'API è stato costruito.
  define: { __API_CONTRACT__: JSON.stringify(apiContract) },
  plugins: [
    react(),
    VitePWA({
      // "prompt" invece di "autoUpdate": con autoUpdate il plugin mette
      // skipWaiting + clientsClaim nel service worker e lo rimpiazza in
      // silenzio sulla sessione aperta → la pagina continua a girare il
      // bundle VECCHIO per sempre (è il caso peggiore: l'utente non
      // riceve mai le correzioni). Con "prompt" il nuovo SW resta in
      // stato "waiting" finché l'app non lo attiva esplicitamente
      // (vedi src/lib/swUpdate.ts e src/components/VersionGuard.tsx).
      registerType: "prompt",
      // Registriamo noi il service worker (con useRegisterSW): il
      // plugin non deve iniettare anche registerSW.js, altrimenti
      // avremmo una doppia registrazione.
      injectRegister: null,
      // In dev il service worker è disabilitato per non rompere HMR
      devOptions: { enabled: false },
      includeAssets: ["favicon.svg", "icon.svg", "icon-192.png", "icon-512.png", "chaos-logo.png"],
      manifest: {
        name: "Chaos Radio",
        short_name: "Chaos",
        description: "Web player Chaos Radio",
        theme_color: "#FF5A1F",
        // #141516 = chaos.surface: splash coerente con il fondo dell'app.
        background_color: "#141516",
        display: "standalone",
        orientation: "portrait",
        start_url: "/player",
        scope: "/",
        icons: [
          {
            src: "/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // Precache solo l'app shell, no API responses (sono auth-gated e cambiano)
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
        // Runtime caching disattivato per le API: usiamo il browser standard
        runtimeCaching: [],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  server: {
    port: 5173,
    host: true, // accessibile da LAN
    // Proxy per /api/* verso il backend Express (3001)
    proxy: {
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: false,
        secure: false,
      },
    },
  },
  preview: {
    port: 5173,
  },
});
