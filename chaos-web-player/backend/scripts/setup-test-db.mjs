// Chaos Radio — Prepara il database per i test di integrazione
//
// Crea il database di test (di default `chaos_radio_test`) e ci applica
// le migration. Idempotente: si può rieseguire senza effetti.
//
// Uso:
//   node --env-file-if-exists=.env scripts/setup-test-db.mjs
//   TEST_DB_NAME=altro_nome node scripts/setup-test-db.mjs
//
// Nota: i test NON usano il database di sviluppo (`chaos_radio`): hanno
// un database dedicato, così possono creare e cancellare righe senza
// toccare i dati veri.
//
// Due modi per arrivarci, perché gli ambienti hanno permessi diversi:
//
//  1. il database di test ESISTE già → ci si connette e basta. È il caso
//     della CI: il database è creato come root (l'image MySQL dà a
//     `chaos_app` i diritti SOLO sul database di sviluppo, quindi non
//     potrebbe crearlo) e poi le migration le applica `chaos_app` con i
//     permessi che gli sono stati concessi su quello.
//
//  2. il database di test NON esiste → si prova a crearlo. Serve un
//     utente con il privilegio CREATE globale: in locale lo ha
//     (`GRANT ALL ON *.*`), in CI no.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createConnection } from "mariadb";
import { loadEnv } from "./_shared.mjs";
import { dbConfig } from "../src/lib/dbConfig.js";
import { splitStatements } from "./lib/sql.mjs";
import { listMigrations } from "./apply-migrations.mjs";

loadEnv();

const TEST_DB_NAME = process.env.TEST_DB_NAME ?? "chaos_radio_test";
const ALREADY_EXISTS = new Set([
  "ER_DUP_FIELDNAME",
  "ER_DUP_KEYNAME",
  "ER_FK_DUP_NAME",
  "ER_TABLE_EXISTS_ERROR",
  "ER_DUP_ENTRY",
]);

const cfg = dbConfig();
const { database, ...serverCfg } = cfg;

// ── Tutto il resto del file è dentro `main()` ────────────────────────
//
// Il motivo: in CI un errore qui deve essere VISIBILE nelle annotazioni
// del check (GitHub mostra solo `::error::` e l'ultima riga del log).
// Senza questo wrapper l'errore resterebbe nel log grezzo.

async function main() {
  // ── 1. Il database di test esiste? ────────────────────────────────
  process.env.DB_NAME = TEST_DB_NAME;
  const testCfg = dbConfig();

  let exists = true;
  try {
    const probe = await createConnection({ ...testCfg, connectTimeout: 15000 });
    await probe.end();
  } catch (err) {
    exists = false;
    console.log(
      `[setup-test-db] ${TEST_DB_NAME} non raggiungibile (${err.code ?? err.message}): provo a crearlo`,
    );
  }

  // ── 2. Se non esiste, crearlo (ci vuole il privilegio CREATE) ─────
  if (!exists) {
    const conn = await createConnection({ ...serverCfg, connectTimeout: 15000 });
    try {
      await conn.query(
        `CREATE DATABASE IF NOT EXISTS \`${TEST_DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      );
      console.log(`[setup-test-db] database ${TEST_DB_NAME} creato`);
    } finally {
      await conn.end();
    }
  } else {
    console.log(`[setup-test-db] database ${TEST_DB_NAME} già presente`);
  }

  // ── 3. Applicare le migration (stesso runner idempotente del deploy) ─
  const conn = await createConnection({ ...testCfg, connectTimeout: 15000 });
  try {
    await conn.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name VARCHAR(191) NOT NULL,
         applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
         PRIMARY KEY (name)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );

    const applied = new Set();
    const rows = await conn.query("SELECT name FROM schema_migrations");
    for (const r of rows) applied.add(String(r.name));

    for (const migration of listMigrations()) {
      if (applied.has(migration.name)) continue;
      const sql = fs.readFileSync(migration.file, "utf8");
      for (const statement of splitStatements(sql)) {
        try {
          await conn.query(statement);
        } catch (err) {
          if (ALREADY_EXISTS.has(err.code)) continue;
          throw err;
        }
      }
      await conn.query("INSERT IGNORE INTO schema_migrations (name) VALUES (?)", [
        migration.name,
      ]);
      console.log(`[setup-test-db] migration ${migration.name} applicata`);
    }
    console.log("[setup-test-db] ✓ done");
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  // `::error::` → l'errore compare nelle annotazioni del check su
  // GitHub (e non solo nel log grezzo).
  console.error(`::error::setup-test-db fallito: ${err.code ?? ""} ${err.message}`);
  console.error(err);
  process.exitCode = 1;
});
