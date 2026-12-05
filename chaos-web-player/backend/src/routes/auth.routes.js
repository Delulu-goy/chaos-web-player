// Chaos Radio — Auth routes
// POST /api/auth/register
// POST /api/auth/login
// POST /api/auth/logout   (richiede auth)
// GET  /api/auth/me       (richiede auth)

import { Router } from "express";
import bcrypt from "bcrypt";
import prisma from "../db.js";
import { signToken } from "../lib/jwt.js";
import { requireAuth } from "../middleware/auth.js";
import { authRateLimit } from "../middleware/rateLimit.js";
import { HttpError } from "../middleware/error.js";

const router = Router();

const BCRYPT_COST = 12;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128; // limite sanità (bcrypt tronca a 72 byte già internamente)
const MAX_EMAIL_LENGTH = 254; // RFC 5321 §4.5.3.1.3
const MAX_DISPLAY_NAME_LENGTH = 64;
const COOKIE_NAME = "token";

// Regex di base per email plausibili: local-part + "@" + dominio con almeno un punto.
// Non sostituisce la validazione completa RFC 5322 ma blocca il 99% dei typo e degli
// input malformati che arrivano dai form. La validazione "vera" è il vincolo UNIQUE
// sul DB, che è source of truth.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Hash "finto" usato quando l'utente non esiste (finding B-13).
//
// Serve a far durare il login quanto un login con password sbagliata:
// senza, "email inesistente" rispondeva in pochi millisecondi e
// "password sbagliata" dopo un bcrypt → un attaccante poteva capire
// quali account esistono dal solo tempo di risposta.
//
// È un hash bcrypt (cost 12, come le password reali) di una stringa
// casuale: nessuna password reale può produrlo.
const DUMMY_HASH = "$2b$12$bz3WGpUnjlvg6QrfCQOCtOtGcK7OUdihjjxWW/j1sNDf6D9cGthbi";

function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 giorni
  });
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt,
  };
}

// Helper: normalizza e valida un'email. Ritorna { ok, value, error }.
function validateEmail(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "Inserisci un'email valida" };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_EMAIL_LENGTH) {
    return { ok: false, error: "Inserisci un'email valida" };
  }
  if (!EMAIL_RE.test(trimmed)) {
    return { ok: false, error: "Inserisci un'email valida" };
  }
  return { ok: true, value: trimmed.toLowerCase() };
}

// Helper: valida una password. Ritorna { ok, value, error }.
function validatePassword(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: `Minimo ${MIN_PASSWORD_LENGTH} caratteri` };
  }
  if (raw.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Minimo ${MIN_PASSWORD_LENGTH} caratteri` };
  }
  if (raw.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: `Massimo ${MAX_PASSWORD_LENGTH} caratteri` };
  }
  return { ok: true, value: raw };
}

// ── POST /api/auth/register ────────────────────────────────────────
router.post("/register", authRateLimit, async (req, res, next) => {
  try {
    const { email, password, displayName } = req.body ?? {};

    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) {
      throw new HttpError(400, "validation", { field: "email", message: emailCheck.error });
    }
    const passwordCheck = validatePassword(password);
    if (!passwordCheck.ok) {
      throw new HttpError(400, "validation", {
        field: "password",
        message: passwordCheck.error,
      });
    }
    if (displayName !== undefined && displayName !== null && displayName !== "") {
      if (typeof displayName !== "string" || displayName.length > MAX_DISPLAY_NAME_LENGTH) {
        throw new HttpError(400, "validation", {
          field: "displayName",
          message: `Massimo ${MAX_DISPLAY_NAME_LENGTH} caratteri`,
        });
      }
    }

    const passwordHash = await bcrypt.hash(passwordCheck.value, BCRYPT_COST);

    const user = await prisma.user.create({
      data: {
        email: emailCheck.value,
        passwordHash,
        displayName: displayName?.trim() || null,
      },
    });

    const token = signToken({
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      createdAt: user.createdAt.toISOString(),
    });
    setAuthCookie(res, token);

    res.status(201).json({ user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/login ────────────────────────────────────────────
router.post("/login", authRateLimit, async (req, res, next) => {
  try {
    const { email, password } = req.body ?? {};

    // Validazione di TIPO prima di usare i valori (finding B-02): prima
    // `email.toLowerCase()` su un non-string (es. `{"email": 123}`)
    // faceva saltare la route con un 500 invece di un 400 pulito.
    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) {
      throw new HttpError(400, "validation", { field: "email", message: emailCheck.error });
    }
    const passwordCheck = validatePassword(password);
    if (!passwordCheck.ok) {
      throw new HttpError(400, "validation", {
        field: "password",
        message: passwordCheck.error,
      });
    }

    const found = await prisma.user.findUnique({
      where: { email: emailCheck.value },
    });

    // TIMING COSTANTE (finding B-13): se l'utente non esiste si esegue
    // comunque un confronto bcrypt, contro un hash finto. Senza questo,
    // "utente inesistente" rispondeva molto più in fretta di "password
    // sbagliata": un attaccante poteva enumerare gli account registrati.
    const hash = found?.passwordHash ?? DUMMY_HASH;
    const ok = await bcrypt.compare(passwordCheck.value, hash);

    if (!found || !ok) {
      throw new HttpError(401, "unauthorized");
    }

    const token = signToken({
      userId: found.id,
      email: found.email,
      displayName: found.displayName,
      createdAt: found.createdAt.toISOString(),
    });
    setAuthCookie(res, token);

    res.json({ user: publicUser(found) });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/auth/logout ───────────────────────────────────────────
router.post("/logout", requireAuth, (req, res) => {
  clearAuthCookie(res);
  res.status(204).end();
});

// ── GET /api/auth/me ────────────────────────────────────────────────
// Stateless: legge tutto dal JWT. Nessuna query DB → latenza minima e
// nessun rischio "sessione rotta" per problemi transienti di Prisma.
// Se il JWT è stato emesso prima del fix (manca displayName/createdAt),
// fa una sola query e arricchisce la risposta.
router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const { id, email, displayName, createdAt } = req.user;

    if (displayName !== undefined && createdAt !== undefined) {
      return res.json({
        user: { id, email, displayName: displayName ?? null, createdAt },
      });
    }

    // Fallback per token legacy
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) {
      throw new HttpError(401, "unauthorized");
    }
    res.json({ user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

export default router;