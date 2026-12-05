// Chaos Radio — Libreria di scansione audio (condivisa da scan.js e pirate-day.js)
//
// È il cuore di `scan.js` estratto in una libreria: `scan.js` scansiona
// tutta la libreria (MUSIC_DIR), `pirate-day.js` scansiona i brani di una
// singola edizione (i file elencati nel manifest). Usando lo STESSO
// codice, cover e waveform sono identiche a prima e non c'è duplicazione.
//
// API pubblicata:
//   makeLogger(prefix)                             → logger "[prefix] ..."
//   coverPathFor(audioPath, coversDir, ext?)       → path della cover
//   writeCover(meta, audioPath, coversDir, logger) → path cover o null
//   scanOne(filePath, opts)                        → dati per l'upsert | null
//   upsertTrack(prisma, data)                      → riga `tracks`
//   walkMp3Tree(root, logger)                      → { files, failedDirs }
//   walkMp3(root, logger)                          → lista di file .mp3
//   scanDirectory(prisma, opts)                    → { upserted, skipped, files }

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { parseFile } from "music-metadata";
import { execFileSync } from "node:child_process";
import { ensureInside } from "../_shared.mjs";

/** Formati di cover gestiti (ricavati dai magic byte, non dal nome). */
const FORMAT_JPEG = "jpeg";
const FORMAT_PNG = "png";

/**
 * Timeout della conversione PNG→JPEG (ms).
 *
 * Senza timeout un convertitore impiantato bloccherebbe il cron per
 * sempre, e i giri successivi si accavallerebbero.
 */
const CONVERT_TIMEOUT_MS = 20_000;

/**
 * Convertitore PNG→JPEG disponibile su questo host.
 *
 * `undefined` = non ancora cercato, `false` = non disponibile, altrimenti
 * il nome del binario ("magick" per ImageMagick 7, "convert" per la 6).
 *
 * La ricerca avviene UNA volta sola: ImageMagick non è installato di
 * serie su Stellar, e senza questa cache ogni brano con cover PNG
 * rilancierebbe un processo (e riempierebbe il log) a ogni giro di scan.
 */
let converterBin = undefined;

function findConverter() {
  if (converterBin !== undefined) return converterBin;
  converterBin = false;
  for (const bin of ["magick", "convert"]) {
    try {
      execFileSync(bin, ["-version"], {
        timeout: 5000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      converterBin = bin;
      break;
    } catch {
      // questo binario non c'è (o non gira): si prova il prossimo
    }
  }
  return converterBin;
}

/**
 * Formato dell'immagine dai magic byte.
 * JPEG → FF D8 FF — PNG → 89 50 4E 47 ("\x89PNG").
 */
function sniffFormat(buf) {
  if (buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return FORMAT_JPEG;
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return FORMAT_PNG;
  }
  return null;
}

/**
 * Scrive la cover solo se il contenuto è cambiato.
 *
 * Il cron gira ogni 5 minuti: senza questo confronto OGNI cover veniva
 * riscritta a ogni giro (centinaia di scritture inutili e mtime cambiato
 * di continuo). Il file già presente è in page cache, quindi il confronto
 * è molto più economico di una riscrittura.
 */
function writeCoverFile(targetPath, buf, coversDir) {
  ensureInside(coversDir, targetPath);
  try {
    const current = fs.readFileSync(targetPath);
    if (current.length === buf.length && current.equals(buf)) return targetPath;
  } catch {
    // il file non esiste (o non è leggibile): si scrive
  }
  fs.writeFileSync(targetPath, buf);
  return targetPath;
}

/**
 * PNG → JPEG, se sull'host c'è un convertitore.
 *
 * Torna il Buffer JPEG, oppure null (niente convertitore, o conversione
 * fallita): in quel caso il PNG viene salvato così com'è e servito come
 * image/png — la cover compare comunque, solo più pesante.
 */
function pngToJpeg(pngBuf, logger) {
  const bin = findConverter();
  if (!bin) return null;

  let tmpDir = null;
  try {
    // Il temporaneo sta in os.tmpdir(), NON nella cartella delle cover:
    // nella cartella delle cover finiva fra le cover "orfane" che lo
    // scanner ripulisce, e il file spariva solo al giro dopo.
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chaos-cover-"));
    const inPath = path.join(tmpDir, "in.png");
    const outPath = path.join(tmpDir, "out.jpg");
    fs.writeFileSync(inPath, pngBuf);
    execFileSync(bin, [inPath, "-quality", "90", outPath], {
      timeout: CONVERT_TIMEOUT_MS,
      stdio: ["ignore", "ignore", "pipe"],
    });
    if (!fs.existsSync(outPath)) return null;
    return fs.readFileSync(outPath);
  } catch (err) {
    logger.warn(`  ⚠ conversione PNG→JPEG fallita: ${err.message ?? err}`);
    return null;
  } finally {
    // Il temporaneo va SEMPRE rimosso, anche se la conversione è
    // fallita: lasciarlo accumulerebbe spazzatura a ogni giro di scan.
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* best-effort */
      }
    }
  }
}

/**
 * Estrae (e salva su disco) la prima immagine embedded nei tag ID3.
 * Ritorna il path assoluto della cover salvata, o null se assente.
 *
 * - JPEG → salvato così com'è (`cover-<hash>.jpg`).
 * - PNG → convertito in JPEG se sull'host c'è ImageMagick (il JPEG è
 *   molto più leggero da servire a ogni client); altrimenti salvato
 *   come PNG (`cover-<hash>.png`).
 *
 * L'estensione segue il formato REALE del file: l'API serve la cover con
 * `res.sendFile`, che imposta il Content-Type dall'estensione
 * (image/jpeg / image/png). Il frontend non guarda mai il path: usa
 * sempre `/api/tracks/:id/cover`.
 */
export async function writeCover(
  meta,
  audioPath,
  coversDir,
  logger = DEFAULT_LOGGER,
) {
  const pictures = meta.common.picture;
  if (!Array.isArray(pictures) || pictures.length === 0) return null;
  const pic = pictures[0];
  if (!pic || !pic.data) return null;

  // music-metadata v12 restituisce Uint8Array (o Buffer a seconda dei casi).
  // Normalizziamo a Buffer per fs.writeFileSync.
  const buf = Buffer.isBuffer(pic.data)
    ? pic.data
    : Buffer.from(pic.data);

  // Cap ragionevole: 5 MB. Copertine più grandi sono sospette.
  if (buf.length > 5 * 1024 * 1024) return null;
  if (buf.length < 4) return null;

  const format = sniffFormat(buf);
  if (!format) return null;

  if (format === FORMAT_JPEG) {
    return writeCoverFile(
      coverPathFor(audioPath, coversDir, "jpg"),
      buf,
      coversDir,
    );
  }

  // PNG: si prova a convertire (più leggero da servire).
  const jpeg = pngToJpeg(buf, logger);
  if (jpeg) {
    return writeCoverFile(
      coverPathFor(audioPath, coversDir, "jpg"),
      jpeg,
      coversDir,
    );
  }

  // Nessun convertitore (o conversione fallita): il PNG va bene così com'è,
  // l'API lo serve come image/png e la cover compare comunque.
  return writeCoverFile(
    coverPathFor(audioPath, coversDir, "png"),
    buf,
    coversDir,
  );
}

/**
 * Logger con prefisso: `[scan] ...`, `[pirate-day] ...`.
 * I messaggi passati qui NON includono il prefisso.
 */
export function makeLogger(prefix = "scan") {
  return {
    log: (msg) => console.log(`[${prefix}] ${msg}`),
    warn: (msg) => console.warn(`[${prefix}] ${msg}`),
    error: (msg) => console.error(`[${prefix}] ${msg}`),
  };
}

/** Logger di default (usato se il chiamante non ne passa uno). */
const DEFAULT_LOGGER = makeLogger("scan");

/**
 * Hash deterministico del path audio → nome file sicuro per la cover.
 * Nessun carattere "strano" nel nome, niente path traversal.
 *
 * L'estensione segue il formato reale del file ("jpg" o "png"): è lei
 * che fa servire la cover con il Content-Type giusto.
 */
export function coverPathFor(audioPath, coversDir, ext = "jpg") {
  const hash = crypto
    .createHash("sha256")
    .update(audioPath)
    .digest("hex")
    .slice(0, 16);
  return path.join(coversDir, `cover-${hash}.${ext}`);
}

/**
 * Scansiona un singolo file MP3 e ritorna i dati pronti per l'upsert.
 * Ritorna null in caso di errore di lettura/tag corrotti (skip).
 */
export async function scanOne(filePath, { coversDir, logger = DEFAULT_LOGGER } = {}) {
  let meta;
  try {
    // skipCovers: false → estrae anche le picture (servono per la cover).
    // duration: true → legge il formato (richiesto per progress bar player).
    meta = await parseFile(filePath, { duration: true, skipCovers: false });
  } catch (err) {
    logger.warn(`  skip ${path.basename(filePath)}: ${err.message ?? err}`);
    return null;
  }

  const baseName = path.basename(filePath, path.extname(filePath));
  const title = (meta.common.title ?? "").trim() || baseName;
  const artist =
    (meta.common.artist ?? "").trim() ||
    (meta.common.albumartist ?? "").trim() ||
    "Unknown Artist";
  const year =
    typeof meta.common.year === "number" && Number.isFinite(meta.common.year)
      ? meta.common.year
      : null;
  const genres =
    Array.isArray(meta.common.genre) && meta.common.genre.length > 0
      ? meta.common.genre
      : null;
  const durationSeconds =
    typeof meta.format.duration === "number" &&
    Number.isFinite(meta.format.duration)
      ? Math.max(0, Math.round(meta.format.duration))
      : null;

  let coverPath = null;
  try {
    coverPath = await writeCover(meta, filePath, coversDir, logger);
  } catch (err) {
    logger.warn(
      `  ⚠ cover extract failed for ${path.basename(filePath)}: ${
        err.message ?? err
      }`,
    );
  }

  return { filePath, title, artist, year, genres, durationSeconds, coverPath };
}

/**
 * UPSERT in blocco (idempotente: su riesecuzione non duplica).
 */
export async function upsertTrack(prisma, data) {
  const update = {
    title: data.title,
    artist: data.artist,
    year: data.year,
    genres: data.genres,
    durationSeconds: data.durationSeconds,
  };
  if (data.coverPath) {
    update.coverPath = data.coverPath;
  } else {
    // Il brano non ha una cover embedded: si mantiene quella già in DB
    // (es. convertita manualmente) SE il file esiste ancora. Se il file
    // non c'è più, il path va pulito: altrimenti il DB promette una
    // cover che l'API non può servire (404 → immagine rotta in UI) e
    // niente mai la ripulisce (cleanOrphanCovers guarda i path usati).
    const old = await prisma.track.findUnique({
      where: { filePath: data.filePath },
      select: { coverPath: true },
    });
    if (old?.coverPath && !fs.existsSync(old.coverPath)) {
      update.coverPath = null;
    }
  }
  return prisma.track.upsert({
    where: { filePath: data.filePath },
    create: data,
    update,
  });
}

/**
 * Trova ricorsivamente tutti i file *.mp3 dentro root, evitando symlink loop.
 *
 * Restituisce ANCHE le cartelle che non è riuscita a leggere: è il dato
 * che permette a `scan.js` di NON cancellare i brani di una cartella
 * illeggibile (finding B-19). Prima l'errore di `readdir` veniva solo
 * loggato: la lista risultava incompleta e i brani di quella cartella
 * sembravano "orfani" → il cron li cancellava dal DB (con cascade su
 * preferiti e playlist_items).
 *
 * @param {string} root
 * @param {object} [logger]
 * @returns {{files: string[], failedDirs: string[]}}
 */
export function walkMp3Tree(root, logger = DEFAULT_LOGGER) {
  const results = [];
  const failedDirs = [];
  const seen = new Set();

  function visit(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      logger.warn(`⚠ non riesco a leggere ${dir}: ${err.message}`);
      failedDirs.push(dir);
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        // Evita loop: salta symlink (potrebbero essere attaccati a /etc)
        continue;
      }
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        // Evita di scendere in cartelle che sono link simbolici risolti
        const real = fs.realpathSync(full);
        if (seen.has(real)) continue;
        seen.add(real);
        visit(full);
      } else if (stat.isFile() && entry.name.toLowerCase().endsWith(".mp3")) {
        results.push(full);
      }
    }
  }

  visit(root);
  return { files: results, failedDirs };
}

/**
 * Come `walkMp3Tree` ma restituisce solo la lista dei file.
 *
 * Va usata solo dove NON serve distinguere "file assente" da "cartella
 * illeggibile" (es. `pirate-day.js`, che non cancella nulla).
 *
 * @param {string} root
 * @param {object} [logger]
 * @returns {string[]}
 */
export function walkMp3(root, logger = DEFAULT_LOGGER) {
  return walkMp3Tree(root, logger).files;
}

/**
 * Scansiona una directory e fa l'upsert dei brani trovati.
 *
 * @param {import("@prisma/client").PrismaClient} prisma
 * @param {object} opts
 * @param {string} opts.root directory da scansionare
 * @param {string} opts.coversDir directory delle cover
 * @param {number} [opts.batchSize] file processati in parallelo per batch
 * @param {object} [opts.logger]
 * @param {string[]} [opts.files] lista di file già nota (evita una seconda
 *   scansione della directory quando il chiamante ha già fatto il walk)
 * @returns {Promise<{upserted: number, skipped: number, files: string[]}>}
 */
export async function scanDirectory(
  prisma,
  { root, coversDir, batchSize = 20, logger = DEFAULT_LOGGER, files },
) {
  const list = Array.isArray(files) ? files : walkMp3(root, logger);

  let upserted = 0;
  let skipped = 0;
  for (let i = 0; i < list.length; i += batchSize) {
    const batch = list.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map((f) => scanOne(f, { coversDir, logger })),
    );
    for (const r of results) {
      if (!r) {
        skipped++;
        continue;
      }
      try {
        await upsertTrack(prisma, r);
        upserted++;
      } catch (err) {
        skipped++;
        logger.warn(
          `  ✗ upsert failed for ${path.basename(r.filePath)}: ${
            err.message ?? err
          }`,
        );
      }
    }
  }

  return { upserted, skipped, files: list };
}
