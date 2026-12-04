/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/**
 * Contratto API con cui è stato costruito questo bundle.
 *
 * Il valore è BAKED al build time da `chaos-web-player/contract.json`
 * (la stessa fonte del backend) via la `define` di vite.config.ts.
 */
declare const __API_CONTRACT__: number;
