// Chaos Radio — Notifications routes
// GET    /api/notifications?page=0&limit=20  (auth) — storico notifiche + conteggio non lette
// POST   /api/notifications                  (auth + admin) — crea una notifica custom
// POST   /api/notifications/read-all         (auth) — marca come lette tutte le notifiche visibili
// POST   /api/notifications/:id/read         (auth) — marca come letta una singola notifica
// DELETE /api/notifications/:id              (auth + admin) — elimina una notifica
//
// Le notifiche non spariscono più: una volta lette restano nella lista
// (in grigio) e fanno da storico. Lo stato "letto" è per utente
// (tabella `notification_reads`).

import { Router } from "express";
import prisma from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { requireAdmin } from "../middleware/admin.js";
import { notificationsRateLimit } from "../middleware/rateLimit.js";
import { HttpError } from "../middleware/error.js";
import { parseIdParam, parseLimitParam, parsePageParam } from "../lib/params.js";

const router = Router();

router.use(requireAuth);

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_BODY_LENGTH = 2000;
const MAX_TITLE_LENGTH = 120;
const MAX_META_BYTES = 4096;
const MAX_DEDUPE_KEY_LENGTH = 191; // lunghezza della colonna UNIQUE (VARCHAR(191))
const MAX_READ_ALL = 5000; // tetto alle notifiche marcate in un colpo solo

/**
 * Notifiche visibili all'utente: broadcast (userId null) + target a lui.
 */
function visibleWhere(userId) {
  return { OR: [{ userId: null }, { userId }] };
}

// GET /api/notifications
// Storico completo, dal più recente al più vecchio, paginato.
// `unreadCount` viene calcolato dal server: con la paginazione non
// può essere derivato dal client (che vede solo la pagina caricata).
router.get("/", async (req, res, next) => {
  try {
    const userId = req.user.id;

    // `page`/`limit` con CLAMPING esplicito (finding B-08): prima
    // `parseInt` accettava valori enormi ("1e9" no, ma "999999999" sì) e
    // il `limit` poteva valere 0 o negativo.
    const page = parsePageParam(req.query.page, 0);
    const limit = parseLimitParam(req.query.limit, DEFAULT_LIMIT);

    const [total, unreadCount, rows] = await Promise.all([
      prisma.notification.count({ where: visibleWhere(userId) }),
      prisma.notification.count({
        where: {
          AND: [visibleWhere(userId), { reads: { none: { userId } } }],
        },
      }),
      prisma.notification.findMany({
        where: visibleWhere(userId),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: page * limit,
        take: limit,
        include: {
          reads: { where: { userId }, select: { readAt: true } },
        },
      }),
    ]);

    const items = rows.map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      kind: n.kind,
      createdAt: n.createdAt,
      read: n.reads.length > 0,
      readAt: n.reads[0]?.readAt ?? null,
      meta: n.meta ?? null,
    }));

    res.json({ items, total, page, limit, unreadCount });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications
// Creazione di una notifica custom (solo admin).
// - `body` obbligatorio (1..2000 caratteri)
// - `title` opzionale (max 120 caratteri)
// - `userId` opzionale: null/omesso = broadcast, un id = notifica target
// - `dedupeKey` opzionale: rende la creazione idempotente
router.post("/", notificationsRateLimit, requireAdmin, async (req, res, next) => {
  try {
    const payload = req.body ?? {};

    const body = typeof payload.body === "string" ? payload.body.trim() : "";
    if (!body) {
      throw new HttpError(400, "validation", { field: "body" });
    }
    if (body.length > MAX_BODY_LENGTH) {
      throw new HttpError(400, "validation", { field: "body" });
    }

    // `title` deve essere una STRINGA: con `String(payload.title)` un
    // oggetto diventava "[object Object]" salvato nel DB (finding B-08).
    let title = null;
    if (
      payload.title !== null &&
      payload.title !== undefined &&
      payload.title !== ""
    ) {
      if (typeof payload.title !== "string") {
        throw new HttpError(400, "validation", { field: "title" });
      }
      title = payload.title.trim() || null;
      if (title && title.length > MAX_TITLE_LENGTH) {
        throw new HttpError(400, "validation", { field: "title" });
      }
    }

    // Destinatario: null = broadcast, altrimenti un utente specifico.
    let userId = null;
    if (payload.userId !== null && payload.userId !== undefined && payload.userId !== "") {
      // Parsing STRICT: `parseInt("1abc")` → 1 accettava id parziali
      // (finding B-08) e `parseInt({})` → NaN finiva in un 500.
      userId = parseIdParam(payload.userId);
      if (userId === null) {
        throw new HttpError(400, "validation", { field: "userId" });
      }
      const target = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (!target) {
        throw new HttpError(404, "not_found");
      }
    }

    // `meta` deve essere un OGGETTO (JSON), non una stringa o un numero:
    // prima un valore non-oggetto finiva in Prisma come JSON e il server
    // rispondeva 500 (finding B-08). La dimensione è limitata: `meta` è
    // una colonna JSON e un payload enorme la farebbe fallire.
    let meta = null;
    if (payload.meta !== null && payload.meta !== undefined) {
      if (typeof payload.meta !== "object" || Array.isArray(payload.meta)) {
        throw new HttpError(400, "validation", { field: "meta" });
      }
      const serialized = JSON.stringify(payload.meta);
      if (serialized.length > MAX_META_BYTES) {
        throw new HttpError(400, "validation", { field: "meta" });
      }
      meta = payload.meta;
    }

    // `dedupeKey` ha un limite di lunghezza (VARCHAR(191) UNIQUE): una
    // chiave più lunga faceva fallire la query con un errore MySQL
    // "Data too long" → 500 (finding B-08).
    const dedupeKey =
      payload.dedupeKey == null ? null : String(payload.dedupeKey).trim() || null;
    if (dedupeKey && dedupeKey.length > MAX_DEDUPE_KEY_LENGTH) {
      throw new HttpError(400, "validation", { field: "dedupeKey" });
    }
    if (dedupeKey) {
      const existing = await prisma.notification.findUnique({
        where: { dedupeKey },
        select: { id: true },
      });
      if (existing) {
        throw new HttpError(409, "conflict", { field: "dedupeKey" });
      }
    }

    const notification = await prisma.notification.create({
      data: {
        title,
        body,
        kind: "CUSTOM",
        userId,
        meta,
        dedupeKey,
      },
    });

    res.status(201).json({
      id: notification.id,
      title: notification.title,
      body: notification.body,
      kind: notification.kind,
      createdAt: notification.createdAt,
      read: false,
      meta: notification.meta ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications/read-all
// Il solo fatto di visitare la pagina notifiche marca come lette tutte
// le notifiche visibili (non solo quelle della pagina caricata: qui si
// marcano TUTTE, così lo storico non si "spalma" su più visite).
//
// Due difetti chiusi qui (finding B-05 e B-07):
//  - `createMany({ skipDuplicates: true })` non è supportato su
//    MySQL/MariaDB: la seconda chiamata finiva in un errore 500 (P2002
//    non gestito);
//  - non c'era alcun tetto: si caricavano TUTTE le notifiche visibili e
//    si faceva un INSERT unico enormous.
router.post("/read-all", async (req, res, next) => {
  try {
    const userId = req.user.id;

    const visible = await prisma.notification.findMany({
      where: visibleWhere(userId),
      select: { id: true },
      orderBy: { id: "asc" },
      take: MAX_READ_ALL,
    });

    if (visible.length > 0) {
      // Solo le letture che mancano: prima si cercano quelle già
      // presenti (una query) e si inseriscono le altre (una INSERT
      // multi-riga). Nessun `skipDuplicates` → nessun P2002.
      const alreadyRead = await prisma.notificationRead.findMany({
        where: { userId, notificationId: { in: visible.map((n) => n.id) } },
        select: { notificationId: true },
      });
      const readIds = new Set(alreadyRead.map((r) => r.notificationId));
      const missing = visible.map((n) => n.id).filter((id) => !readIds.has(id));

      if (missing.length > 0) {
        // In chunk da 500: un INSERT con migliaia di righe su MySQL
        // rischia di superare il max_allowed_packet.
        for (let i = 0; i < missing.length; i += 500) {
          const chunk = missing.slice(i, i + 500);
          await prisma.notificationRead.createMany({
            data: chunk.map((notificationId) => ({ notificationId, userId })),
          });
        }
      }
    }

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// DELETE /api/notifications/:id
// Rimuove una notifica (solo admin): serve a cancellare un annuncio
// sbagliato. Le letture collegate cascade via la FK.
router.delete("/:id", notificationsRateLimit, requireAdmin, async (req, res, next) => {
  try {
    const id = parseIdParam(req.params.id);
    if (id === null) {
      throw new HttpError(400, "validation", { field: "id" });
    }

    const existing = await prisma.notification.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new HttpError(404, "not_found");
    }

    await prisma.notification.delete({ where: { id } });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// POST /api/notifications/:id/read
router.post("/:id/read", async (req, res, next) => {
  try {
    const id = parseIdParam(req.params.id);
    if (id === null) {
      throw new HttpError(400, "validation", { field: "id" });
    }

    const notification = await prisma.notification.findUnique({ where: { id } });
    if (!notification) {
      throw new HttpError(404, "not_found");
    }
    // Una notifica target di un altro utente non è "vista" da chi chiama.
    if (notification.userId !== null && notification.userId !== req.user.id) {
      throw new HttpError(403, "forbidden");
    }

    // Crea un record di lettura (no-op se esiste già grazie al vincolo PK)
    await prisma.notificationRead
      .create({
        data: { notificationId: id, userId: req.user.id },
      })
      .catch((err) => {
        if (err.code !== "P2002") throw err;
      });

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;
