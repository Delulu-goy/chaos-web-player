// Chaos Radio — Test unitari: `scripts/check-schema-parity.mjs`
//
// Il parser di `schema.prisma` è il cuore della verifica di parità: se
// sbaglia a interpretare il modello, lo script segnala differenze
// inesistenti (o, peggio, non vede quelle vere).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseSchema } from "../../scripts/check-schema-parity.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_FILE = path.resolve(__dirname, "../../prisma/schema.prisma");

test("parseSchema: legge i modelli reali di schema.prisma", () => {
  const { models, enums } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));

  const names = models.map((m) => m.model).sort();
  assert.deepEqual(names, [
    "Favorite",
    "Notification",
    "NotificationRead",
    "Playlist",
    "PlaylistItem",
    "Track",
    "User",
  ]);

  assert.deepEqual(enums.sort(), ["NotificationKind", "PlaylistKind"]);
});

test("parseSchema: rispetta @@map (nome della tabella)", () => {
  const { models } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const user = models.find((m) => m.model === "User");
  assert.equal(user.table, "users");
  const notification = models.find((m) => m.model === "Notification");
  assert.equal(notification.table, "notifications");
});

test("parseSchema: le colonne hanno il nome del DB (@map), non quello del campo", () => {
  const { models } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const user = models.find((m) => m.model === "User");
  const names = user.columns.map((c) => c.name);
  assert.ok(names.includes("password_hash"));
  assert.ok(names.includes("display_name"));
  assert.ok(names.includes("created_at"));
  assert.ok(!names.includes("passwordHash"), "i campi relazione non sono colonne");
});

test("parseSchema: le relazioni NON diventano colonne", () => {
  const { models } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const user = models.find((m) => m.model === "User");
  const names = user.columns.map((c) => c.name);
  for (const rel of ["favorites", "reads", "notifications"]) {
    assert.ok(!names.includes(rel), `la relazione ${rel} non è una colonna`);
  }
});

test("parseSchema: la PK composta è letta dal modello", () => {
  const { models } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const fav = models.find((m) => m.model === "Favorite");
  assert.deepEqual(fav.pk, ["userId", "trackId"]);
  const read = models.find((m) => m.model === "NotificationRead");
  assert.deepEqual(read.pk, ["notificationId", "userId"]);
});

test("parseSchema: le FK sono registrate sul campo che le possiede", () => {
  const { models } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const fav = models.find((m) => m.model === "Favorite");
  const fks = fav.fks.map((f) => f.field).sort();
  assert.deepEqual(fks, ["trackId", "userId"]);

  const notification = models.find((m) => m.model === "Notification");
  const userFk = notification.fks.find((f) => f.field === "userId");
  assert.equal(userFk.refModel, "User");
  assert.equal(userFk.refColumn, "id");
  assert.equal(userFk.onDelete, "Cascade");
});

test("parseSchema: le 7 FK con cascade sono tutte riconosciute", () => {
  const { models } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const total = models.reduce((acc, m) => acc + m.fks.length, 0);
  assert.equal(total, 7, "favorites×2, playlist_items×2, notifications×1, notification_reads×2");
});

test("parseSchema: il tipo nativo esplicito (@db.Text) è registrato", () => {
  const { models } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const notification = models.find((m) => m.model === "Notification");
  const body = notification.columns.find((c) => c.field === "body");
  assert.equal(body.nativeType, "text");
});

test("parseSchema: la nullability è registrata", () => {
  const { models } = parseSchema(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const track = models.find((m) => m.model === "Track");
  const byField = Object.fromEntries(track.columns.map((c) => [c.field, c]));
  assert.equal(byField.title.optional, false);
  assert.equal(byField.year.optional, true);
  assert.equal(byField.coverPath.optional, true);
});
