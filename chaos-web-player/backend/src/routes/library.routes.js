// Chaos Radio — Library routes
// GET /api/library/revision   (auth) — token di revisione della libreria
//
// Token piccolissimo (~40 byte) che dice "la libreria è cambiata" senza
// che il client debba scaricare tutto. Il client lo interroga ogni 60s:
// se il token è uguale a quello memorizzato non fa nulla; se è diverso
// ricarica la show list e riconcilia la coda.
//
// Auth: la libreria è auth-gated come /api/tracks → il token è richiesto
// anche lui (il client lo chiama solo da loggato).

import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { libraryRevision } from "../lib/libraryRevision.js";

const router = Router();
router.use(requireAuth);

router.get("/revision", async (req, res, next) => {
  try {
    res.json({ revision: await libraryRevision() });
  } catch (err) {
    next(err);
  }
});

export default router;
