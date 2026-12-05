// Chaos Radio — Factory del client Prisma per gli script CLI
//
// Gli script one-shot (scan, pirate-day, pirate-day-init, seed) non vogliono
// l'app Express in vita: creano il loro client Prisma 7 con il driver
// adapter MariaDB e lo chiudono a fine run.
//
// La configurazione viene da `src/lib/dbConfig.js` (stessa del backend):
// niente password di fallback, niente doppia convenzione.
//
// Nota: questo modulo importa il client Prisma, che è un file .ts → gli
// script che lo usano devono girare con `--experimental-strip-types`
// (o su Node >= 22.18, dove lo strip dei types è attivo di default).
// `smoke-test.mjs` NON lo importa: tocca solo l'API HTTP.

import { PrismaClient } from "../../generated/prisma/client.ts";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { dbAdapterOptions } from "../../src/lib/dbConfig.js";

/**
 * Crea un client Prisma 7 con driver adapter MariaDB.
 * @returns {import("@prisma/client").PrismaClient}
 */
export function makePrisma() {
  const adapter = new PrismaMariaDb(dbAdapterOptions());
  return new PrismaClient({ adapter, log: ["warn", "error"] });
}
