// Chaos Radio — Favorites routes
// GET    /api/favorites           (auth) — lista preferiti utente corrente
// POST   /api/favorites/:trackId  (auth) — aggiungi
// DELETE /api/favorites/:trackId  (auth) — rimuovi

import { Router } from "express";
import prisma from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { HttpError } from "../middleware/error.js";
import {
  isFavoriteable,
  pirateDayTrackIds,
  toTrackDto,
} from "../lib/pirateDay.js";
import { parseIdParam } from "../lib/params.js";

const router = Router();

router.use(requireAuth);

/**
 * Id del brano dalla rotta: parsing STRICT (`parseInt("12abc")` → 12
 * accettava richieste malformate — finding B-09).
 *
 * @param {string} raw
 * @returns {number}
 * @throws {HttpError} 400 se l'id non è un intero
 */
function trackIdFrom(raw) {
  const id = parseIdParam(raw);
  if (id === null) {
    throw new HttpError(400, "validation", { field: "trackId" });
  }
  return id;
}

// GET /api/favorites
//
// I brani del Pirate Day non sono preferitabili (invariante I3): vengono
// filtrati anche in lettura, così i preferiti messi PRIMA della regola
// (o inseriti a mano) spariscono.
router.get("/", async (req, res, next) => {
  try {
    const favorites = await prisma.favorite.findMany({
      where: { userId: req.user.id },
      include: { track: true },
      orderBy: { createdAt: "desc" },
    });
    const pirateDayIds = await pirateDayTrackIds();
    // Restituiamo solo l'oggetto track (frontend si aspetta [Track]).
    // Stesso predicato del POST: un brano non preferitabile non entra
    // nella lista, nemmeno se il preferito è stato messo prima della
    // regola (o a mano).
    res.json(
      favorites
        .map((f) => f.track)
        .filter((t) => isFavoriteable(t, pirateDayIds))
        .map((t) => toTrackDto(t, pirateDayIds)),
    );
  } catch (err) {
    next(err);
  }
});

// POST /api/favorites/:trackId
router.post("/:trackId", async (req, res, next) => {
  try {
    const trackId = trackIdFrom(req.params.trackId);

    // Verifica che il track esista
    const track = await prisma.track.findUnique({ where: { id: trackId } });
    if (!track) {
      throw new HttpError(404, "not_found");
    }

    // I brani del Pirate Day non si possono salvare nei preferiti.
    // Il frontend nasconde il cuore (flag `favoriteable` nel DTO), ma la
    // regola va garantita qui: richiesta diretta o client PWA vecchio
    // passerebbero. Stesso predicato del DTO → la UI non può promettere
    // un cuore che il server rifiuta.
    const pirateDayIds = await pirateDayTrackIds();
    if (!isFavoriteable(track, pirateDayIds)) {
      throw new HttpError(403, "forbidden");
    }

    // create o no-op se esiste già (P2002 = unique violation, ignorata)
    await prisma.favorite
      .create({
        data: { userId: req.user.id, trackId },
      })
      .catch((err) => {
        if (err.code !== "P2002") throw err;
      });

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// DELETE /api/favorites/:trackId
router.delete("/:trackId", async (req, res, next) => {
  try {
    const trackId = trackIdFrom(req.params.trackId);

    // deleteMany non fallisce se non trova record
    await prisma.favorite.deleteMany({
      where: { userId: req.user.id, trackId },
    });

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
