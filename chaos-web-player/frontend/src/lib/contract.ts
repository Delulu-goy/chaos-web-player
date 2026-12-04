// Chaos Radio — Contratto API del bundle
//
// Numero baked al build time da chaos-web-player/contract.json (la stessa
// fonte del backend). Se il server dichiara un contratto diverso da
// questo, il bundle è vecchio (o il server lo è): lo skew si vede.
//
//   server > bundle → il MIO bundle è vecchio → va ricaricato
//   server < bundle → il SERVER è vecchio → deploy in corso

export const CLIENT_CONTRACT = __API_CONTRACT__;

/** Esito del confronto tra il contratto del server e quello del bundle. */
export type ContractRelation = "match" | "server-newer" | "server-older";

export function compareContracts(serverContract: number): ContractRelation {
  if (serverContract === CLIENT_CONTRACT) return "match";
  return serverContract > CLIENT_CONTRACT ? "server-newer" : "server-older";
}
