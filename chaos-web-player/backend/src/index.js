// Chaos Radio — Express entry point

// Le env vars sono fornite da cPanel Application Manager (process.env).
// In locale (.env) si possono caricare con `node --env-file=.env ...`.

// MARKER per verificare che Passenger abbia ricaricato il file
// (stampato DOPO gli import, per evitare falsi "non ho ricaricato" se un
// import sincrono fallisce prima del log)
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";

import { errorHandler } from "./middleware/error.js";
import { probeTools } from "./diagnostics.js";
import { bootSha } from "./lib/deployInfo.js";
import { API_CONTRACT, CONTRACT_HEADER } from "./lib/contract.js";

import authRoutes from "./routes/auth.routes.js";
import tracksRoutes from "./routes/tracks.routes.js";
import favoritesRoutes from "./routes/favorites.routes.js";
import playlistsRoutes from "./routes/playlists.routes.js";
import notificationsRoutes from "./routes/notifications.routes.js";
import avatarsRoutes from "./routes/avatars.routes.js";
import libraryRoutes from "./routes/library.routes.js";

const app = express();
const PORT = parseInt(process.env.PORT ?? "3001", 10);

// Momento del boot: dichiarato da /api/version e congelato per tutta la
// vita del processo (come il contratto API e lo SHA del commit).
const BOOT_TIME = new Date().toISOString();

console.log("[chaos-radio] Boot v2026-10-12-FINAL-FIX pid=" + process.pid + " node=" + process.version);

// Diagnostica host: calcolata UNA volta al boot (lancia dei processi, non
// deve farlo a ogni richiesta). Serve a capire quali strumenti di sistema
// sono disponibili su Stellar, per esempio ffmpeg per il calcolo delle
// waveform lato server.
const tools = probeTools();
console.log("[chaos-radio] tools: " + JSON.stringify(tools));

console.log(
  "[chaos-radio] contract=" + API_CONTRACT + " bootSha=" + (bootSha.sha ?? "null") + " (" + bootSha.source + ")",
);

// Header di contratto su OGNI risposta /api/* (incluse 404 e 500).
//
// Il frontend lo confronta con il contratto baked nel bundle: se il
// bundle è più vecchio del server → il client ricarica; se il bundle è
// più nuovo del server → il deploy è ancora in corso e il client avvisa
// l'utente invece di mostrargli un errore.
// Va registrato PRIMA delle rotte, così vale per tutte.
app.use("/api", (req, res, next) => {
  res.setHeader(CONTRACT_HEADER, String(API_CONTRACT));
  next();
});

// Debug endpoint: ci dice esattamente cosa sta girando
//
// `git` usa lo snapshot AL BOOT (bootSha), non una lettura a richiesta:
// dopo un `git pull` il `.git` su disco è già quello nuovo, ma il
// processo continua a eseguire il codice vecchio. Dichiarare il commit
// nuovo sarebbe una bugia proprio nel momento in cui il debug serve.
app.get("/api/debug", async (req, res) => {
  res.json({
    pid: process.pid,
    node: process.version,
    uptime: process.uptime(),
    // Quale commit sta girando: se non coincide con l'ultimo pushato,
    // il deploy non ha aggiornato il backend (vedi deploy/DEPLOY.md).
    git: bootSha,
    env_check: {
      DB_HOST: process.env.DB_HOST ?? "MISSING",
      DB_USER: process.env.DB_USER ?? "MISSING",
      DB_NAME: process.env.DB_NAME ?? "MISSING",
      DB_PORT: process.env.DB_PORT ?? "MISSING",
      JWT_SECRET: process.env.JWT_SECRET ? "set (" + process.env.JWT_SECRET.length + " chars)" : "MISSING",
      NODE_ENV: process.env.NODE_ENV ?? "MISSING",
      PORT: process.env.PORT ?? "MISSING",
      PIRATE_DAY_DIR: process.env.PIRATE_DAY_DIR ?? "MISSING",
    },
    cwd: process.cwd(),
    tools,
  });
});

// Trust proxy (necessario per correttamente interpretare X-Forwarded-* dietro reverse proxy)
// In dev siamo diretti, su Stellar cPanel gestisce proxy. trust proxy = 1 è safe.
app.set("trust proxy", 1);

// Helmet — CSP rilassato in dev, più stretto in prod
app.use(
  helmet({
    contentSecurityPolicy: false, // disabilitato: il frontend è servito da un altro dominio, non ha senso applicarlo qui
    crossOriginResourcePolicy: { policy: "cross-origin" }, // necessario per stream audio cross-origin
  })
);

// CORS — in dev accettiamo il frontend Vite su :5173
const ALLOWED_ORIGINS =
  process.env.NODE_ENV === "production"
    ? ["https://radio.chaosroom.online"]
    : ["http://localhost:5173", "http://127.0.0.1:5173"];

app.use(
  cors({
    origin: ALLOWED_ORIGINS,
    credentials: true, // necessario per cookie httpOnly
  })
);

// Body parser + cookie parser
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

// Health check (pubblico, no auth)
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// GET /api/version — PUBBLICO, chiamabile anche da un client non loggato.
//
// Dichiara "che linguaggio parlo" (il contratto API) e "che codice gira"
// (lo SHA del commit in esecuzione, congelato al boot). Il frontend lo
// confronta con il contratto baked nel proprio bundle:
//
//   server > bundle → il MIO bundle è vecchio → aggiornamento + reload
//   server < bundle → il SERVER è vecchio → "aggiornamento in corso"
//
// Nota: sta PRIMA di qualunque auth, così la schermata di login può
// già accorgersi di essere vecchia.
app.get("/api/version", (req, res) => {
  res.json({
    contract: API_CONTRACT,
    build: { sha: bootSha.sha, source: bootSha.source },
    bootedAt: BOOT_TIME,
    uptime: Math.round(process.uptime()),
  });
});

// Auth routes — il rate limit è applicato per-route in auth.routes.js
// (solo su /login e /register, NON su /me e /logout, altrimenti hydrate rompe la sessione)
app.use("/api/auth", authRoutes);

// Rotte protette
app.use("/api/tracks", tracksRoutes);
app.use("/api/favorites", favoritesRoutes);
app.use("/api/playlists", playlistsRoutes);
app.use("/api/notifications", notificationsRoutes);

// Token di revisione della libreria (auth-gated come /api/tracks):
// il client lo interroga ogni 60s e ricarica la libreria solo se è cambiato.
app.use("/api/library", libraryRoutes);

// Avatar del curatore (Pirate Day) — rotta PUBBLICA.
// Va montata prima del catch-all /api: serve i file in private/avatars/
// con una whitelist stretta sul nome (curator-<edizione>.<ext>).
app.use("/api/avatars", avatarsRoutes);

// 404 per qualsiasi altro /api/*
app.use("/api", (req, res) => {
  res.status(404).json({ error: "not_found" });
});

// ── Frontend static serving (solo in produzione) ──────────────────
// In dev Vite serve il frontend su :5173; in prod il backend serve i
// file statici pre-buildati da chaos-web-player/frontend/dist/
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIST = path.resolve(__dirname, "../../frontend/dist");

if (process.env.NODE_ENV === "production") {
  app.use(
    express.static(FRONTEND_DIST, {
      maxAge: "1y",
      immutable: true,
      setHeaders: (res, path) => {
        // Service worker e index.html non devono essere cachati
        if (path.endsWith("index.html") || path.endsWith("sw.js") || path.includes("workbox-")) {
          res.setHeader("Cache-Control", "no-cache, must-revalidate");
        }
      },
    })
  );

  // SPA fallback: ogni rotta non-API che non è un file statico → index.html
  app.get(/^\/(?!api\/).*/, (req, res, next) => {
    res.sendFile(path.join(FRONTEND_DIST, "index.html"), (err) => {
      if (err) next(err);
    });
  });
}

// Global error handler (DEVE essere l'ultimo middleware)
app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`[chaos-radio] backend in ascolto su http://localhost:${PORT}`);
  console.log(`[chaos-radio] ambiente: ${process.env.NODE_ENV ?? "development"}`);
});