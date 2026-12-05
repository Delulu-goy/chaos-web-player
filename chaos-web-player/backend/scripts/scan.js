// Chaos Radio — Scanner della cartella audio
//
// Legge ricorsivamente tutti i *.mp3 sotto MUSIC_DIR, estrae i tag ID3
// (title/artist/year/genre/duration) + cover art embedded tramite
// `music-metadata`, e sincronizza la tabella `tracks` del DB:
//
//  - UPSERT per ogni MP3 trovato (idempotente: riesecuzioni successive
//    aggiornano tag aggiornati senza duplicare righe).
//  - DELETE per ogni track presente in DB ma non più su disco.
//  - DELETE + unlink della cover associata.
//  - Manutiene la playlist `show-list`: i `playlist_items` vengono
//    ricostruiti a ogni giro con i brani della libreria ESCLUSI quelli
//    sotto PIRATE_DAY_DIR (i brani del Pirate Day vivono solo nella
//    playlist dell'edizione, mai nella show list).
//  - Crea la notifica broadcast "nu mix in Show List" quando
//    entrano brani nuovi (una notifica per batch di scan). I brani del
//    Pirate Day sono esclusi: hanno la notifica dedicata.
//
// Uso:
//   node --experimental-strip-types scripts/scan.js
//   # in cron:
//   */5 * * * * cd /home/.../backend && node --experimental-strip-types scripts/scan.js >> logs/scan.log 2>&1
//
// Env vars (tutte opzionali, con default sensati):
//   MUSIC_DIR  - default: "<cwd>/private/audio"
//   COVERS_DIR - default: "<cwd>/private/covers"
//   PIRATE_DAY_DIR - default: "<cwd>/private/audio/pirate-day" (escluso dalla show list)
//   SCAN_BATCH_SIZE - default: 20 (file processati in parallelo per batch)
//
// Le credenziali DB sono lette da backend/.env (DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME).

import fs from "node:fs";
import path from "node:path";
import {
  loadEnv,
  optionalEnv,
  resolveDir,
  timestamp,
  ensureInside,
} from "./_shared.mjs";
import { makePrisma } from "./lib/prisma.mjs";
import { computeWaveform, serializeWaveform } from "./lib/waveform.mjs";
import { waveformFileFor, waveformsDir } from "../src/lib/waveformStore.js";
import { isPathInside, pirateDayDir } from "../src/lib/paths.js";
import { notifyNewTracks } from "../src/lib/notifications.js";
import { makeLogger, scanDirectory, walkMp3Tree } from "./lib/audioScan.mjs";
import { acquireLock } from "./lib/lock.mjs";
import { writeFileAtomic, fileUsable } from "./lib/atomicFile.mjs";

loadEnv();

const MUSIC_DIR = resolveDir(
  "MUSIC_DIR",
  path.resolve(process.cwd(), "private/audio"),
);
const COVERS_DIR = resolveDir(
  "COVERS_DIR",
  path.resolve(process.cwd(), "private/covers"),
);
const BATCH_SIZE = Math.max(
  1,
  parseInt(optionalEnv("SCAN_BATCH_SIZE", "20"), 10) || 20,
);
// La cartella del Pirate Day: sta dentro MUSIC_DIR (V1/V2 del piano).
// I brani che contiene non finiscono nella show list.
const PIRATE_DAY_DIR = pirateDayDir();

// Lock: impedisce che due giri del cron (ogni 5 minuti) si accavallino.
const LOCK_PATH = path.resolve(
  process.cwd(),
  optionalEnv("SCAN_LOCK_FILE", "tmp/scan.lock"),
);

const logger = makeLogger("scan");

const prisma = makePrisma();

/**
 * PIRATE_DAY_DIR deve stare dentro MUSIC_DIR (finding B-21).
 *
 * La regola è documentata ma non era verificata a runtime: con una env
 * sbagliata (per esempio un path assoluto di un'altra macchina) lo
 * scanner non vedeva i brani del Pirate Day tra i file della libreria e
 * li cancellava dal DB a ogni giro, con cascade su preferiti e playlist.
 *
 * Se la cartella non è dentro MUSIC_DIR lo scan ESCE senza toccare
 * niente: meglio non sincronizzare che cancellare la libreria.
 *
 * @returns {boolean} true se la configurazione è sana
 */
function checkPirateDayDir() {
  if (!isPathInside(MUSIC_DIR, PIRATE_DAY_DIR)) {
    logger.error(
      `PIRATE_DAY_DIR (${PIRATE_DAY_DIR}) NON è dentro MUSIC_DIR (${MUSIC_DIR}). ` +
        "Lo scan si ferma: senza questa garanzia i brani del Pirate Day verrebbero " +
        "cancellati dal DB a ogni giro.",
    );
    return false;
  }
  return true;
}

/**
 * Rimuove cover orfane (file cover-* in COVERS_DIR non più referenziati
 * da nessun track: .jpg e .png).
 * Best-effort: errori di unlink sono ignorati.
 */
async function cleanOrphanCovers(usedCoverSet) {
  let removed = 0;
  let entries;
  try {
    entries = fs.readdirSync(COVERS_DIR, { withFileTypes: true });
  } catch (err) {
    logger.warn(`⚠ non riesco a leggere COVERS_DIR: ${err.message}`);
    return 0;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.startsWith("cover-")) continue;
    const full = path.join(COVERS_DIR, entry.name);
    if (!usedCoverSet.has(full)) {
      try {
        fs.unlinkSync(full);
        removed++;
      } catch {
        /* best-effort */
      }
    }
  }
  return removed;
}

/**
 * Crea la notifica broadcast "nu mix in Show List".
 *
 * Una notifica per batch di scan: il testo elenca i brani entrati in
 * quel giro. Nessuna notifica se non è arrivato niente di nuovo (è il
 * caso normale: il cron gira ogni 5 minuti).
 *
 * I brani sotto PIRATE_DAY_DIR sono esclusi: finiscono solo nella
 * playlist dell'edizione e hanno già la notifica dedicata che crea
 * `pirate-day.js`.
 *
 * @param {string[]} audioFiles file .mp3 trovati nel walk
 * @param {Set<string>} knownFilePaths filePath già presenti in `tracks`
 *                               PRIMA della scansione
 */
async function notifyNewShowListTracks(audioFiles, knownFilePaths) {
  const candidates = audioFiles.filter((f) => !knownFilePaths.has(f));
  if (candidates.length === 0) return;

  // Verifica sul DB: i file con tag corrotti (o con upsert fallito) non
  // sono finiti in `tracks`, quindi non devono generare notifica.
  const rows = await prisma.track.findMany({
    where: { filePath: { in: candidates } },
    select: { id: true, title: true, artist: true, filePath: true },
  });

  const showTracks = rows.filter((t) => !isPathInside(PIRATE_DAY_DIR, t.filePath));
  if (showTracks.length === 0) return;

  const { notification, created } = await notifyNewTracks(prisma, showTracks);
  if (created) {
    logger.log(
      `notifica: ${showTracks.length} nu mix in show list (#${notification.id})`,
    );
  }
}

/**
 * Mantiene la playlist `show-list` (slug "show-list", kind SHOW).
 *
 * I `playlist_items` vengono ricostruiti da zero a ogni giro:
 *   - solo i brani trovati nella scansione di MUSIC_DIR;
 *   - ESCLUSI quelli sotto PIRATE_DAY_DIR (I1: la show list non contiene
 *     mai brani del pirate day);
 *   - ordinati per `addedAt desc`, come la libreria storica (l'UX della
 *     show list non cambia).
 *
 * L'esclusione usa `path.relative` (isPathInside), non un `startsWith`
 * grezzo: "/private/audio/pirate-day-2" non è dentro
 * "/private/audio/pirate-day".
 */
async function maintainShowList(scannedFiles) {
  const playlist = await prisma.playlist.upsert({
    where: { slug: "show-list" },
    create: {
      slug: "show-list",
      title: "Show List",
      kind: "SHOW",
    },
    update: {
      title: "Show List",
      kind: "SHOW",
    },
  });

  const tracks = await prisma.track.findMany({
    select: { id: true, filePath: true, addedAt: true },
    orderBy: { addedAt: "desc" },
  });

  const scanned = new Set(scannedFiles);
  const showTracks = tracks.filter(
    (t) =>
      scanned.has(t.filePath) && !isPathInside(PIRATE_DAY_DIR, t.filePath),
  );

  const operations = [
    prisma.playlistItem.deleteMany({ where: { playlistId: playlist.id } }),
  ];
  if (showTracks.length > 0) {
    operations.push(
      prisma.playlistItem.createMany({
        data: showTracks.map((t, index) => ({
          playlistId: playlist.id,
          trackId: t.id,
          position: index,
        })),
      }),
    );
  }
  await prisma.$transaction(operations);

  const excluded = tracks.length - showTracks.length;
  logger.log(
    `show-list: ${showTracks.length} brani (esclusi ${excluded} fuori show list)`,
  );
  return { total: showTracks.length };
}

async function main() {
  console.log(`[scan] start ${timestamp()}`);
  console.log(`[scan] MUSIC_DIR=${MUSIC_DIR}`);
  console.log(`[scan] COVERS_DIR=${COVERS_DIR}`);
  console.log(`[scan] PIRATE_DAY_DIR=${PIRATE_DAY_DIR}`);

  // ── 0. Lock: un giro per volta (finding B-24) ────────────────────────
  const lock = acquireLock(LOCK_PATH);
  if (!lock.ok) {
    console.log(`[scan] skip: ${lock.reason} (lock ${LOCK_PATH})`);
    return;
  }

  try {
    await run();
  } finally {
    lock.release();
  }
}

async function run() {
  if (!checkPirateDayDir()) {
    process.exitCode = 1;
    return;
  }

  if (!fs.existsSync(MUSIC_DIR)) {
    console.warn(`[scan] ⚠ MUSIC_DIR non esiste, creo cartella vuota`);
    fs.mkdirSync(MUSIC_DIR, { recursive: true });
  }

  // `walkMp3Tree` restituisce ANCHE le cartelle non leggibili: senza
  // quel dato un errore di I/O faceva sembrare "orfani" i brani di una
  // cartella e il cron li cancellava (finding B-19).
  const { files: audioFiles, failedDirs } = walkMp3Tree(MUSIC_DIR, logger);
  console.log(`[scan] trovati ${audioFiles.length} file .mp3`);
  if (failedDirs.length > 0) {
    logger.warn(
      `⚠ ${failedDirs.length} cartelle non leggibili: i brani dentro non verranno ` +
        "considerati orfani e NON verranno cancellati",
    );
  }

  // ── 0. Snapshot dei brani già in DB ────────────────────────────────
  // Serve a capire quali file sono NUOVI: `scanDirectory` fa un upsert e
  // conta anche gli aggiornamenti, quindi `upserted` non basta.
  const knownFilePaths = new Set(
    (await prisma.track.findMany({ select: { filePath: true } })).map(
      (t) => t.filePath,
    ),
  );

  // ── 1. Parse + UPSERT in batch ──────────────────────────────────────
  const { upserted, skipped } = await scanDirectory(prisma, {
    root: MUSIC_DIR,
    coversDir: COVERS_DIR,
    batchSize: BATCH_SIZE,
    logger,
    files: audioFiles,
  });
  console.log(`[scan] upserted=${upserted}, skipped=${skipped}`);

  // ── 2. DELETE tracks orfani (non più su disco) ──────────────────────
  const dbRows = await prisma.track.findMany({
    select: { id: true, filePath: true, coverPath: true },
  });
  const filesystemSet = new Set(audioFiles);
  const orphans = dbRows.filter((t) => !filesystemSet.has(t.filePath));
  let deletedTracks = 0;
  for (const orphan of orphans) {
    // CONTENIMENTO (finding B-19): se il file sta dentro una cartella
    // che non è riuscita a leggere, NON si cancella niente: la sua
    // assenza dalla lista è un problema di I/O, non una cancellazione.
    const inUnreadableDir = failedDirs.some((dir) =>
      isPathInside(dir, orphan.filePath),
    );
    if (inUnreadableDir) {
      logger.warn(
        `⚠ non cancello ${orphan.filePath}: cartella non leggibile (I/O)`,
      );
      continue;
    }

    try {
      await prisma.track.delete({ where: { id: orphan.id } });
      deletedTracks++;
      // Rimuovi cover associata se presente (verrà poi ri-pulita da cleanOrphanCovers)
      //
      // CONTENIMENTO (finding B-20): il path della cover viene dal DB,
      // non dai nomi dei file: senza `ensureInside` un path corrotto (o
      // iniettato a mano) faceva `unlink` su un file QUALSIASI del
      // server.
      if (orphan.coverPath && fs.existsSync(orphan.coverPath)) {
        try {
          const safeCover = ensureInside(COVERS_DIR, orphan.coverPath);
          fs.unlinkSync(safeCover);
        } catch (err) {
          logger.warn(
            `⚠ cover fuori da COVERS_DIR, non cancellata: ${orphan.coverPath}`,
          );
          void err;
        }
      }
    } catch (err) {
      console.warn(
        `[scan] ⚠ cannot delete orphan id=${orphan.id} (${orphan.filePath}): ${
          err.message ?? err
        }`,
      );
    }
  }
  if (deletedTracks > 0) {
    console.log(`[scan] rimosso ${deletedTracks} track orfani`);
  }

  // ── 3. Cleanup cover non più referenziate ──────────────────────────
  const remainingCovers = await prisma.track.findMany({
    select: { coverPath: true },
    where: { coverPath: { not: null } },
  });
  const usedCoverSet = new Set(remainingCovers.map((t) => t.coverPath));
  const removedCovers = await cleanOrphanCovers(usedCoverSet);
  if (removedCovers > 0) {
    console.log(`[scan] rimosso ${removedCovers} cover orfane`);
  }

  // ── 4. Mantenimento della playlist show-list ───────────────────────
  // Viene dopo la pulizia degli orfani: la show list non deve referenziare
  // brani già spariti dal disco.
  try {
    await maintainShowList(audioFiles);
  } catch (err) {
    console.warn(
      `[scan] ⚠ manutenzione show-list fallita (scan completato comunque): ${
        err.message ?? err
      }`,
    );
    process.exitCode = 1;
  }

  // ── 4b. Notifica: nu mix in show list ──────────────────────────────
  // Va DOPO la manutenzione della show list: la notifica deve riflettere
  // quello che è finito davvero in playlist. Un errore qui non deve mai
  // far fallire lo scan.
  try {
    await notifyNewShowListTracks(audioFiles, knownFilePaths);
  } catch (err) {
    console.warn(
      `[scan] ⚠ notifica nuovi brani fallita (scan completato comunque): ${
        err.message ?? err
      }`,
    );
  }

  // ── 5. Waveform dei brani (picchi per il player) ─────────────────────
  // Su Stellar non c'è ffmpeg: il decode usa mpg123-decoder (WASM).
  // Ricalcola SOLO i brani senza file waveform, quindi dopo il primo giro
  // non costa più nulla. Un errore qui non deve mai far fallire lo scan.
  try {
    await generateWaveforms();
  } catch (err) {
    console.warn(
      `[scan] ⚠ generazione waveform fallita (scan completato comunque): ${
        err.message ?? err
      }`,
    );
  }

  console.log(`[scan] ✓ done ${timestamp()}`);
}

/**
 * Calcola e salva la waveform dei brani che non ce l'hanno ancora.
 * Chiamata dallo scan: gira solo quando il file manca, quindi il costo è
 * una tantum per brano e non a ogni passaggio del cron.
 */
async function generateWaveforms() {
  fs.mkdirSync(waveformsDir(), { recursive: true });

  const tracks = await prisma.track.findMany({
    select: { id: true, filePath: true, title: true, artist: true },
    orderBy: { id: "asc" },
  });

  const pending = tracks.filter((t) => !fileUsable(waveformFileFor(t.id)));
  if (pending.length === 0) {
    console.log("[scan] waveform già presenti per tutti i brani");
    return;
  }

  console.log(`[scan] ${pending.length} brano/i senza waveform, calcolo...`);

  let ok = 0;
  let failed = 0;
  for (const track of pending) {
    try {
      const filePath = ensureInside(MUSIC_DIR, track.filePath);
      if (!fs.existsSync(filePath)) {
        throw new Error(`file non trovato: ${filePath}`);
      }
      const t0 = Date.now();
      const { peaks } = await computeWaveform(filePath);
      // Scrittura atomica: un file troncato non deve restare al posto
      // della waveform (finding B-26).
      writeFileAtomic(waveformFileFor(track.id), serializeWaveform(peaks));
      ok++;
      console.log(
        `[scan]   ✓ waveform ${track.title} (${Date.now() - t0} ms)`,
      );
    } catch (err) {
      failed++;
      console.warn(
        `[scan]   ⚠ waveform fallita per ${track.title}: ${err.message ?? err}`,
      );
    }
  }
  console.log(`[scan] waveform: ${ok} calcolate, ${failed} fallite`);
}

main()
  .catch((err) => {
    console.error(`[scan] FATAL`, err);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await prisma.$disconnect();
    } catch {
      /* already disconnected */
    }
  });
