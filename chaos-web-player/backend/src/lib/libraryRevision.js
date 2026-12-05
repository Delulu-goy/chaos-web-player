// Chaos Radio — Token di revisione della libreria
//
// Hash del CONTENUTO semantico della libreria (non dei timestamp):
//   - tracks: id, title, artist, year, genres, durationSeconds, coverPath, addedAt
//   - playlist_items: playlistId, trackId, position
//   - playlists: id, slug, kind, startsAt, endsAt
//
// Perché non `MAX(added_at)`: `upsertTrack` in scripts/lib/audioScan.mjs
// aggiorna title/artist/year/genres/durationSeconds/coverPath ma NON
// `addedAt` → un token basato sui timestamp non vedrebbe le modifiche ai
// metadati, e la coda continuerebbe a mostrare il titolo vecchio.
//
// `genres` conta come gli altri metadati: il player lo mostra
// (PlayerPage.tsx) e `upsertTrack` lo aggiorna, quindi un cambio di
// genere deve cambiare il token — altrimenti la coda mostrerebbe il
// genere vecchio.
//
// I row-id di playlist_items NON contano: `scan.js` ricostruisce da zero
// gli item della show list a ogni giro, quindi gli id cambiano anche
// quando il contenuto è identico. Si usa la terna
// (playlistId, trackId, position).
//
// Il token NON può usare "la libreria" come proxy della show list: la
// libreria (/tracks) include i brani pirate day, la show list no
// (invariante I1). Le due liste restano distinte.

import crypto from "node:crypto";
import prisma from "../db.js";

/**
 * Chiave stabile per il campo `genres` (JSON).
 *
 * Di norma è un array di stringhe; per robustezza si gestiscono anche
 * gli altri valori che il DB potrebbe contenere.
 */
function genresKey(genres) {
  if (Array.isArray(genres)) return genres.join("|");
  if (genres === null || genres === undefined) return "";
  return String(genres);
}

/**
 * Chiave stabile per un campo JSON (`curatorLinks`).
 *
 * Ordine delle chiavi NON garantito da JSON.stringify → si ordina, altrimenti
 * due playlist identiche con le chiavi in ordine diverso darebbero token
 * diversi (flapping: il client rifarebbe il refetch ogni 60 s).
 */
function jsonKey(value) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value);
  try {
    return JSON.stringify(value, Object.keys(value).sort());
  } catch {
    return String(value);
  }
}

// Cache in-process di 30s: il polling è per-client (60s), ma la libreria
// è globale. Senza cache, N utenti connessi = N query di hashing ogni
// 60s. Con la cache UNA query ogni 30s indipendentemente dal numero di
// client. Il ritardo massimo di rilevamento è 30s.
//
// Il costo è O(libreria): per una radio (centinaia di brani) è
// trascurabile. Se in futuro crescesse a decine di migliaia di brani,
// sostituire l'hash con una query BIT_XOR(CRC32(...)) in $queryRaw
// (MySQL/MariaDB) — non ottimizzare ora.
const CACHE_TTL_MS = 30_000;

let cached = { value: null, at: 0 };

/**
 * Token di revisione della libreria.
 *
 * @param {object} [client] client Prisma (default: il singleton di src/db.js).
 *   Il parametro esiste per rendere la funzione testabile senza DB.
 * @returns {Promise<string>} hash esadecimale di 32 caratteri
 */
export async function libraryRevision(client = prisma) {
  const now = Date.now();
  if (cached.value && now - cached.at < CACHE_TTL_MS) return cached.value;

  const [tracks, items, playlists] = await Promise.all([
    client.track.findMany({
      select: {
        id: true,
        title: true,
        artist: true,
        year: true,
        genres: true,
        durationSeconds: true,
        coverPath: true,
        filePath: true,
        addedAt: true,
      },
      orderBy: { id: "asc" },
    }),
    client.playlistItem.findMany({
      select: { playlistId: true, trackId: true, position: true },
      // `trackId` come spareggio: due item con la STESSA position
      // (edit manuale in DB) hanno un ordine non garantito da SQL →
      // il token potrebbe cambiare a parità di dati ("flapping") e il
      // client rifarebbe il refetch ogni 60s per sempre. Con lo
      // spareggio l'ordine è deterministico per costruzione.
      orderBy: [
        { playlistId: "asc" },
        { position: "asc" },
        { trackId: "asc" },
      ],
    }),
    client.playlist.findMany({
      select: {
        id: true,
        slug: true,
        kind: true,
        title: true,
        curatorName: true,
        curatorRole: true,
        curatorAvatar: true,
        curatorLinks: true,
        description: true,
        startsAt: true,
        endsAt: true,
      },
      orderBy: { id: "asc" },
    }),
  ]);

  const h = crypto.createHash("sha256");
  for (const t of tracks) {
    h.update(
      `T${t.id}|${t.title}|${t.artist}|${t.year ?? ""}|${genresKey(t.genres)}|${t.durationSeconds ?? ""}|${t.coverPath ?? ""}|${t.filePath ?? ""}|${t.addedAt.toISOString()}\n`,
    );
  }
  for (const i of items) {
    h.update(`I${i.playlistId}|${i.trackId}|${i.position}\n`);
  }
  for (const p of playlists) {
    h.update(
      `P${p.id}|${p.slug}|${p.kind}|${p.title ?? ""}|${p.curatorName ?? ""}|${p.curatorRole ?? ""}|${p.curatorAvatar ?? ""}|${jsonKey(p.curatorLinks)}|${p.description ?? ""}|${p.startsAt?.toISOString() ?? ""}|${p.endsAt?.toISOString() ?? ""}\n`,
    );
  }
  const value = h.digest("hex").slice(0, 32);

  cached = { value, at: now };
  return value;
}

/**
 * Svuota la cache in-process del token.
 *
 * Serve ai test (che chiamano `libraryRevision` con client diversi e
 * devono vedere il token ricalcolato) e non ha altri callers.
 */
export function resetLibraryRevisionCache() {
  cached = { value: null, at: 0 };
}
