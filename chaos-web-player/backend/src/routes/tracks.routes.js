// Chaos Radio — Tracks routes
// GET /api/tracks                 (auth) — tutti i brani ordinati per addedAt desc
// GET /api/tracks/:id             (auth) — singolo brano
// GET /api/tracks/:id/stream      (auth) — audio/mpeg con Accept-Ranges
// GET /api/tracks/:id/cover       (auth) — cover image
// GET /api/tracks/:id/waveform    (auth) — picchi del brano (base64)

import { Router } from "express";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import prisma from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { streamRateLimit } from "../middleware/rateLimit.js";
import { HttpError } from "../middleware/error.js";
import { waveformFileFor } from "../lib/waveformStore.js";
import { pirateDayTrackIds, toTrackDto } from "../lib/pirateDay.js";
import { coversDir, isPathInside, musicDir } from "../lib/paths.js";
import { parseIdParam } from "../lib/params.js";

const router = Router();

// __dirname equivalent in ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Tutte le route richiedono auth
router.use(requireAuth);

/**
 * Id del brano dalla rotta: parsing STRICT.
 * `parseInt("12abc")` → 12 accettava richieste malformate (B-09).
 *
 * @param {string} raw
 * @returns {number}
 * @throws {HttpError} 400 se l'id non è un intero
 */
function trackIdFrom(raw) {
  const id = parseIdParam(raw);
  if (id === null) {
    throw new HttpError(400, "validation", { field: "id" });
  }
  return id;
}

// GET /api/tracks — lista completa
router.get("/", async (req, res, next) => {
  try {
    const tracks = await prisma.track.findMany({
      orderBy: { addedAt: "desc" },
    });
    // L'endpoint contiene ANCHE i brani del Pirate Day (il player li deve
    // poter riprodurre): ognuno porta il flag `favoriteable` = false, così
    // il frontend non mostra un cuore che il server rifiuterebbe.
    const pirateDayIds = await pirateDayTrackIds();
    res.json(tracks.map((t) => toTrackDto(t, pirateDayIds)));
  } catch (err) {
    next(err);
  }
});

// GET /api/tracks/:id — singolo brano
//
// STESSO DTO di GET /api/tracks (finding B-18): prima questo endpoint
// restituiva il record grezzo (senza `favoriteable` e con i path del
// server), quindi lo stesso brano aveva due forme diverse a seconda della
// rotta.
router.get("/:id", async (req, res, next) => {
  try {
    const id = trackIdFrom(req.params.id);
    const track = await prisma.track.findUnique({ where: { id } });
    if (!track) {
      throw new HttpError(404, "not_found");
    }
    const pirateDayIds = await pirateDayTrackIds();
    res.json(toTrackDto(track, pirateDayIds));
  } catch (err) {
    next(err);
  }
});

// GET /api/tracks/:id/stream — file audio
//
// NOTA: si usa res.sendFile() e NON fs.createReadStream().pipe(res).
// sendFile (wrapper di `send`) gestisce nativamente:
//   - le Range request → risponde 206 + Content-Range invece di 200 col file intero
//   - ETag / Last-Modified (cache/validazione condizionale del browser)
//   - la chiusura dello stream quando il CLIENT ABBATTE la connessione
//     (succede a ogni seek: senza questo, il server continua a leggere
//     il file da disco e a scrivere in un socket morto)
// Con createReadStream il server dichiarava `Accept-Ranges: bytes` ma
// ignorava l'header Range: ogni seek riscaricava l'intero MP3.
router.get("/:id/stream", streamRateLimit, async (req, res, next) => {
  try {
    const id = trackIdFrom(req.params.id);
    const track = await prisma.track.findUnique({ where: { id } });
    if (!track) {
      throw new HttpError(404, "not_found");
    }

    // CONTENIMENTO DEL PATH (finding B-04): il path viene dal DB, ma il
    // DB non è una garanzia. Un file fuori da MUSIC_DIR non è un brano
    // della libreria: non lo si serve. `isPathInside` confronta con
    // `path.relative` (non con `startsWith`), quindi
    // "/private/audio-extra/x.mp3" non passa per "/private/audio".
    const filePath = path.resolve(track.filePath);
    if (!isPathInside(musicDir(), filePath)) {
      throw new HttpError(404, "not_found");
    }

    if (!fs.existsSync(filePath)) {
      throw new HttpError(404, "not_found");
    }

    res.sendFile(
      filePath,
      {
        acceptRanges: true,
        cacheControl: "private, max-age=3600",
        dotfiles: "deny",
        headers: { "Content-Type": "audio/mpeg" },
      },
      (err) => {
        // Se il client ha abortito, gli header sono già partiti e non
        // c'è più nulla da rispondere: non chiamare next() altrimenti
        // Express tenta una seconda risposta su una connessione chiusa.
        if (err && !res.headersSent) {
          next(err);
        }
      },
    );
  } catch (err) {
    next(err);
  }
});

// GET /api/tracks/:id/cover — immagine cover
router.get("/:id/cover", async (req, res, next) => {
  try {
    const id = trackIdFrom(req.params.id);
    const track = await prisma.track.findUnique({ where: { id } });
    if (!track || !track.coverPath) {
      throw new HttpError(404, "not_found");
    }

    // CONTENIMENTO DEL PATH (finding B-04): la cover deve stare dentro
    // COVERS_DIR.
    const coverPath = path.resolve(track.coverPath);
    if (!isPathInside(coversDir(), coverPath)) {
      throw new HttpError(404, "not_found");
    }

    if (!fs.existsSync(coverPath)) {
      throw new HttpError(404, "not_found");
    }

    res.sendFile(coverPath);
  } catch (err) {
    next(err);
  }
});

// GET /api/tracks/:id/waveform — picchi del brano per il player
//
// Restituisce 300 byte di picchi (0-255) serializzati in base64, cioè la
// "forma d'onda" del brano. Il file è generato dallo scan con il decoder
// WASM mpg123 (su Stellar non c'è ffmpeg) e non cambia mai.
//
// 404 se il brano non ha ancora la waveform (non ancora calcolata).
router.get("/:id/waveform", async (req, res, next) => {
  try {
    const id = trackIdFrom(req.params.id);
    const track = await prisma.track.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!track) {
      throw new HttpError(404, "not_found");
    }

    const file = waveformFileFor(id);
    if (!fs.existsSync(file)) {
      throw new HttpError(404, "not_found");
    }

    res.setHeader("Cache-Control", "private, max-age=3600");
    res.json({ waveform: fs.readFileSync(file, "utf8") });
  } catch (err) {
    next(err);
  }
});

export default router;