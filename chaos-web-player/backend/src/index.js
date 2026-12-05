// Chaos Radio — Express entry point
//
// Le env var sono fornite da cPanel Application Manager (process.env).
// In locale (.env) si possono caricare con `node --env-file=.env ...`.
//
// L'app è costruita in `app.js` (nessun listener): qui c'è solo
// l'avvio. La separazione serve ai test di integrazione, che montano
// l'app su una porta effettiva senza passare da questo file.
//
// MARKER per verificare che Passenger abbia ricaricato il file
// (stampato DOPO gli import, per evitare falsi "non ho ricaricato" se un
// import sincrono fallisce prima del log)
import { createApp, tools } from "./app.js";
import { bootSha } from "./lib/deployInfo.js";
import { API_CONTRACT } from "./lib/contract.js";

const PORT = parseInt(process.env.PORT ?? "3001", 10);

console.log("[chaos-radio] Boot v2026-10-12-FINAL-FIX pid=" + process.pid + " node=" + process.version);

// Diagnostica host: calcolata UNA volta al boot (lancia dei processi, non
// deve farlo a ogni richiesta). Serve a capire quali strumenti di sistema
// sono disponibili su Stellar, per esempio ffmpeg per il calcolo delle
// waveform lato server.
console.log("[chaos-radio] tools: " + JSON.stringify(tools));

console.log(
  "[chaos-radio] contract=" + API_CONTRACT + " bootSha=" + (bootSha.sha ?? "null") + " (" + bootSha.source + ")",
);

const app = createApp();

app.listen(PORT, () => {
  console.log(`[chaos-radio] backend in ascolto su http://localhost:${PORT}`);
  console.log(`[chaos-radio] ambiente: ${process.env.NODE_ENV ?? "development"}`);
});
