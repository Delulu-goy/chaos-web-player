// Chaos Radio — Riconciliazione della coda con la libreria
//
// La coda è una COPIA locale dei brani (persistita in localStorage).
// Quando la libreria cambia, la copia va riallineata per id:
//
//  - brano sparito dal server  → esce dalla coda
//  - brano ancora presente     → metadati aggiornati (title/artist/duration)
//  - brano nuovo               → entra in coda (in coda alla show list)
//  - il brano in riproduzione non viene MAI cambiato: se esiste ancora
//    resta il brano in play (stesso id, metadati freschi); se è sparito
//    si avanza al successivo valido.
//
// La provenienza della coda non cambia mai (I5): show list XOR pirate day.
// La riconciliazione opera solo sulla sorgente corrente.
//
// Funzione PURA (nessuno store, nessun DOM): testabile da sola, in linea
// con lib/shuffle.ts che già contiene funzioni pure di coda.

import type { QueueSource, Track } from "../types/api";

export interface ReconcileInput {
  /** Coda corrente (copie locali). */
  queue: Track[];
  /** Indice del brano in play dentro `queue` (-1 se nessuno). */
  queueIndex: number;
  /** Brano in play (può non essere in `queue` se la coda è vuota). */
  currentTrack: Track | null;
  /** Provenienza della coda: decide quale lista server è la fonte di verità. */
  source: QueueSource;
  /** Brani della show list aggiornati (server). */
  showList: Track[];
  /** Brani dell'edizione Pirate Day attiva (server), null se non c'è. */
  pirateDay: Track[] | null;
}

export interface ReconcileResult {
  queue: Track[];
  queueIndex: number;
  currentTrack: Track | null;
  /** Il brano in play è sparito → il player deve avanzare. */
  currentTrackMissing: boolean;
  /** Quanti brani sono entrati/usciti (per log e toast). */
  added: number;
  removed: number;
}

/**
 * Metadati che vengono aggiornati dalla copia server.
 *
 * Solo i campi "di contenuto": il path del file e l'`addedAt` del server
 * non hanno senso in una coda client (e `favoriteable` viene ricalcolato
 * dal server perché dipende dall'edizione Pirate Day attiva).
 */
function withFreshMeta(local: Track, server: Track): Track {
  return {
    ...local,
    title: server.title,
    artist: server.artist,
    year: server.year,
    genres: server.genres,
    durationSeconds: server.durationSeconds,
    coverMime: server.coverMime,
    favoriteable: server.favoriteable,
  };
}

/**
 * Riconcilia la coda con la lista server della sorgente corrente.
 *
 * La funzione NON modifica lo store: restituisce il nuovo stato e lascia
 * a chi chiama (playerStore.reconcileQueue) la decisione su cosa
 * applicare.
 */
export function reconcileQueue(input: ReconcileInput): ReconcileResult {
  const { queue, queueIndex, currentTrack, source, showList, pirateDay } = input;

  // 1. Sorgente: una sola lista per volta, in base alla provenienza.
  const sourceTracks = source === "pirate-day" ? (pirateDay ?? []) : showList;
  const byId = new Map<number, Track>();
  for (const t of sourceTracks) byId.set(t.id, t);

  // 2. Sopravvissuti: dalla coda corrente tiene i brani presenti nella
  //    sorgente, con i metadati aggiornati dalla copia server.
  //    I brani della coda che NON sono nella sorgente (es. un brano uscito
  //    dalla show list ma ancora su disco) escono: la coda deve riflettere
  //    la lista del server, non un mix.
  //
  //    L'ORDINE è quello locale, non quello del server: se l'admin
  //    riordina la show list, la coda dell'utente NON viene rimessa in
  //    fila (ci sta ascoltando: rimescolargli sotto i piedi è sgradito).
  //    Per lo stesso motivo i brani nuovi vanno in fondo.
  const survivors: Track[] = [];
  const keptIds = new Set<number>();
  let removed = 0;

  for (const local of queue) {
    const server = byId.get(local.id);
    if (!server) {
      removed++;
      continue;
    }
    keptIds.add(local.id);
    survivors.push(withFreshMeta(local, server));
  }

  // 3. Nuovi: i brani della sorgente assenti dalla coda → append.
  //    In coda alla lista, per non spostare quelli già in coda.
  const added: Track[] = [];
  for (const server of sourceTracks) {
    if (keptIds.has(server.id)) continue;
    keptIds.add(server.id);
    added.push(server);
  }
  const nextQueue = [...survivors, ...added];

  // 4. Brano in play.
  //
  // `currentTrack` è l'autorità; `queueIndex` è la posizione dello stesso
  // brano nella coda (i due sono sempre coerenti nello store) e serve
  // come riserva se il brano in play non fosse disponibile.
  const currentId =
    currentTrack?.id ??
    (queueIndex >= 0 ? queue[queueIndex]?.id ?? null : null);
  let nextIndex = currentId === null ? -1 : nextQueue.findIndex((t) => t.id === currentId);
  let nextCurrent = currentId === null ? null : (nextQueue[nextIndex] ?? null);
  let currentTrackMissing = false;

  if (currentId !== null) {
    if (nextCurrent) {
      // Esiste ancora → resta il brano in play, con metadati freschi.
      nextIndex = nextQueue.findIndex((t) => t.id === currentId);
      nextCurrent = nextQueue[nextIndex];
    } else {
      // Sparito → il player deve avanzare al successivo valido.
      currentTrackMissing = true;
      nextIndex = nextQueue.length > 0 ? 0 : -1;
      nextCurrent = nextQueue[0] ?? null;
    }
  }

  return {
    queue: nextQueue,
    queueIndex: nextIndex,
    currentTrack: nextCurrent,
    currentTrackMissing,
    added: added.length,
    removed,
  };
}
