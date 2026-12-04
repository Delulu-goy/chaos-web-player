// Chaos Radio — Contratto API + identità del build
//
// Il "dialetto" dell'API. Il backend implementa il dialetto `N`; un bundle
// costruito per il dialetto `M` funziona col server `N` solo se `M == N`
// (o se il client sa gestire `N > M`, che è esattamente ciò che fa il
// version guard lato frontend: vedi frontend/src/lib/contract.ts).
//
// Regola di bumping (vedi plans/skew-libreria-e-deploy.md, Fase 0.1):
// si alza il numero a ogni cambio dell'API che può rompere un client
// più vecchio (campo rinominato/rimosso, endpoint cambiato, semantica
// diversa). Un endpoint nuovo o un campo nuovo *opzionale* NON richiedono
// il bump: altrimenti ogni deploy farebbe ricaricare tutti gli utenti.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// chaos-web-player/contract.json: unica fonte di verità (frontend incluso).
const CONTRACT_FILE = path.resolve(__dirname, "../../../contract.json");
const FALLBACK_CONTRACT = 1;

/** Header esposto su OGNI risposta /api/* (inclusi 404 e 500). */
export const CONTRACT_HEADER = "X-Chaos-Contract";

function readApiContract() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONTRACT_FILE, "utf8"));
    const n = Number(raw?.apiContract);
    if (Number.isInteger(n) && n > 0) return n;
    console.warn("[contract] apiContract non valido in contract.json:", raw);
  } catch {
    console.warn(
      "[contract] contract.json non leggibile, uso il fallback",
      FALLBACK_CONTRACT,
    );
  }
  return FALLBACK_CONTRACT;
}

// Lettura SINCRONA e al boot: il valore non cambia mai a runtime, anche
// dopo un `git pull` che sostituisce `contract.json` su disco. È il
// comportamento voluto: il processo in esecuzione deve continuare a
// dichiarare il PROPRIO contratto, non quello appena sceso in disco.
export const API_CONTRACT = readApiContract();
