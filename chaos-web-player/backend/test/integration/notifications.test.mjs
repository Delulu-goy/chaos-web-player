// Chaos Radio — Test di integrazione: /api/notifications
//
// Copre: paginazione, `read-all` chiamato DUE VOLTE (B-05), `:id/read`,
// dedupe 409, admin 403, validazione degli input (B-08).

import "../helpers/env.mjs";

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

import { setupSuite, registerAndLogin, http } from "../helpers/suite.mjs";
import { createNotification, deleteAllNotifications, prisma } from "../helpers/db.mjs";
import { TEST_ADMIN_EMAIL } from "../helpers/env.mjs";

let suite;
before(async () => {
  suite = await setupSuite();
  await deleteAllNotifications();
});
after(async () => {
  await deleteAllNotifications();
  await suite.close();
});

const T = (name, fn) => test(name, { skip: suite?.skip ?? false }, fn);

T("GET /api/notifications → 401 senza sessione", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/notifications");
  assert.equal(res.status, 401);
});

T("GET /api/notifications → items/total/page/limit/unreadCount", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  await createNotification({ title: "T1", body: "B1" });
  await createNotification({ title: "T2", body: "B2" });
  const res = await http(suite.baseUrl, "GET", "/api/notifications", { jar });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json.items));
  assert.equal(typeof res.json.total, "number");
  assert.equal(res.json.page, 0);
  assert.equal(res.json.limit, 20);
  assert.equal(typeof res.json.unreadCount, "number");
});

T("GET /api/notifications → la paginazione CLAMPA page/limit (B-08)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "GET", "/api/notifications?page=-5&limit=999999", { jar });
  assert.equal(res.status, 200);
  assert.equal(res.json.page, 0, "page negativa → 0");
  assert.equal(res.json.limit, 100, "limit sopra il massimo → 100");
});

T("GET /api/notifications → page/limit non numerici non rompono nulla (B-08)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  for (const q of ["page=abc", "limit=abc", "page=1abc", "limit=-1", "page=1.5"]) {
    const res = await http(suite.baseUrl, "GET", `/api/notifications?${q}`, { jar });
    assert.equal(res.status, 200, `query "${q}" → ${res.status}`);
  }
});

T("POST /api/notifications/read-all → 204 e NON 500 alla seconda chiamata (B-05)", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  await createNotification({ title: "RA", body: "B" });
  await createNotification({ title: "RA2", body: "B2" });

  const first = await http(suite.baseUrl, "POST", "/api/notifications/read-all", { jar });
  assert.equal(first.status, 204, "prima chiamata: " + first.text);

  // La seconda chiamata è quella che prima falliva con P2002 (500).
  const second = await http(suite.baseUrl, "POST", "/api/notifications/read-all", { jar });
  assert.equal(second.status, 204, "seconda chiamata: " + second.text);

  const third = await http(suite.baseUrl, "POST", "/api/notifications/read-all", { jar });
  assert.equal(third.status, 204, "terza chiamata: " + third.text);
});

T("read-all → unreadCount torna a 0", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  await createNotification({ title: "UC", body: "B" });
  const before = await http(suite.baseUrl, "GET", "/api/notifications", { jar });
  assert.ok(before.json.unreadCount >= 1);

  await http(suite.baseUrl, "POST", "/api/notifications/read-all", { jar });
  const after = await http(suite.baseUrl, "GET", "/api/notifications", { jar });
  assert.equal(after.json.unreadCount, 0);
});

T("POST /api/notifications/:id/read → 204 e idempotente", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const n = await createNotification({ title: "Singola", body: "B" });
  const first = await http(suite.baseUrl, "POST", `/api/notifications/${n.id}/read`, { jar });
  assert.equal(first.status, 204);
  const second = await http(suite.baseUrl, "POST", `/api/notifications/${n.id}/read`, { jar });
  assert.equal(second.status, 204, "seconda chiamata: " + second.text);
});

T("POST /api/notifications/:id/read → notifica TARGET di un altro utente = 403", async () => {
  const { jar: jarA, user: userA } = await registerAndLogin(suite.baseUrl);
  const { jar: jarB } = await registerAndLogin(suite.baseUrl);
  // Notifica broadcast: visibile a tutti → lettura consentita.
  const broadcast = await createNotification({ title: "Pubblica", body: "B" });
  const okBroadcast = await http(
    suite.baseUrl,
    "POST",
    `/api/notifications/${broadcast.id}/read`,
    { jar: jarB },
  );
  assert.equal(okBroadcast.status, 204, "una notifica broadcast è leggibile da tutti");

  // Notifica target: visibile SOLO al destinatario.
  const targeted = await createNotification({
    title: "Privata",
    body: "B",
    userId: userA.id,
  });
  const res = await http(suite.baseUrl, "POST", `/api/notifications/${targeted.id}/read`, {
    jar: jarB,
  });
  assert.equal(res.status, 403, "atteso 403 per una notifica di un altro utente");
  assert.equal(res.json.error, "forbidden");
});

T("POST /api/notifications → 403 per un utente non admin", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "POST", "/api/notifications", {
    jar,
    body: { body: "ciao" },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.error, "forbidden");
});

T("POST /api/notifications → 201 per un admin", async () => {
  const jar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  const res = await http(suite.baseUrl, "POST", "/api/notifications", {
    jar,
    body: { body: "Notifica di test", title: "Titolo" },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.body, "Notifica di test");
  assert.equal(res.json.kind, "CUSTOM");
});

T("POST /api/notifications → dedupeKey duplicata = 409", async () => {
  const jar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  const key = `dedupe-${Date.now()}`;
  const first = await http(suite.baseUrl, "POST", "/api/notifications", {
    jar,
    body: { body: "Uno", dedupeKey: key },
  });
  assert.equal(first.status, 201, first.text);

  const second = await http(suite.baseUrl, "POST", "/api/notifications", {
    jar,
    body: { body: "Due", dedupeKey: key },
  });
  assert.equal(second.status, 409, second.text);
  assert.equal(second.json.error, "conflict");
});

T("POST /api/notifications → dedupeKey troppo lunga = 400 (non 500) (B-08)", async () => {
  const jar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  const res = await http(suite.baseUrl, "POST", "/api/notifications", {
    jar,
    body: { body: "Troppo lunga", dedupeKey: "x".repeat(500) },
  });
  assert.equal(res.status, 400, "atteso 400, ottenuto " + res.status + ": " + res.text);
  assert.equal(res.json.error, "validation");
});

T("POST /api/notifications → meta non-oggetto = 400 (non 500) (B-08)", async () => {
  const jar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  for (const meta of ["una stringa", 42, true]) {
    const res = await http(suite.baseUrl, "POST", "/api/notifications", {
      jar,
      body: { body: "Meta", meta },
    });
    assert.equal(res.status, 400, `meta=${JSON.stringify(meta)} → ${res.status}`);
  }
});

T("POST /api/notifications → meta oggetto = 201", async () => {
  const jar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  const res = await http(suite.baseUrl, "POST", "/api/notifications", {
    jar,
    body: { body: "Meta ok", meta: { a: 1, b: "x" } },
  });
  assert.equal(res.status, 201, res.text);
  assert.deepEqual(res.json.meta, { a: 1, b: "x" });
});

T("POST /api/notifications → title oggetto = 400 (non \"[object Object]\") (B-08)", async () => {
  const jar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  const res = await http(suite.baseUrl, "POST", "/api/notifications", {
    jar,
    body: { body: "Titolo", title: { a: 1 } },
  });
  // Il title non-oggetto è un errore di validazione, non la stringa
  // "[object Object]" salvata nel DB.
  assert.notEqual(res.status, 201, "un title oggetto non deve essere accettato");
  assert.equal(res.status, 400, res.text);
});

T("POST /api/notifications → userId non numerico = 400 (non 500) (B-08)", async () => {
  const jar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  const res = await http(suite.baseUrl, "POST", "/api/notifications", {
    jar,
    body: { body: "Target", userId: "1abc" },
  });
  assert.equal(res.status, 400, "atteso 400, ottenuto " + res.status + ": " + res.text);
});

T("POST /api/notifications → body mancante = 400", async () => {
  const jar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  const res = await http(suite.baseUrl, "POST", "/api/notifications", { jar, body: {} });
  assert.equal(res.status, 400);
});

T("DELETE /api/notifications/:id → 403 non admin, 204 admin", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const n = await createNotification({ title: "Da cancellare", body: "B" });

  const denied = await http(suite.baseUrl, "DELETE", `/api/notifications/${n.id}`, { jar });
  assert.equal(denied.status, 403);

  const adminJar = (await registerAndLogin(suite.baseUrl, { email: TEST_ADMIN_EMAIL })).jar;
  const ok = await http(suite.baseUrl, "DELETE", `/api/notifications/${n.id}`, { jar: adminJar });
  assert.equal(ok.status, 204, ok.text);

  const gone = await prisma.notification.findUnique({ where: { id: n.id } });
  assert.equal(gone, null);
});
