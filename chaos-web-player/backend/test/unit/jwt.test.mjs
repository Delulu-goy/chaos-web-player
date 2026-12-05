// Chaos Radio — Test unitari: `src/lib/jwt.js`

import "../helpers/env.mjs";

import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { signToken, verifyToken } from "../../src/lib/jwt.js";

const SECRET = process.env.JWT_SECRET;

test("signToken → verifyToken restituisce il payload", () => {
  const token = signToken({
    userId: 42,
    email: "a@test.chaos",
    displayName: "Nome",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  const payload = verifyToken(token);
  assert.equal(payload.userId, 42);
  assert.equal(payload.email, "a@test.chaos");
  assert.equal(payload.displayName, "Nome");
  assert.equal(typeof payload.exp, "number");
  assert.equal(typeof payload.iat, "number");
});

test("il token scade dopo 30 giorni", () => {
  const token = signToken({ userId: 1, email: "a@test.chaos" });
  const payload = verifyToken(token);
  const days = Math.round((payload.exp - payload.iat) / 86400);
  assert.equal(days, 30);
});

test("verifyToken(null) → null", () => {
  assert.equal(verifyToken(null), null);
  assert.equal(verifyToken(undefined), null);
  assert.equal(verifyToken(""), null);
});

test("verifyToken → token firmato con un altro secret = null", () => {
  const forged = jwt.sign({ userId: 1, email: "a@test.chaos" }, "altro-secret-abbastanza-lungo-123456");
  assert.equal(verifyToken(forged), null);
});

// ── alg:none: il classico bypass del JWT ──────────────────────────────
test("verifyToken → token con alg 'none' = null", () => {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ userId: 1, email: "a@test.chaos", iat: 1, exp: 9999999999 }),
  ).toString("base64url");
  const unsigned = `${header}.${payload}.`;
  assert.equal(verifyToken(unsigned), null);
});

test("verifyToken → token con alg diverso da HS256 = null", () => {
  const forged = jwt.sign({ userId: 1, email: "a@test.chaos" }, SECRET, { algorithm: "HS384" });
  assert.equal(verifyToken(forged), null);
});

test("verifyToken → token scaduto = null", () => {
  const expired = jwt.sign(
    { userId: 1, email: "a@test.chaos" },
    SECRET,
    { algorithm: "HS256", expiresIn: -10 },
  );
  assert.equal(verifyToken(expired), null);
});

test("verifyToken → payload con userId non numerico = null", () => {
  const bad = jwt.sign({ userId: "1", email: "a@test.chaos" }, SECRET, { algorithm: "HS256" });
  assert.equal(verifyToken(bad), null);
});

test("verifyToken → payload senza email = null", () => {
  const bad = jwt.sign({ userId: 1 }, SECRET, { algorithm: "HS256" });
  assert.equal(verifyToken(bad), null);
});

test("verifyToken → displayName di tipo sbagliato = null", () => {
  const bad = jwt.sign(
    { userId: 1, email: "a@test.chaos", displayName: 42 },
    SECRET,
    { algorithm: "HS256" },
  );
  assert.equal(verifyToken(bad), null);
});

test("verifyToken → createdAt di tipo sbagliato = null", () => {
  const bad = jwt.sign(
    { userId: 1, email: "a@test.chaos", createdAt: 12345 },
    SECRET,
    { algorithm: "HS256" },
  );
  assert.equal(verifyToken(bad), null);
});

test("verifyToken → payload non oggetto = null", () => {
  const bad = jwt.sign("stringa", SECRET, { algorithm: "HS256" });
  assert.equal(verifyToken(bad), null);
});
