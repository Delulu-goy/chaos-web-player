// Chaos Radio — Accesso al DB per i test di integrazione
//
// Il DB è REALE (MySQL/MariaDB): i test parlano con l'app Express
// montata su una porta effettiva, quindi servono davvero query, vincoli
// unici e cascade.
//
// Si usa lo STESSO client Prisma dell'app (`src/db.js`): due pool
// separati su un server condiviso sono spreco di connessioni, e il pool
// dell'app (non chiuso) tiene vivo il processo: `node --test` non
// terminerebbe mai.
//
// Se il database di test non esiste (o non è raggiungibile) i test di
// integrazione vengono SKIPPATI: la suite unit resta verde e il motivo
// dello skip viene stampato.

import prisma from "../../src/db.js";

let available = null;
let reason = "";

/**
 * Il DB dei test è raggiungibile?
 * @returns {Promise<boolean>}
 */
export async function dbAvailable() {
  if (available !== null) return available;
  try {
    await prisma.user.count();
    available = true;
  } catch (err) {
    available = false;
    reason = err.message?.split("\n")[0] ?? String(err);
  }
  return available;
}

/**
 * Motivo per cui il DB non è disponibile (stringa vuota se lo è).
 * @returns {string}
 */
export function dbUnavailableReason() {
  return reason;
}

/**
 * Chiude il pool (a fine suite): senza, il processo non terminerebbe.
 */
export async function closePrisma() {
  try {
    await prisma.$disconnect();
  } catch {
    /* already disconnected */
  }
}

/**
 * Crea un utente di test con email univoca.
 * @param {object} opts
 * @returns {Promise<{id: number, email: string, password: string}>}
 */
export async function createUser({ email, password = "Password123!", displayName = null } = {}) {
  const bcrypt = (await import("bcrypt")).default;
  const finalEmail = email ?? `test-${Date.now()}-${Math.floor(Math.random() * 1e6)}@test.chaos`;
  const hash = await bcrypt.hash(password, 4); // cost 4: i test non devono essere lenti
  const user = await prisma.user.create({
    data: { email: finalEmail, passwordHash: hash, displayName },
  });
  return { id: user.id, email: finalEmail, password };
}

/**
 * Elimina un utente di test e tutto ciò che gli appartiene (cascade).
 * @param {number} userId
 */
export async function deleteUser(userId) {
  await prisma.user.deleteMany({ where: { id: userId } });
}

/**
 * Crea un brano fittizio (non serve che il file esista, salvo i test
 * che provano lo stream).
 * @param {object} opts
 * @returns {Promise<object>} record Track
 */
export async function createTrack({ filePath, title = "Test Track", artist = "Test Artist" } = {}) {
  return prisma.track.create({
    data: {
      filePath: filePath ?? `test/audio/test-${Date.now()}-${Math.random().toString(36).slice(2)}.mp3`,
      title,
      artist,
      durationSeconds: 100,
      addedAt: new Date(),
    },
  });
}

/**
 * Elimina un brano di test.
 * @param {number} trackId
 */
export async function deleteTrack(trackId) {
  await prisma.track.deleteMany({ where: { id: trackId } });
}

/**
 * Crea una playlist di test.
 * @param {object} opts
 */
export async function createPlaylist({
  slug,
  kind = "SHOW",
  title = "Test Playlist",
  startsAt = null,
  endsAt = null,
  items = [],
  ...rest
}) {
  const data = { slug, title, kind, startsAt, endsAt, ...rest };
  // Prisma rifiuta una create vuota su una relazione: si omette il campo.
  if (items.length > 0) {
    data.items = items.map((i) => ({ trackId: i.trackId, position: i.position }));
  }
  return prisma.playlist.create({ data });
}

/**
 * Elimina una playlist di test.
 * @param {number} playlistId
 */
export async function deletePlaylist(playlistId) {
  await prisma.playlist.deleteMany({ where: { id: playlistId } });
}

/**
 * Crea una notifica di test.
 * @param {object} opts
 */
export async function createNotification({ title = null, body = "Test", userId = null, kind = "CUSTOM", meta = null, dedupeKey = null }) {
  return prisma.notification.create({
    data: { title, body, userId, kind, meta, dedupeKey },
  });
}

/**
 * Elimina tutte le notifiche di test.
 */
export async function deleteAllNotifications() {
  await prisma.notification.deleteMany({});
}

export { prisma };
