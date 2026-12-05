// Chaos Radio — Prisma client singleton con driver adapter MariaDB
// Prisma 7 richiede driver adapter esplicito per connettersi al DB.
//
// La configurazione viene da `src/lib/dbConfig.js`: UNA sola convenzione
// (DB_* canonici, DATABASE_URL accettato in alternativa, nessuna password
// di fallback nel codice).

import { PrismaClient } from "../generated/prisma/client.ts";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { dbAdapterOptions } from "./lib/dbConfig.js";

// Singleton: in dev con nodemon il modulo viene ricaricato, ma il client va creato una sola volta
// per non saturare il connection pool di MySQL.
const globalForPrisma = globalThis;

function createPrismaClient() {
  const options = dbAdapterOptions();
  console.log("[db.js] env:", {
    DB_HOST: options.host,
    DB_PORT: options.port,
    DB_USER: options.user,
    DB_NAME: options.database,
  });
  const adapter = new PrismaMariaDb(options);
  console.log("[db.js] adapter:", typeof adapter, adapter?.adapterName);

  return new PrismaClient({
    adapter,
    log:
      process.env.NODE_ENV === "production"
        ? ["error"]
        : ["warn", "error"],
  });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export default prisma;
