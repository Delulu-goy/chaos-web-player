// Chaos Radio — Logica dello shuffle
//
// Funzioni PURE (nessuno stato, nessun DOM): il playerStore le usa per
// costruire la coda mescolata e per tornare all'ordine naturale.
//
// Regola di fondo: lo shuffle è una PERMUTAZIONE dei brani già in coda,
// non un mix di liste. La coda resta quindi sempre "show list XOR pirate
// day" (invariante I5): mescolare non può mai unire i due cataloghi.

import type { QueueSource, Track } from "../types/api";

/**
 * Fisher-Yates: permutazione uniforme dell'array.
 * Non muta l'input (ritorna una copia).
 */
export function shuffleArray<T>(items: readonly T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/**
 * Stessa coda = stessi brani nello stesso ordine.
 *
 * Serve a distinguere "salto a un brano della coda corrente" (lo shuffle
 * resta attivo) da "coda nuova" (lo shuffle si spegne).
 */
export function sameOrder(a: readonly Track[], b: readonly Track[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id) return false;
  }
  return true;
}

/**
 * Brani del Pirate Day rimasti in una coda "show list".
 *
 * I brani del Pirate Day non sono preferitabili: il backend li espone con
 * `favoriteable: false` (invariante I3). Nella show list non devono
 * comparire (invariante I1): se qualcuno è rimasto indietro (coda
 * persistita da una versione vecchia, bug lato server) lo scartiamo prima
 * di mescolare.
 *
 * `favoriteable === undefined` (backend vecchio) → preferitabile → tenuto.
 */
export function stripPirateDayTracks(queue: readonly Track[]): Track[] {
  return queue.filter((t) => t.favoriteable !== false);
}

export interface ShuffleResult {
  /** La coda mescolata. */
  queue: Track[];
  /** Indice del brano in riproduzione nella nuova coda. */
  queueIndex: number;
  /** Ordine naturale della coda (id dei brani), per poterla ripristinare. */
  baseOrder: number[];
}

/**
 * Costruisce la coda mescolata.
 *
 * - il brano in riproduzione resta in testa (la riproduzione NON si
 *   interrompe e `progress` non viene toccato);
 * - gli altri brani vengono mescolati (Fisher-Yates);
 * - in coda "show list" i brani del Pirate Day vengono scartati.
 */
export function buildShuffledQueue(
  queue: readonly Track[],
  current: Track | null,
  source: QueueSource,
): ShuffleResult {
  const base = source === "show-list" ? stripPirateDayTracks(queue) : queue.slice();
  const baseOrder = base.map((t) => t.id);

  const currentIdx = current ? base.findIndex((t) => t.id === current.id) : -1;
  const rest = base.filter((_, i) => i !== currentIdx);
  const shuffled = shuffleArray(rest);
  const nextQueue = currentIdx >= 0 ? [base[currentIdx], ...shuffled] : shuffled;

  return { queue: nextQueue, queueIndex: 0, baseOrder };
}

/**
 * Ricostruisce l'ordine naturale della coda dopo aver spento lo shuffle.
 *
 * I brani sono cercati per id: quelli nel frattempo spariti vengono
 * saltati, quelli arrivati dopo (non presenti nell'ordine salvato) restano
 * in coda.
 */
export function buildRestoredQueue(
  queue: readonly Track[],
  baseOrder: readonly number[],
  current: Track | null,
): { queue: Track[]; queueIndex: number } {
  const byId = new Map<number, Track>();
  for (const t of queue) byId.set(t.id, t);

  const restored: Track[] = [];
  const used = new Set<number>();
  for (const id of baseOrder) {
    const t = byId.get(id);
    if (!t) continue;
    restored.push(t);
    used.add(id);
  }
  for (const t of queue) {
    if (!used.has(t.id)) restored.push(t);
  }

  const idx = current ? restored.findIndex((t) => t.id === current.id) : -1;
  return { queue: restored, queueIndex: idx >= 0 ? idx : 0 };
}
