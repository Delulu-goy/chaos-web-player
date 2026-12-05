// Test connessione MySQL diretta.
//
// Usa il driver `mariadb` (dipendenza di produzione) e la configurazione
// condivisa `src/lib/dbConfig.js`: prima usava `mysql2`, che NON è una
// dipendenza del progetto (lo script non poteva funzionare) e una password
// hardcoded.
//
// Uso:
//   node --env-file=.env test-conn.mjs

import { createConnection } from "mariadb";
import { loadEnv } from "./scripts/_shared.mjs";
import { dbConfig } from "./src/lib/dbConfig.js";

loadEnv();

const conn = await createConnection({
  ...dbConfig(),
  connectTimeout: 10000,
});

try {
  const rows = await conn.query("SELECT VERSION() AS v, DATABASE() AS db");
  const row = Array.isArray(rows) ? rows[0] : rows;
  console.log("MySQL OK:", row);
} finally {
  await conn.end();
}
