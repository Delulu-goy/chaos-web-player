// Chaos Radio — Test di integrazione: /api/auth
//
// Copre la matrice auth: 201/200/204/400/401/404/409 e i cookie.

import "../helpers/env.mjs";

import test, { before, after } from "node:test";
import assert from "node:assert/strict";

import { setupSuite, registerAndLogin, makeJar, http } from "../helpers/suite.mjs";
import { deleteUser } from "../helpers/db.mjs";

let suite;
before(async () => {
  suite = await setupSuite();
});
after(async () => {
  await suite.close();
});

const T = (name, fn) => test(name, { skip: suite?.skip ?? false }, fn);

T("POST /api/auth/register → 201 + cookie di sessione", async () => {
  const jar = makeJar();
  const email = `reg-${Date.now()}@test.chaos`;
  const res = await http(suite.baseUrl, "POST", "/api/auth/register", {
    jar,
    body: { email, password: "Password123!", displayName: "Nuovo" },
  });
  assert.equal(res.status, 201);
  assert.equal(res.json.user.email, email);
  assert.equal(res.json.user.displayName, "Nuovo");
  assert.equal(jar.has(), true, "il cookie di sessione deve essere impostato");
});

T("POST /api/auth/register → email duplicata = 409 SENza rivelare la colonna (B-06)", async () => {
  const { email, password } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "POST", "/api/auth/register", {
    body: { email, password },
  });
  assert.equal(res.status, 409);
  assert.equal(res.json.error, "conflict");
  // Il corpo non deve contenere il nome della colonna/indice del DB.
  assert.equal(
    JSON.stringify(res.json).toLowerCase().includes("email"),
    false,
    "il 409 non deve rivelare il campo del DB: " + res.text,
  );
  assert.equal(res.json.details, undefined, "nessun dettaglio sul 409");
});

T("POST /api/auth/login → 200 + cookie", async () => {
  const { email, password } = await registerAndLogin(suite.baseUrl);
  const jar = makeJar();
  const res = await http(suite.baseUrl, "POST", "/api/auth/login", {
    jar,
    body: { email, password },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.user.email, email);
  assert.equal(jar.has(), true);
});

T("POST /api/auth/login → password sbagliata = 401", async () => {
  const { email } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "POST", "/api/auth/login", {
    body: { email, password: "Sbagliata123!" },
  });
  assert.equal(res.status, 401);
  assert.equal(res.json.error, "unauthorized");
});

T("POST /api/auth/login → utente inesistente = 401 (non 500)", async () => {
  const res = await http(suite.baseUrl, "POST", "/api/auth/login", {
    body: { email: "nessuno@test.chaos", password: "Password123!" },
  });
  assert.equal(res.status, 401);
  assert.equal(res.json.error, "unauthorized");
});

// ── B-02: input non-string → 400, non 500 ────────────────────────────
T("POST /api/auth/login → email numerica = 400 (non 500)", async () => {
  const res = await http(suite.baseUrl, "POST", "/api/auth/login", {
    body: { email: 12345, password: "Password123!" },
  });
  assert.equal(res.status, 400, "atteso 400, ottenuto " + res.status + ": " + res.text);
  assert.equal(res.json.error, "validation");
});

T("POST /api/auth/login → email oggetto = 400 (non 500)", async () => {
  const res = await http(suite.baseUrl, "POST", "/api/auth/login", {
    body: { email: { a: 1 }, password: "Password123!" },
  });
  assert.equal(res.status, 400);
});

T("POST /api/auth/login → password numerica = 400 (non 500)", async () => {
  const res = await http(suite.baseUrl, "POST", "/api/auth/login", {
    body: { email: "a@test.chaos", password: 987654321 },
  });
  assert.equal(res.status, 400);
});

T("POST /api/auth/login → array nel body = 400 (non 500)", async () => {
  const res = await http(suite.baseUrl, "POST", "/api/auth/login", {
    body: [],
  });
  assert.equal(res.status, 400);
});

T("POST /api/auth/register → email non-string = 400 (non 500)", async () => {
  const res = await http(suite.baseUrl, "POST", "/api/auth/register", {
    body: { email: 42, password: "Password123!" },
  });
  assert.equal(res.status, 400);
});

T("GET /api/auth/me → 401 senza cookie", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/auth/me");
  assert.equal(res.status, 401);
  assert.equal(res.json.error, "unauthorized");
});

T("GET /api/auth/me → 401 con cookie malformato", async () => {
  const res = await http(suite.baseUrl, "GET", "/api/auth/me", {
    headers: { Cookie: "token=non-e-un-jwt" },
  });
  assert.equal(res.status, 401);
});

T("GET /api/auth/me → 200 con sessione valida", async () => {
  const { jar, email } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "GET", "/api/auth/me", { jar });
  assert.equal(res.status, 200);
  assert.equal(res.json.user.email, email);
});

T("POST /api/auth/logout → 204 e cookie rimosso", async () => {
  const { jar } = await registerAndLogin(suite.baseUrl);
  const res = await http(suite.baseUrl, "POST", "/api/auth/logout", { jar });
  assert.equal(res.status, 204);
  const setCookie = (res.resHeaders["set-cookie"] ?? "").toString();
  assert.ok(setCookie.includes("token="), "il logout deve cancellare il cookie");
});

T("il cookie di sessione è httpOnly + sameSite=lax", async () => {
  const jar = makeJar();
  const res = await http(suite.baseUrl, "POST", "/api/auth/register", {
    jar,
    body: { email: `cookie-${Date.now()}@test.chaos`, password: "Password123!" },
  });
  assert.equal(res.status, 201);
  const raw = res.resHeaders["set-cookie"];
  const header = Array.isArray(raw) ? raw.join(";") : String(raw ?? "");
  assert.ok(header.includes("HttpOnly"), "manca HttpOnly: " + header);
  assert.ok(/SameSite=Lax/i.test(header), "manca SameSite=Lax: " + header);
  assert.ok(/Path=\//.test(header), "manca Path=/: " + header);
});
