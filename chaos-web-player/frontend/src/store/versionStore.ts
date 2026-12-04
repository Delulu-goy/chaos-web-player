// Chaos Radio — Version store (Zustand)
//
// Stato del confronto tra il contratto del SERVER e quello del BUNDLE.
// Il VersionGuard (components/VersionGuard.tsx) fa il polling di
// /api/version e scrive qui dentro; il resto dell'app legge da qui.

import { create } from "zustand";
import { relationOf, type VersionInfo } from "../lib/versionCheck";
import type { ContractRelation } from "../lib/contract";

interface VersionState {
  /** Come il contratto del server si confronta con quello del bundle. */
  relation: ContractRelation;
  /** Contratto dichiarato dal server (null se non ancora interrogato). */
  serverContract: number | null;
  /** SHA del commit in esecuzione sul server (null se non noto). */
  serverSha: string | null;
  /** Un reload è stato richiesto ma l'ascolto non consente ancora di interromperlo. */
  reloadPending: boolean;
  /** Ultimo controllo (timestamp ms). */
  lastCheckedAt: number | null;

  setInfo: (info: VersionInfo) => void;
  setRelation: (r: ContractRelation) => void;
  requestReload: () => void;
  clearReload: () => void;
}

export const useVersionStore = create<VersionState>()((set) => ({
  relation: "match",
  serverContract: null,
  serverSha: null,
  reloadPending: false,
  lastCheckedAt: null,

  setInfo: (info) =>
    set((s) => {
      const relation = relationOf(info);
      return {
        relation,
        serverContract: info.contract,
        serverSha: info.build?.sha ?? null,
        lastCheckedAt: Date.now(),
        // Il bundle è vecchio → serve un reload. Ma solo UNO per
        // contratto (guardia anti-loop in VersionGuard): qui si marca
        // solo la richiesta, la guardia decide se eseguirla.
        reloadPending: relation === "server-newer" ? true : s.reloadPending,
      };
    }),

  setRelation: (relation) => set({ relation }),

  requestReload: () => set({ reloadPending: true }),

  clearReload: () => set({ reloadPending: false }),
}));
