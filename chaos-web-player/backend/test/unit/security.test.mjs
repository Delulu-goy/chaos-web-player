// Chaos Radio — Test unitari: middleware e helper di sicurezza
//
// Raccoglie i test di `admin.js`, `debugKey.js`, `dbConfig.js`,
// `params.js`, `rateLimit.js` ed `error.js`: sono i mattoni su cui
// reggono i guard di sicurezza.

import "../helpers/env.mjs";

import test from "node:test";
import assert from "node:assert/strict";

import { adminEmails, isAdmin } from "../../src/middleware/admin.js";
import { debugKey, debugKeyOk } from "../../src/lib/debugKey.js";
import {
  dbConfig,
  databaseUrl,
  parseDatabaseUrl,
  DbConfigError,
} from "../../src/lib/dbConfig.js";
import {
  parseIdParam,
  parseLimitParam,
  parsePageParam,
} from "../../src/lib/params.js";
import { limitFromEnv } from "../../src/middleware/rateLimit.js";
import { HttpError } from "../../src/middleware/error.js";

// ── admin.js ──────────────────────────────────────────────────────────

test("adminEmails → lista normalizzata (minuscole, senza spazi)", () => {
  const saved = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = "A@x.com , b@x.com,, C@x.com";
  try {
    assert.deepEqual(adminEmails(), ["a@x.com", "b@x.com", "c@x.com"]);
  } finally {
    process.env.ADMIN_EMAILS = saved;
  }
});

test("adminEmails → senza ADMIN_EMAILS la lista è vuota (fail-closed)", () => {
  const saved = process.env.ADMIN_EMAILS;
  delete process.env.ADMIN_EMAILS;
  try {
    assert.deepEqual(adminEmails(), []);
    assert.equal(isAdmin({ email: "qualsiasi@x.com" }), false);
  } finally {
    process.env.ADMIN_EMAILS = saved;
  }
});

test("isAdmin → confronto case-insensitive", () => {
  const saved = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = "boss@x.com";
  try {
    assert.equal(isAdmin({ email: "boss@x.com" }), true);
    assert.equal(isAdmin({ email: "BOSS@x.com" }), true);
    assert.equal(isAdmin({ email: "altro@x.com" }), false);
    assert.equal(isAdmin(null), false);
    assert.equal(isAdmin({}), false);
  } finally {
    process.env.ADMIN_EMAILS = saved;
  }
});

// ── debugKey.js (B-01) ────────────────────────────────────────────────

test("debugKey → assente = null", () => {
  const saved = process.env.DEBUG_KEY;
  delete process.env.DEBUG_KEY;
  try {
    assert.equal(debugKey(), null);
    assert.equal(debugKeyOk("qualunque"), false, "senza chiave la rotta non esiste");
  } finally {
    process.env.DEBUG_KEY = saved;
  }
});

test("debugKeyOk → chiave vuota o spazi = rotta chiusa", () => {
  const saved = process.env.DEBUG_KEY;
  process.env.DEBUG_KEY = "   ";
  try {
    assert.equal(debugKey(), null);
    assert.equal(debugKeyOk("qualunque"), false);
  } finally {
    process.env.DEBUG_KEY = saved;
  }
});

test("debugKeyOk → la chiave giusta passa, quella sbagliata no", () => {
  const saved = process.env.DEBUG_KEY;
  process.env.DEBUG_KEY = "segreto-123";
  try {
    assert.equal(debugKeyOk("segreto-123"), true);
    assert.equal(debugKeyOk("segreto-124"), false);
    assert.equal(debugKeyOk("segreto-12"), false);
    assert.equal(debugKeyOk(""), false);
    assert.equal(debugKeyOk(undefined), false);
    assert.equal(debugKeyOk(null), false);
  } finally {
    process.env.DEBUG_KEY = saved;
  }
});

// ── dbConfig.js (D-04, D-06) ──────────────────────────────────────────

test("parseDatabaseUrl →estrae i campi", () => {
  const cfg = parseDatabaseUrl("mysql://utente:pass@host:3307/mydb");
  assert.equal(cfg.host, "host");
  assert.equal(cfg.port, 3307);
  assert.equal(cfg.user, "utente");
  assert.equal(cfg.password, "pass");
  assert.equal(cfg.database, "mydb");
});

test("parseDatabaseUrl → porta di default 3306", () => {
  assert.equal(parseDatabaseUrl("mysql://u:p@h/db").port, 3306);
});

test("parseDatabaseUrl → URL invalido = DbConfigError", () => {
  assert.throws(() => parseDatabaseUrl("non-una-url"), DbConfigError);
  assert.throws(() => parseDatabaseUrl("mysql://h/"), DbConfigError);
});

test("dbConfig → senza nessuna configurazione = errore esplicito (D-06)", () => {
  assert.throws(() => dbConfig({}), DbConfigError);
  assert.throws(() => dbConfig({}), /Configurazione DB mancante/);
});

test("dbConfig → DB_* da solo funziona (convenzione di produzione)", () => {
  const cfg = dbConfig({
    DB_HOST: "db.example",
    DB_PORT: "3306",
    DB_USER: "u",
    DB_PASSWORD: "p",
    DB_NAME: "n",
  });
  assert.equal(cfg.host, "db.example");
  assert.equal(cfg.user, "u");
  assert.equal(cfg.password, "p");
  assert.equal(cfg.database, "n");
});

test("dbConfig → NESSUNA password di fallback (D-06)", () => {
  const cfg = dbConfig({ DB_USER: "u", DB_NAME: "n" });
  assert.equal(cfg.password, "", "non deve esserci 'devpass' nel codice");
  assert.notEqual(cfg.password, "devpass");
});

test("dbConfig → DATABASE_URL come base, DB_* come override campo per campo", () => {
  const cfg = dbConfig({
    DATABASE_URL: "mysql://u:p@h:3306/db",
    DB_NAME: "altro_db",
  });
  assert.equal(cfg.database, "altro_db", "DB_NAME sovrascrive");
  assert.equal(cfg.host, "h", "il resto viene dalla URL");
  assert.equal(cfg.user, "u");
});

test("databaseUrl → senza override restituisce la URL originale", () => {
  const url = "mysql://u:p@h:3306/db?connection_limit=5";
  assert.equal(databaseUrl({ DATABASE_URL: url }), url);
});

test("databaseUrl → ricostruisce la URL dagli override", () => {
  const url = databaseUrl({
    DATABASE_URL: "mysql://u:p@h:3306/db",
    DB_NAME: "altro",
  });
  assert.ok(url.endsWith("/altro"), url);
  assert.ok(url.startsWith("mysql://u:p@h:3306/"), url);
});

// ── params.js (B-08, B-09) ────────────────────────────────────────────

test("parseIdParam → accetta solo interi completi", () => {
  assert.equal(parseIdParam("12"), 12);
  assert.equal(parseIdParam(" 12 "), 12);
  assert.equal(parseIdParam(12), 12);
  assert.equal(parseIdParam("12abc"), null);
  assert.equal(parseIdParam("1.5"), null);
  assert.equal(parseIdParam("1e3"), null);
  assert.equal(parseIdParam(""), null);
  assert.equal(parseIdParam("  "), null);
  assert.equal(parseIdParam(null), null);
  assert.equal(parseIdParam(undefined), null);
  assert.equal(parseIdParam({}), null);
  assert.equal(parseIdParam([]), null);
  assert.equal(parseIdParam(1.5), null);
});

test("parsePageParam → clamp a [0, MAX]", () => {
  assert.equal(parsePageParam(undefined, 0), 0);
  assert.equal(parsePageParam("3", 0), 3);
  assert.equal(parsePageParam("-1", 0), 0);
  assert.equal(parsePageParam("abc", 0), 0);
  assert.equal(parsePageParam("999999999", 0), 100000);
});

test("parseLimitParam → clamp a [1, 100]", () => {
  assert.equal(parseLimitParam(undefined, 20), 20);
  assert.equal(parseLimitParam("50", 20), 50);
  assert.equal(parseLimitParam("0", 20), 20);
  assert.equal(parseLimitParam("-5", 20), 20);
  assert.equal(parseLimitParam("99999", 20), 100);
});

// ── rateLimit.js (B-10) ───────────────────────────────────────────────

test("limitFromEnv → una env var valida viene usata", () => {
  const saved = process.env.TEST_LIMIT;
  process.env.TEST_LIMIT = "42";
  try {
    assert.equal(limitFromEnv("TEST_LIMIT", 7), 42);
  } finally {
    if (saved === undefined) delete process.env.TEST_LIMIT;
    else process.env.TEST_LIMIT = saved;
  }
});

test("limitFromEnv → '0' e valori negativi NON bloccano tutto (B-10)", () => {
  const saved = process.env.TEST_LIMIT;
  try {
    process.env.TEST_LIMIT = "0";
    assert.equal(limitFromEnv("TEST_LIMIT", 7), 7, '"0" deve cadere sul default');
    process.env.TEST_LIMIT = "-1";
    assert.equal(limitFromEnv("TEST_LIMIT", 7), 7, "un limite negativo bloccherebbe tutto");
    process.env.TEST_LIMIT = "abc";
    assert.equal(limitFromEnv("TEST_LIMIT", 7), 7);
    process.env.TEST_LIMIT = "3.5";
    assert.equal(limitFromEnv("TEST_LIMIT", 7), 7);
  } finally {
    if (saved === undefined) delete process.env.TEST_LIMIT;
    else process.env.TEST_LIMIT = saved;
  }
});

test("limitFromEnv → env var assente = default", () => {
  const saved = process.env.TEST_LIMIT;
  delete process.env.TEST_LIMIT;
  try {
    assert.equal(limitFromEnv("TEST_LIMIT", 7), 7);
  } finally {
    if (saved !== undefined) process.env.TEST_LIMIT = saved;
  }
});

// ── error.js ──────────────────────────────────────────────────────────

test("HttpError → status, code e details", () => {
  const e = new HttpError(400, "validation", { field: "email" });
  assert.equal(e.status, 400);
  assert.equal(e.code, "validation");
  assert.deepEqual(e.details, { field: "email" });
  assert.ok(e instanceof Error);
});
