// Chaos Radio — Test unitari: `src/lib/notifications.js`
//
// `createNotification` è la fonte unica di creazione (API + cron): la
// dedupe con `dedupeKey` rende idempotenti le notifiche "una per
// edizione Pirate Day" e "una per batch di scan".

import "../helpers/env.mjs";

import test from "node:test";
import assert from "node:assert/strict";

import {
  createNotification,
  formatTracksSummary,
  notifyNewTracks,
  notifyPirateDay,
} from "../../src/lib/notifications.js";

/**
 * Client Prisma finto che registra le chiamate.
 */
function fakePrisma() {
  const calls = { findUnique: [], create: [] };
  const existing = { byDedupeKey: new Map() };
  return {
    calls,
    notification: {
      findUnique: async ({ where }) => {
        calls.findUnique.push(where);
        return existing.byDedupeKey.get(where.dedupeKey) ?? null;
      },
      create: async ({ data }) => {
        calls.create.push(data);
        const row = { id: calls.create.length, ...data };
        if (data.dedupeKey) existing.byDedupeKey.set(data.dedupeKey, row);
        return row;
      },
    },
  };
}

test("createNotification → crea la notifica", async () => {
  const prisma = fakePrisma();
  const { notification, created } = await createNotification(prisma, {
    body: "Ciao",
    title: "Titolo",
  });
  assert.equal(created, true);
  assert.equal(notification.body, "Ciao");
  assert.equal(notification.title, "Titolo");
  assert.equal(notification.kind, "CUSTOM");
  assert.equal(notification.userId, null);
});

test("createNotification → con dedupeKey già presente NON ricrea (idempotente)", async () => {
  const prisma = fakePrisma();
  const first = await createNotification(prisma, {
    body: "Uno",
    dedupeKey: "pirate-day:25",
  });
  assert.equal(first.created, true);

  const second = await createNotification(prisma, {
    body: "Due",
    dedupeKey: "pirate-day:25",
  });
  assert.equal(second.created, false, "la seconda creazione deve essere un no-op");
  assert.equal(second.notification.id, first.notification.id);
  assert.equal(prisma.calls.create.length, 1, "una sola INSERT");
});

test("createNotification → senza dedupeKey crea sempre", async () => {
  const prisma = fakePrisma();
  await createNotification(prisma, { body: "Uno" });
  await createNotification(prisma, { body: "Due" });
  assert.equal(prisma.calls.create.length, 2);
});

test("formatTracksSummary → riassume fino a 4 brani", () => {
  const s = formatTracksSummary([
    { title: "A", artist: "X" },
    { title: "B", artist: "Y" },
  ]);
  assert.equal(s, "X — A, Y — B");
});

test("formatTracksSummary → con più di 4 brani dice quanti altri", () => {
  const tracks = Array.from({ length: 6 }, (_, i) => ({
    title: `T${i}`,
    artist: `A${i}`,
  }));
  const s = formatTracksSummary(tracks);
  assert.ok(s.includes("e altri 2"), s);
});

test("notifyNewTracks → crea UNA notifica broadcast per batch", async () => {
  const prisma = fakePrisma();
  await notifyNewTracks(prisma, [
    { id: 1, title: "A", artist: "X" },
    { id: 2, title: "B", artist: "Y" },
  ]);
  assert.equal(prisma.calls.create.length, 1);
  const data = prisma.calls.create[0];
  assert.equal(data.kind, "NEW_TRACKS");
  assert.equal(data.userId, null, "la notifica dei nuovi brani è broadcast");
  assert.ok(data.body.includes("2 nu mix"));
  assert.equal(data.meta.count, 2);
});

test("notifyNewTracks → con lista vuota non crea nulla", async () => {
  const prisma = fakePrisma();
  assert.equal(await notifyNewTracks(prisma, []), null);
  assert.equal(await notifyNewTracks(prisma, null), null);
  assert.equal(prisma.calls.create.length, 0);
});

test("notifyPirateDay → dedupeKey per edizione (una notifica per edizione)", async () => {
  const prisma = fakePrisma();
  const first = await notifyPirateDay(prisma, {
    edition: 25,
    slug: "pirate-day-25",
    endsAt: new Date("2026-01-02T00:00:00.000Z"),
  });
  assert.equal(first.created, true);
  assert.equal(prisma.calls.create[0].dedupeKey, "pirate-day:25");

  const second = await notifyPirateDay(prisma, { edition: 25 });
  assert.equal(second.created, false, "la stessa edizione non crea una seconda notifica");
});

test("notifyPirateDay → meta con edition/slug/endsAt", async () => {
  const prisma = fakePrisma();
  await notifyPirateDay(prisma, {
    edition: 26,
    slug: "pirate-day-26",
    playlistId: 7,
    endsAt: new Date("2026-01-03T00:00:00.000Z"),
  });
  const meta = prisma.calls.create[0].meta;
  assert.equal(meta.edition, 26);
  assert.equal(meta.slug, "pirate-day-26");
  assert.equal(meta.playlistId, 7);
  assert.equal(meta.endsAt, "2026-01-03T00:00:00.000Z");
});
