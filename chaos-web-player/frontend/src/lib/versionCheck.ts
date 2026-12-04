// Chaos Radio — Controllo del contratto col server
//
// Un solo endpoint, una sola richiesta ogni 60s: GET /api/version
// (pubblico, risposta minuscola).
//
// server-newer  → il MIO bundle è vecchio: il server ha un'API diversa.
//                 Va ricaricato il bundle nuovo.
// server-older  → il SERVER è vecchio: deploy in corso. Non si ricarica
//                 (riloaderemmo lo stesso bundle) → si avvisa e si riprova.

import { compareContracts, type ContractRelation } from "./contract";
import { API_BASE } from "./media";

export interface VersionInfo {
  contract: number;
  build: { sha: string | null; source: string };
  bootedAt: string;
  uptime: number;
}

/**
 * Chiede la versione al server.
 *
 * L'URL passa da `API_BASE` (non da "/api" hardcoded): se un giorno
 * `VITE_API_URL` punta a un backend diverso, il controllo deve seguire
 * la stessa base del resto dell'app — altrimenti il controllo del
 * contratto muore in silenzio (404) e lo skew non viene più visto.
 */
export async function fetchVersion(): Promise<VersionInfo> {
  const res = await fetch(`${API_BASE}/version`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`version check fallito (${res.status})`);

  const data = (await res.json()) as Partial<VersionInfo>;

  // Validazione: un payload malformato (proxy, backend vecchio che
  // risponde 200 con un'altra cosa, errore HTML mascherato) NON deve
  // diventare "server-older": quello stato mostra un banner fisso e
  // fa interrogare il server ogni 10s, per sempre. Meglio fallire:
  // il chiamante ignora l'errore e il banner non compare.
  if (typeof data?.contract !== "number" || !Number.isInteger(data.contract)) {
    throw new Error("version check: payload non valido");
  }

  return data as VersionInfo;
}

export function relationOf(info: VersionInfo): ContractRelation {
  return compareContracts(info.contract);
}
