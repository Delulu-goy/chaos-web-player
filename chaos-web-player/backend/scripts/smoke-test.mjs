// Chaos Radio — Smoke test E2E
//
// Verifica end-to-end del backend girando: esegue una serie di chiamate
// HTTP realistiche e controlla che le risposte soddisfino i contratti
// dell'API (vedi backend/README.md → "Endpoint API").
//
// Uso:
//   node scripts/smoke-test.mjs
//   SMOKE_BASE_URL=https://radio.chaosroom.online node scripts/smoke-test.mjs
//
// Exit code:
//   0 — tutti i test passati
//   1 — almeno un test fallito (utile per CI o per script di pre-deploy)
//
// Env vars:
//   SMOKE_BASE_URL  - default: "http://localhost:3001"
//   SMOKE_TIMEOUT   - default: 10000 (ms per ogni richiesta)
//   SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD - credenziali di un admin
//     (la stessa email di ADMIN_EMAILS): se impostate, il test verifica
//     anche la creazione di una notifica custom. Se assenti, quel caso
//     viene saltato.
//
// NON richiede Prisma/client Prisma: tocca solo l'API pubblica.

import { loadEnv, timestamp } from "./_shared.mjs";

loadEnv();

const BASE_URL = process.env.SMOKE_BASE_URL ?? "http://localhost:3001";
const TIMEOUT_MS = Math.max(1000, parseInt(process.env.SMOKE_TIMEOUT ?? "10000", 10));
const SMOKE_ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL ?? "";
const SMOKE_ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? "";

const results = [];
let stepCounter = 0;

function record(name, ok, detail = "") {
  stepCounter++;
  results.push({ name, ok, detail });
  const sym = ok ? "✓" : "✗";
  const msg = detail ? ` — ${detail}` : "";
  // Forza il flush prima di un eventuale exit code 1.
  console.log(`  ${sym} [${stepCounter.toString().padStart(2, "0")}] ${name}${msg}`);
}

/**
 * Test saltato (mancano i dati per eseguirlo).
 * Non è un fallimento: conta a parte nel riepilogo e non fa uscire con
 * codice 1. Serve per gli scenari "DB vuoto" / "nessuna edizione attiva".
 */
function skip(name, detail = "") {
  stepCounter++;
  results.push({ name, ok: true, skipped: true, detail });
  const msg = detail ? ` — SKIP: ${detail}` : " — SKIP";
  console.log(`  ○ [${stepCounter.toString().padStart(2, "0")}] ${name}${msg}`);
}

/**
 * Messaggio standard per i test saltati causa rate limit su /auth/*.
 * Non è un bug dell'API: è il budget di richieste /auth* (5 ogni 15 min
 * per IP) esaurito dal test stesso.
 */
const RATE_LIMIT_HINT = "rate limit /auth/* (5 req / 15 min per IP)";

/**
 * Cookie jar minimo: salva solo il cookie `token` (l'unico che ci serve).
 */
function makeJar() {
  let token = null;
  return {
    setFromHeader(setCookieHeader) {
      if (!setCookieHeader) return;
      const m = /token=([^;]+)/.exec(setCookieHeader);
      if (m) token = m[1];
    },
    clear() {
      token = null;
    },
    header() {
      return token ? `token=${token}` : null;
    },
    has() {
      return token !== null;
    },
  };
}

async function http(
  method,
  path,
  { body, jar, omitBody = false, headers: extraHeaders, raw = false, timeoutMs } = {},
) {
  const url = `${BASE_URL}${path}`;
  const headers = { Accept: "application/json", ...extraHeaders };
  const cookie = jar?.header();
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (!omitBody && body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  const ctrl = new AbortController();
  // Timeout per richiesta: quello globale (10s) non basta per il download
  // integrale di un brano (15+ MB) su un host condiviso.
  const timer = setTimeout(() => ctrl.abort(), timeoutMs ?? TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: payload,
      signal: ctrl.signal,
      redirect: "manual",
    });

    // HeaderSet completo: getSetCookie() è disponibile in Node ≥ 21.3 / 22
    // e ritorna un array di stringhe Set-Cookie (una per cookie).
    const setCookies =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : [];
    for (const c of setCookies) jar?.setFromHeader(c);

    const status = res.status;
    const resHeaders = Object.fromEntries(res.headers.entries());

    // `raw: true` per risposte binarie (stream audio): non tentiamo il
    // JSON parse e restituiamo il numero di byte effettivamente ricevuti.
    if (raw) {
      const buf = Buffer.from(await res.arrayBuffer());
      return { status, json: null, text: "", setCookies, resHeaders, bytes: buf.length };
    }

    const text = status === 204 ? "" : await res.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        /* non-JSON body, lascia json = null */
      }
    }
    return { status, json, text, setCookies, resHeaders };
  } catch (err) {
    return { status: 0, json: null, text: "", setCookies: [], resHeaders: {}, error: err.message ?? String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function run() {
  console.log(`[smoke] ${timestamp()} target=${BASE_URL} timeout=${TIMEOUT_MS}ms\n`);

  const jar = makeJar();
  // ── 1. Health (pubblico) ───────────────────────────────────────────
  {
    const r = await http("GET", "/api/health");
    record(
      "GET /api/health",
      r.status === 200 && r.json?.status === "ok",
      `status=${r.status}`,
    );
  }

  // ── 1b. GET /api/version (pubblico) ─────────────────────────────────
  // Contratto API + build in esecuzione: è la base del version guard
  // lato frontend (vedi plans/skew-libreria-e-deploy.md, Fase 0).
  let apiContract = null;
  {
    const r = await http("GET", "/api/version");
    const contract = r.json?.contract;
    const sha = r.json?.build?.sha;
    apiContract = typeof contract === "number" ? contract : null;
    record(
      "GET /api/version → 200 + {contract, build.sha, bootedAt}",
      r.status === 200 &&
        typeof contract === "number" &&
        (sha === null || typeof sha === "string") &&
        typeof r.json?.bootedAt === "string",
      `status=${r.status}, contract=${contract ?? "n/a"}, sha=${sha ?? "null"}`,
    );
  }

  // ── 1c. Header X-Chaos-Contract su ogni risposta /api/* ────────────
  // Il frontend confronta l'header con il contratto baked nel bundle:
  // se il bundle è vecchio si ricarica, se il server è vecchio avvisa.
  {
    const r = await http("GET", "/api/version");
    const header = r.resHeaders?.["x-chaos-contract"];
    record(
      "header X-Chaos-Contract presente e = contract di /api/version",
      header !== undefined &&
        apiContract !== null &&
        Number(header) === apiContract,
      `header=${header ?? "assente"}, contract=${apiContract ?? "n/a"}`,
    );
  }

  // ── 1d. L'header c'è anche sulle risposte di errore (401/404) ──────
  {
    const r = await http("GET", "/api/tracks");
    const header = r.resHeaders?.["x-chaos-contract"];
    record(
      "header X-Chaos-Contract presente anche su un 401",
      header !== undefined &&
        apiContract !== null &&
        Number(header) === apiContract,
      `status=${r.status}, header=${header ?? "assente"}`,
    );
  }

  // ── 2. POST /api/auth/login con credenziali false → 401 ───────────
  {
    const r = await http("POST", "/api/auth/login", {
      body: { email: "no-such-user@chaosroom.local", password: "wrongpass" },
    });
    if (r.status === 429) {
      skip("POST /api/auth/login (credenziali errate) → 401", RATE_LIMIT_HINT);
    } else {
      record(
        "POST /api/auth/login (credenziali errate) → 401",
        r.status === 401,
        `status=${r.status}`,
      );
    }
  }

  // ── 3. POST /api/auth/register (utente random) ─────────────────────
  const email = `smoke-${Date.now()}-${Math.floor(Math.random() * 1e6)}@chaos.test`;
  const password = "SmokeTest1234";
  let userId;
  {
    const r = await http("POST", "/api/auth/register", {
      body: { email, password, displayName: "Smoke User" },
      jar,
    });
    if (r.status === 429) {
      // Il rate limiter di /auth/* (5 req / 15 min per IP) ha esaurito la
      // quota: NON è un bug dell'API. Senza sessione non si può proseguire.
      skip("POST /api/auth/register (utente nuovo) → 201 + cookie", RATE_LIMIT_HINT);
      console.error("\n[smoke] ABORTITO: rate limit su /auth/*.");
      console.error("[smoke] Alzare AUTH_RATE_LIMIT_MAX (env var del pannello) o attendere la fine della finestra di 15 minuti.");
      process.exitCode = 1;
      return;
    }
    const validUser =
      r.json?.user?.email === email &&
      typeof r.json?.user?.id === "number" &&
      typeof r.json?.user?.createdAt === "string";
    userId = r.json?.user?.id;
    record(
      "POST /api/auth/register (utente nuovo) → 201 + cookie",
      r.status === 201 && validUser && jar.has(),
      `status=${r.status}, user=${validUser ? email : "INVALID"}`,
    );
  }

  // ── 4. GET /api/auth/me con cookie → 200 ───────────────────────────
  {
    const r = await http("GET", "/api/auth/me", { jar });
    const payloadOk = r.json?.user?.email === email && r.json?.user?.id === userId;
    record(
      "GET /api/auth/me → 200 + user",
      r.status === 200 && payloadOk,
      `status=${r.status}`,
    );
  }

  // ── 4b. GET /api/library/revision (auth) ────────────────────────────
  // Token di revisione della libreria: il client lo interroga ogni 60s
  // e ricarica la libreria (show list + coda) solo se è cambiato.
  {
    const r = await http("GET", "/api/library/revision", { jar });
    const rev = r.json?.revision;
    const isHex32 = typeof rev === "string" && /^[0-9a-f]{32}$/.test(rev);
    record(
      "GET /api/library/revision (auth) → 200 + revision hex32",
      r.status === 200 && isHex32,
      `status=${r.status}, revision=${rev ?? "n/a"}`,
    );

    // Stabilità: due chiamate consecutive danno lo stesso token (la
    // cache in-process di 30s lo garantisce).
    const r2 = await http("GET", "/api/library/revision", { jar });
    record(
      "GET /api/library/revision → token stabile fra due chiamate",
      r2.status === 200 && r2.json?.revision === rev,
      `status=${r2.status}, revision=${r2.json?.revision ?? "n/a"}`,
    );
  }

  // ── 4c. GET /api/library/revision senza cookie → 401 ───────────────
  // La libreria è auth-gated come /api/tracks: anche il token lo è.
  {
    const tmpJar = makeJar();
    const r = await http("GET", "/api/library/revision", { jar: tmpJar });
    record(
      "GET /api/library/revision (no cookie) → 401",
      r.status === 401,
      `status=${r.status}`,
    );
  }

  // ── 5. Validazione: register senza email → 400 ─────────────────────
  {
    const r = await http("POST", "/api/auth/register", {
      body: { password: "abcdefgh" },
    });
    if (r.status === 429) {
      skip("POST /api/auth/register (no email) → 400", RATE_LIMIT_HINT);
    } else {
      record(
        "POST /api/auth/register (no email) → 400",
        r.status === 400,
        `status=${r.status}`,
      );
    }
  }

  // ── 6. Validazione: register con password 6 char → 400 ────────────
  {
    const r = await http("POST", "/api/auth/register", {
      body: { email: `bad-${Date.now()}@chaos.test`, password: "abc" },
    });
    if (r.status === 429) {
      skip("POST /api/auth/register (password corta) → 400", RATE_LIMIT_HINT);
    } else {
      record(
        "POST /api/auth/register (password corta) → 400",
        r.status === 400,
        `status=${r.status}`,
      );
    }
  }

  // ── 7. Validazione: register email malformata → 400 ────────────────
  {
    const r = await http("POST", "/api/auth/register", {
      body: { email: "not-an-email", password: "abcdefgh" },
    });
    if (r.status === 429) {
      skip("POST /api/auth/register (email malformata) → 400", RATE_LIMIT_HINT);
    } else {
      record(
        "POST /api/auth/register (email malformata) → 400",
        r.status === 400,
        `status=${r.status}`,
      );
    }
  }

  // ── 8. GET /api/tracks (auth) → 200 + array ────────────────────────
  let firstTrackId;
  let trackIds = [];
  {
    const r = await http("GET", "/api/tracks", { jar });
    const isArray = Array.isArray(r.json);
    if (isArray) {
      trackIds = r.json.map((t) => t.id);
      if (r.json.length > 0) firstTrackId = r.json[0].id;
    }
    record(
      "GET /api/tracks (auth) → 200 + array",
      r.status === 200 && isArray,
      `status=${r.status}, count=${isArray ? r.json.length : "n/a"}`,
    );
  }

  // ── 8b. GET /api/playlists/pirate-day (edizione attiva) ────────────
  // Serve a due cose:
  //   - scegliere un brano "favoritabile" per i test CRUD sui preferiti
  //     (i brani del pirate day rispondono 403 per design);
  //   - i check del Pirate Day in fondo allo smoke test.
  let pirateDay = null;
  let pirateDayStatus = 0;
  {
    const r = await http("GET", "/api/playlists/pirate-day", { jar });
    pirateDayStatus = r.status;
    if (r.status === 200) pirateDay = r.json;
  }
  const pirateDayTrackIds = new Set(
    pirateDay && Array.isArray(pirateDay.items)
      ? pirateDay.items.map((t) => t.id)
      : [],
  );
  // Primo brano che si può mettere nei preferiti (non è del pirate day).
  const favoritableTrackId = trackIds.find((id) => !pirateDayTrackIds.has(id));

  // ── 9. GET /api/tracks senza cookie → 401 ──────────────────────────
  {
    const tmpJar = makeJar();
    const r = await http("GET", "/api/tracks", { jar: tmpJar });
    record(
      "GET /api/tracks (no cookie) → 401",
      r.status === 401,
      `status=${r.status}`,
    );
  }

  // ── 10. GET /api/tracks/:id (id inesistente) → 404 ────────────────
  if (userId) {
    const r = await http("GET", "/api/tracks/9999999", { jar });
    record(
      "GET /api/tracks/9999999 → 404",
      r.status === 404,
      `status=${r.status}`,
    );
  }

  // ── 11. Range request su uno stream (id inesistente) → 404 ─────────
  {
    const r = await http("GET", "/api/tracks/9999999/stream", { jar });
    record(
      "GET /api/tracks/9999999/stream → 404",
      r.status === 404,
      `status=${r.status}`,
    );
  }

  // ── 11b. Range request su uno stream REALE → 206 + Content-Range ────
  // Regressione: il server dichiarava `Accept-Ranges: bytes` ma ignorava
  // l'header Range (usava fs.createReadStream().pipe(res)), quindi ogni
  // seek riscaricava l'intero MP3. Ora deve rispondere 206 parziale.
  if (firstTrackId) {
    const r = await http("GET", `/api/tracks/${firstTrackId}/stream`, {
      jar,
      raw: true,
      headers: { Accept: "*/*", Range: "bytes=0-99" },
    });
    const cr = r.resHeaders?.["content-range"];
    const cl = r.resHeaders?.["content-length"];
    record(
      `GET /api/tracks/${firstTrackId}/stream (Range: bytes=0-99) → 206`,
      r.status === 206 &&
        typeof cr === "string" &&
        cr.startsWith("bytes 0-99/") &&
        Number(cl) === 100 &&
        r.bytes === 100,
      `status=${r.status}, content-range=${cr ?? "n/a"}, content-length=${cl ?? "n/a"}, bytes=${r.bytes}`,
    );

    // Senza Range: risposta completa 200, lunghezza = dimensione del file.
    // Timeout alto: è un download da 15+ MB, il default (10s) lo taglia.
    const r2 = await http("GET", `/api/tracks/${firstTrackId}/stream`, {
      jar,
      raw: true,
      headers: { Accept: "*/*" },
      timeoutMs: 90_000,
    });
    const cl2 = r2.resHeaders?.["content-length"];
    record(
      `GET /api/tracks/${firstTrackId}/stream (senza Range) → 200 completo`,
      r2.status === 200 &&
        typeof cl2 === "string" &&
        Number(cl2) > 0 &&
        r2.bytes === Number(cl2),
      `status=${r2.status}, content-length=${cl2 ?? "n/a"}, bytes=${r2.bytes}`,
    );
  }

  // ── 11c. GET /api/tracks/:id/waveform → 200 con base64 (o 404) ─────
  // I picchi della waveform sono generati dallo scan con il decoder WASM
  // mpg123. Se il brano non è ancora stato processato il file non esiste
  // e la risposta è un 404 legittimo: il frontend mostra il fallback.
  if (firstTrackId) {
    const r = await http("GET", `/api/tracks/${firstTrackId}/waveform`, { jar });
    const wf = r.json?.waveform;
    const isBase64 = typeof wf === "string" && /^[A-Za-z0-9+/=]+$/.test(wf);
    record(
      `GET /api/tracks/${firstTrackId}/waveform → 200 (base64) o 404 se non generata`,
      r.status === 200
        ? isBase64 && Buffer.from(wf, "base64").length > 0
        : r.status === 404,
      `status=${r.status}, bytes=${wf ? Buffer.from(wf, "base64").length : "n/a"}`,
    );
  }

  // ── 12. GET /api/favorites (vuoto) → 200 + array vuoto ─────────────
  {
    const r = await http("GET", "/api/favorites", { jar });
    const isArray = Array.isArray(r.json);
    record(
      "GET /api/favorites (utente nuovo) → 200 + []",
      r.status === 200 && isArray && r.json.length === 0,
      `status=${r.status}, count=${isArray ? r.json.length : "n/a"}`,
    );
  }

  // ── 13. POST /api/favorites/:trackId (solo se ci sono tracks) ──────
  // Si usa un brano NON del pirate day: quelli rispondono 403 per design
  // (invariante I3) e falserebbero il test CRUD.
  if (favoritableTrackId) {
    const r = await http("POST", `/api/favorites/${favoritableTrackId}`, { jar });
    record(
      `POST /api/favorites/${favoritableTrackId} → 204`,
      r.status === 204,
      `status=${r.status}`,
    );

    // ── 14. GET /api/favorites ora contiene il track ─────────────────
    const r2 = await http("GET", "/api/favorites", { jar });
    const contains =
      Array.isArray(r2.json) && r2.json.some((t) => t.id === favoritableTrackId);
    record(
      "GET /api/favorites contiene il track aggiunto",
      r2.status === 200 && contains,
      `status=${r2.status}`,
    );

    // ── 15. Idempotenza: POST di nuovo lo stesso track → 204 ─────────
    const r3 = await http("POST", `/api/favorites/${favoritableTrackId}`, { jar });
    record(
      `POST /api/favorites/${favoritableTrackId} (idempotente) → 204`,
      r3.status === 204,
      `status=${r3.status}`,
    );

    // ── 16. DELETE /api/favorites/:trackId → 204 ────────────────────
    const r4 = await http("DELETE", `/api/favorites/${favoritableTrackId}`, { jar });
    record(
      `DELETE /api/favorites/${favoritableTrackId} → 204`,
      r4.status === 204,
      `status=${r4.status}`,
    );

    // ── 17. DELETE di un track non in favorites → 204 (idempotente) ──
    const r5 = await http("DELETE", `/api/favorites/${favoritableTrackId}`, { jar });
    record(
      `DELETE /api/favorites/${favoritableTrackId} (idempotente) → 204`,
      r5.status === 204,
      `status=${r5.status}`,
    );
  } else {
    skip("Add/get/delete favorite", "nessun brano favoritabile");
  }

  // ── 18. GET /api/playlists/show-list → 200 + items ────────────────
  {
    const r = await http("GET", "/api/playlists/show-list", { jar });
    const okShape =
      r.status === 200 &&
      typeof r.json?.title === "string" &&
      Array.isArray(r.json?.items);
    record(
      "GET /api/playlists/show-list → 200 + {title, items}",
      okShape,
      `status=${r.status}`,
    );
  }

  // ── 19. GET /api/playlists/pirate-day → 200 oppure 404 ────────────
  {
    const r = await http("GET", "/api/playlists/pirate-day", { jar });
    const expected = r.status === 200 || r.status === 404;
    record(
      "GET /api/playlists/pirate-day → 200|404 (attivo o scaduto)",
      expected,
      `status=${r.status}`,
    );
  }

  // ── 20. GET /api/notifications → 200 + storico paginato ───────────
  let firstNotificationId;
  {
    const r = await http("GET", "/api/notifications", { jar });
    const okShape =
      r.status === 200 &&
      Array.isArray(r.json?.items) &&
      typeof r.json?.total === "number" &&
      typeof r.json?.unreadCount === "number";
    if (okShape && r.json.items.length > 0) firstNotificationId = r.json.items[0].id;
    record(
      "GET /api/notifications → 200 + {items, total, unreadCount}",
      okShape,
      `status=${r.status}, count=${okShape ? r.json.items.length : "n/a"}`,
    );
  }

  // ── 21. POST /api/notifications/read-all → 204 ────────────────────
  {
    const r = await http("POST", "/api/notifications/read-all", { jar });
    record(
      "POST /api/notifications/read-all → 204",
      r.status === 204,
      `status=${r.status}`,
    );

    // ── 22. Dopo read-all: tutto letto, MA lo storico resta ───────
    const r2 = await http("GET", "/api/notifications", { jar });
    const items = Array.isArray(r2.json?.items) ? r2.json.items : [];
    const allRead = items.every((n) => n.read === true);
    record(
      "GET /api/notifications → tutte lette dopo read-all",
      r2.status === 200 && allRead && (r2.json?.unreadCount ?? -1) === 0,
      `status=${r2.status}, unreadCount=${r2.json?.unreadCount}, items=${items.length}`,
    );
    record(
      "GET /api/notifications → lo storico non sparisce",
      r2.status === 200 &&
        items.length === Math.min(r2.json?.total ?? 0, r2.json?.limit ?? 20),
      `status=${r2.status}, items=${items.length}, total=${r2.json?.total}`,
    );
  }

  // ── 23. POST /api/notifications/:id/read (se c'è almeno una) ──────
  if (firstNotificationId !== undefined) {
    const r = await http("POST", `/api/notifications/${firstNotificationId}/read`, { jar });
    record(
      `POST /api/notifications/${firstNotificationId}/read → 204`,
      r.status === 204,
      `status=${r.status}`,
    );
  } else {
    skip("Mark notification read", "no notifications");
  }

  // ── 24. POST /api/notifications senza sessione → 401 ──────────────
  {
    const r = await http("POST", "/api/notifications", {
      body: { body: "notifica di test" },
    });
    record(
      "POST /api/notifications (senza auth) → 401",
      r.status === 401,
      `status=${r.status}`,
    );
  }

  // ── 25. POST /api/notifications come utente non admin → 403 ──────
  {
    const r = await http("POST", "/api/notifications", {
      body: { body: "notifica di test" },
      jar,
    });
    record(
      "POST /api/notifications (non admin) → 403",
      r.status === 403,
      `status=${r.status}`,
    );
  }

  // ── 26. DELETE /api/notifications/:id come non admin → 403 ───────
  if (firstNotificationId !== undefined) {
    const r = await http("DELETE", `/api/notifications/${firstNotificationId}`, { jar });
    record(
      "DELETE /api/notifications/:id (non admin) → 403",
      r.status === 403,
      `status=${r.status}`,
    );
  } else {
    skip("DELETE notification (non admin) → 403", "no notifications");
  }

  // ── 27. Creazione notifica custom come admin → 201 (+ cleanup) ───
  // Richiede SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD: senza credenziali
  // admin il caso viene saltato (non è un fallimento).
  if (SMOKE_ADMIN_EMAIL && SMOKE_ADMIN_PASSWORD) {
    const adminJar = makeJar();
    const login = await http("POST", "/api/auth/login", {
      body: { email: SMOKE_ADMIN_EMAIL, password: SMOKE_ADMIN_PASSWORD },
      jar: adminJar,
    });

    if (login.status !== 200) {
      skip("Notifica custom (admin) → 201", `login admin fallito (status=${login.status})`);
    } else {
      const body = `Notifica di smoke test ${Date.now()}`;
      const created = await http("POST", "/api/notifications", {
        body: { title: "Smoke", body },
        jar: adminJar,
      });
      const createdOk =
        created.status === 201 &&
        created.json?.body === body &&
        created.json?.kind === "CUSTOM";
      record(
        "POST /api/notifications (admin) → 201 + {id, kind:CUSTOM}",
        createdOk,
        `status=${created.status}`,
      );

      if (createdOk) {
        // La notifica broadcast deve comparire nello storico utente.
        const list = await http("GET", "/api/notifications", { jar });
        const items = Array.isArray(list.json?.items) ? list.json.items : [];
        const found = items.some((n) => n.id === created.json.id);
        record(
          "GET /api/notifications → la notifica custom è visibile",
          list.status === 200 && found,
          `status=${list.status}, found=${found ? "yes" : "no"}`,
        );

        // Cleanup: la notifica di test non deve restare in produzione.
        const del = await http("DELETE", `/api/notifications/${created.json.id}`, {
          jar: adminJar,
        });
        record(
          `DELETE /api/notifications/${created.json.id} (admin) → 204`,
          del.status === 204,
          `status=${del.status}`,
        );
      }
    }
  } else {
    skip(
      "Notifica custom (admin) → 201",
      "SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD non impostate",
    );
  }

  // ── 23. Rate limit headers presenti su /login (sanity) ────────────
  {
    const r = await http("POST", "/api/auth/login", {
      body: { email: "x@x.com", password: "x" },
    });
    // Express-rate-limit imposta RateLimit headers quando standardHeaders:true
    const has = r.status === 401 || r.status === 400 || r.status === 429;
    record(
      "POST /api/auth/login (input malformato) → 4xx (no crash)",
      has,
      `status=${r.status}`,
    );
  }

  // ── 24. Logout → 204 + cookie cleared ─────────────────────────────
  {
    const r = await http("POST", "/api/auth/logout", { jar });
    // res.clearCookie() emette una Set-Cookie "token=; ..." con Max-Age=0/Expires passato
    const clearedCookie = r.setCookies.some((c) => /token=;/.test(c));
    record(
      "POST /api/auth/logout → 204 + clear-cookie",
      r.status === 204 && clearedCookie,
      `status=${r.status}, clearedCookie=${clearedCookie ? "yes" : "no"}`,
    );
  }

  // ── 25. POST /api/auth/login con le stesse credenziali → 200 ─────
  //
  // Se il rate limiter ha già bloccato l'IP, questo check salta: la
  // sessione è comunque stata verificata al passo 3/4 (register + /me).
  {
    // La cookie precedente viene conservata: se il re-login viene bloccato
    // dal rate limiter, i check successivi (Pirate Day) devono poter
    // comunque usare la sessione.
    const previousCookie = jar.header();
    jar.clear();
    const r = await http("POST", "/api/auth/login", { body: { email, password }, jar });
    if (r.status === 429) {
      if (previousCookie) jar.setFromHeader(previousCookie);
      skip("POST /api/auth/login (ri-login) → 200 + nuovo cookie", RATE_LIMIT_HINT);
    } else {
      record(
        "POST /api/auth/login (ri-login) → 200 + nuovo cookie",
        r.status === 200 && jar.has(),
        `status=${r.status}`,
      );
    }
  }

  // ── 26. Pirate Day: la show list non contiene i brani del pirate day,
  //        i preferiti li rifiutano (403), shape della risposta ─────────
  //
  // I brani del pirate day sono quelli dell'edizione attiva, recuperati
  // al passo 8b. Senza edizione attiva i check sono saltati: non è un
  // fallimento.
  {
    const pdItems =
      pirateDay && Array.isArray(pirateDay.items) ? pirateDay.items : [];
    const pdIds = pirateDayTrackIds;

    // Shape check della risposta pirate-day
    if (pirateDayStatus === 404) {
      skip("GET /api/playlists/pirate-day → shape {title, curator, items[], endsAt}", "nessuna edizione attiva");
    } else {
      const okShape =
        pirateDayStatus === 200 &&
        typeof pirateDay?.title === "string" &&
        pirateDay?.curator !== null &&
        typeof pirateDay?.curator === "object" &&
        Array.isArray(pdItems) &&
        typeof pirateDay?.endsAt === "string";
      record(
        "GET /api/playlists/pirate-day → shape {title, curator, items[], endsAt}",
        okShape,
        `status=${pirateDayStatus}`,
      );
    }

    // Show list ∩ track(playlist PIRATE_DAY) = ∅
    const sl = await http("GET", "/api/playlists/show-list", { jar });
    const slIds = new Set(
      (Array.isArray(sl.json?.items) ? sl.json.items : []).map((t) => t.id),
    );
    if (pdIds.size === 0) {
      skip("show list ∩ track(PIRATE_DAY) = ∅", "nessuna edizione attiva");
    } else {
      const overlap = [...slIds].filter((id) => pdIds.has(id));
      record(
        "show list ∩ track(PIRATE_DAY) = ∅",
        sl.status === 200 && overlap.length === 0,
        `status=${sl.status}, overlap=${overlap.length}`,
      );
    }

    // I brani del pirate day portano `favoriteable: false`: è il flag con
    // cui il frontend decide di NON mostrare il cuore dei preferiti.
    if (pdIds.size === 0) {
      skip("items pirate day → favoriteable=false", "nessuna edizione attiva");
    } else {
      const notFlagged = pdItems.filter((t) => t.favoriteable !== false);
      record(
        "items pirate day → favoriteable=false",
        notFlagged.length === 0,
        `senza flag=${notFlagged.length}/${pdItems.length}`,
      );
    }

    // I brani della show list sono invece preferitabili: il cuore c'è.
    {
      const slItems = Array.isArray(sl.json?.items) ? sl.json.items : [];
      const flagged = slItems.filter((t) => t.favoriteable === false);
      record(
        "show list → favoriteable≠false",
        flagged.length === 0,
        `flag errati=${flagged.length}/${slItems.length}`,
      );
    }

    // POST /api/favorites/<track pirate day> → 403
    if (pdIds.size === 0) {
      skip("POST /api/favorites/<track pirate day> → 403", "nessuna edizione attiva");
    } else {
      const pdTrackId = [...pdIds][0];
      const r = await http("POST", `/api/favorites/${pdTrackId}`, { jar });
      record(
        `POST /api/favorites/${pdTrackId} (track pirate day) → 403`,
        r.status === 403,
        `status=${r.status}`,
      );
    }

    // GET /api/favorites non contiene track pirate day
    if (pdIds.size === 0) {
      skip("GET /api/favorites senza track pirate day", "nessuna edizione attiva");
    } else {
      const fav = await http("GET", "/api/favorites", { jar });
      const leaked = Array.isArray(fav.json)
        ? fav.json.filter((t) => pdIds.has(t.id))
        : [];
      record(
        "GET /api/favorites senza track pirate day",
        fav.status === 200 && leaked.length === 0,
        `status=${fav.status}, trovati=${leaked.length}`,
      );
    }
  }

  // ── 27. Avatar del curatore: rotta pubblica + no path traversal ────
  //
  // La rotta serve i file in `private/avatars/`. Anche senza edizione
  // attiva deve rispondere 404 con `avatar_not_found` (e non il
  // catch-all `not_found` dell'API): è il segnale che la rotta è montata.
  {
    const missing = await http("GET", "/api/avatars/curator-999999.png");
    record(
      "GET /api/avatars/<inesistente> → 404 avatar_not_found",
      missing.status === 404 && missing.json?.error === "avatar_not_found",
      `status=${missing.status}, error=${missing.json?.error ?? "n/a"}`,
    );

    // Path traversal: il nome viene filtrato dalla whitelist, quindi
    // nessun file fuori dalla directory degli avatar può essere servito.
    // (%2f non viene decodificato nella normalizzazione del path, quindi
    // la richiesta resta sotto /api/avatars/ e non viene risolta altrove.)
    const traversal = await http(
      "GET",
      "/api/avatars/..%2f..%2fetc%2fpasswd",
    );
    record(
      "GET /api/avatars/<path traversal> → 404 avatar_not_found",
      traversal.status === 404 && traversal.json?.error === "avatar_not_found",
      `status=${traversal.status}, error=${traversal.json?.error ?? "n/a"}`,
    );

    // Se l'edizione attiva ha un avatar, deve essere servito come immagine.
    const prefix = "/api/avatars/";
    const avatarUrl = pirateDay?.curator?.avatar;
    if (typeof avatarUrl === "string" && avatarUrl.startsWith(prefix)) {
      const file = avatarUrl.slice(prefix.length);
      const r = await http("GET", `${prefix}${file}`, { raw: true });
      record(
        `GET /api/avatars/${file} → 200 (immagine)`,
        r.status === 200 && r.bytes > 0,
        `status=${r.status}, bytes=${r.bytes}`,
      );
    } else {
      skip(
        "GET /api/avatars/<avatar dell'edizione> → 200",
        "nessun avatar impostato",
      );
    }
  }

  // ── Summary ────────────────────────────────────────────────────────
  const failed = results.filter((r) => !r.ok).length;
  const skippedCount = results.filter((r) => r.skipped).length;
  const passed = results.length - failed - skippedCount;
  console.log(
    `\n[smoke] summary: ${passed}/${passed + failed} passed, ${failed} failed, ${skippedCount} skipped`,
  );

  if (failed > 0) {
    console.error("\n[smoke] FALLIMENTI:");
    for (const r of results.filter((x) => !x.ok)) {
      console.error(`  ✗ ${r.name} — ${r.detail}`);
    }
    process.exitCode = 1;
  } else {
    console.log(`[smoke] ✓ tutti i test passati`);
  }
}

run().catch((err) => {
  console.error(`[smoke] FATAL`, err);
  process.exitCode = 1;
});
