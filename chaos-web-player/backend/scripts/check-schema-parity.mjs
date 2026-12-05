// Chaos Radio — Verifica di parità schema ↔ DB (F6.1)
//
// Confronta il modello dichiarato (`prisma/schema.prisma`) con lo
// schema REALE del database (`information_schema`).
//
// Perché serve: su Stellar le migration si applicano a mano da
// phpMyAdmin, che si FERMA al primo errore. La migration `init` ha le
// 6 FK in coda: se una sola fallisce, le altre non vengono mai create.
// E il client Prisma committato seleziona `kind/title/meta/dedupe_key`
// sulle notifiche: se quelle colonne mancano, TUTTE le query di
// notifica falliscono con MySQL 1054 (finding D-02).
//
// Lo script controlla, per ogni tabella del modello:
//   - che la tabella esista;
//   - che tutte le colonne esistano con il tipo giusto e la giusta
//     nullability;
//   - che i PRIMARY KEY esistano e siano quelli dichiarati;
//   - che gli indici esistano;
//   - che le FOREIGN KEY esistano con l'azione di cancellato dichiarata.
//
// Exit code:
//   0 — schema in parità
//   1 — una o più differenze (l'elenco è stampato)
//
// Uso:
//   node --env-file=.env scripts/check-schema-parity.mjs
//   node --env-file=.env scripts/check-schema-parity.mjs --json

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "./_shared.mjs";
import { dbConfig } from "../src/lib/dbConfig.js";

loadEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_FILE = path.resolve(__dirname, "../prisma/schema.prisma");
const AS_JSON = process.argv.includes("--json");

// ── Parsing minimale di schema.prisma ────────────────────────────────
//
// Il file è un DSL piccolo: `model`, `enum`, `@@map`, `@@id`, `@@index`.
// Non serve il parser di Prisma (che non gira su Stellar): basta un
// parser testuale, che qui è verificato dai test.

/**
 * @typedef {object} Column
 * @property {string} name
 * @property {string} type
 * @property {boolean} optional
 * @property {string[]} listFields campi di @map / @default
 */

/**
 * Estrae i modelli (tabelle) dal file schema.prisma.
 *
 * @param {string} source
 * @returns {{models: Array<any>, enums: string[]}}
 */
export function parseSchema(source) {
  const models = [];
  const enums = [];
  const lines = source.split(/\r?\n/);

  let current = null;
  let inEnum = false;
  let enumName = null;

  const flush = () => {
    if (current) models.push(current);
    current = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;

    const modelMatch = /^model\s+(\w+)\s*\{/.exec(line);
    if (modelMatch) {
      flush();
      current = {
        model: modelMatch[1],
        table: modelMatch[1],
        columns: [],
        pk: [],
        indexes: [],
        fks: [],
      };
      continue;
    }

    const enumMatch = /^enum\s+(\w+)\s*\{/.exec(line);
    if (enumMatch) {
      inEnum = true;
      enumName = enumMatch[1];
      enums.push(enumName);
      continue;
    }
    if (inEnum) {
      if (line === "}") {
        inEnum = false;
        enumName = null;
      }
      continue;
    }

    if (!current) continue;
    if (line === "}") {
      flush();
      continue;
    }

    // @@map("users")
    const mapMatch = /^@@map\("([^"]+)"\)/.exec(line);
    if (mapMatch) {
      current.table = mapMatch[1];
      continue;
    }

    // @@id([userId, trackId])
    const idMatch = /^@@id\(\[([^\]]+)\]\)/.exec(line);
    if (idMatch) {
      current.pk = idMatch[1].split(",").map((s) => s.trim());
      continue;
    }

    // @@index([artist])
    const indexMatch = /^@@index\(\[([^\]]+)\]\)/.exec(line);
    if (indexMatch) {
      current.indexes.push(indexMatch[1]);
      continue;
    }

    // Campo: `name Type @map("x") @default(...)`
    const fieldMatch = /^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/.exec(line);
    if (!fieldMatch || line.startsWith("@@")) continue;

    const [, name, type, isList, optional, attrs] = fieldMatch;

    // I campi relazione NON sono colonne: sono solo il lato "uno" della
    // relazione. Le colonne vere sono i campi scalari (e i campi che
    // portano `fields:` nella relazione).
    const relation = /@relation\(([^)]*)\)/.exec(attrs);
    const relationBody = relation ? relation[1] : null;
    const hasFields = relationBody ? /fields:\s*\[/.test(relationBody) : false;

    if (isList || relationBody) {
      // Relazione: nessuna colonna. Se dichiara `fields:`, la FK è
      // registrata sul campo indicato (es. `userId`), non su questo.
      if (relationBody && hasFields) {
        const fields = /fields:\s*\[([^\]]+)\]/.exec(relationBody);
        const refs = /references:\s*\[([^\]]+)\]/.exec(relationBody);
        const onDelete = /onDelete:\s*(\w+)/.exec(relationBody);
        const fkField = fields ? fields[1].split(",")[0].trim() : null;
        if (fkField) {
          current.fks.push({
            field: fkField,
            refModel: type,
            refColumn: refs ? refs[1].split(",")[0].trim() : "id",
            onDelete: onDelete ? onDelete[1] : "NoAction",
          });
        }
      }
      continue;
    }

    const map = /@map\("([^"]+)"\)/.exec(attrs);
    const native = /@db\.(\w+)/.exec(attrs);
    current.columns.push({
      name: map ? map[1] : name,
      field: name,
      type,
      optional: Boolean(optional),
      nativeType: native ? native[1].toLowerCase() : null,
    });
  }
  flush();
  return { models, enums };
}

// ── Lettura dello schema reale ────────────────────────────────────────

/**
 * @param {import("mariadb").Connection} conn
 * @param {string} database
 */
async function readRealSchema(conn, database) {
  // NB: il driver `mariadb` (promise) restituisce l'array delle righe
  // direttamente (non `[rows, meta]`).
  const tables = await conn.query(
    "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
    [database],
  );
  const columns = await conn.query(
    "SELECT table_name AS tbl, column_name AS name, data_type AS type, is_nullable AS nullable, column_default AS def, column_key AS colKey FROM information_schema.columns WHERE table_schema = ? ORDER BY table_name, ordinal_position",
    [database],
  );
  // Le FK in MySQL si leggono da `key_column_usage` (che espone
  // referenced_table_name / referenced_column_name): la vista
  // `constraint_column_usage` dello standard SQL non esiste in MySQL.
  const fks = await conn.query(
    `SELECT kcu.table_name AS tbl, kcu.constraint_name AS name, kcu.column_name AS col,
            kcu.referenced_table_name AS refTable, kcu.referenced_column_name AS refCol,
            rc.delete_rule AS onDelete
       FROM information_schema.key_column_usage kcu
       JOIN information_schema.referential_constraints rc
         ON rc.constraint_name = kcu.constraint_name
        AND rc.constraint_schema = kcu.constraint_schema
      WHERE kcu.table_schema = ? AND kcu.referenced_table_name IS NOT NULL`,
    [database],
  );
  const indexes = await conn.query(
    `SELECT table_name AS tbl, index_name AS name, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS cols
       FROM information_schema.statistics
      WHERE table_schema = ? AND index_name <> 'PRIMARY'
      GROUP BY table_name, index_name`,
    [database],
  );

  const byTable = new Map();
  for (const t of tables) byTable.set(t.name, { columns: [], fks: [], indexes: [] });
  for (const c of columns) {
    byTable.get(c.tbl)?.columns.push(c);
  }
  for (const f of fks) {
    byTable.get(f.tbl)?.fks.push(f);
  }
  for (const i of indexes) {
    byTable.get(i.tbl)?.indexes.push(i);
  }
  return byTable;
}

/**
 * Tipo Prisma → tipo MySQL atteso.
 */
const TYPE_MAP = {
  Int: "int",
  BigInt: "bigint",
  String: "varchar",
  Boolean: "tinyint",
  DateTime: "datetime",
  Json: "json",
  Float: "double",
  Decimal: "decimal",
};

/**
 * Tipo atteso per una colonna.
 * @param {object} col colonna del modello
 * @param {Set<string>} enums nomi degli enum del modello
 * @returns {string|null}
 */
function expectedType(col, enums) {
  // Il tipo nativo esplicito (@db.Text, @db.VarChar, …) vince sempre.
  if (col.nativeType) {
    if (col.nativeType === "text") return "text";
    if (col.nativeType === "varchar") return "varchar";
    if (col.nativeType === "datetime") return "datetime";
    return col.nativeType;
  }
  if (enums.has(col.type)) return "enum";
  return TYPE_MAP[col.type] ?? null;
}

async function main() {
  const cfg = dbConfig();
  // `TEST_DB_NAME` ha la precedenza: il comando può verificare il
  // database di test senza toccare la configurazione (è così che lo usa
  // la CI, dove il database di test ha un nome suo).
  const database = process.env.TEST_DB_NAME ?? cfg.database;
  const { createConnection } = await import("mariadb");
  const conn = await createConnection({
    ...cfg,
    database,
    connectTimeout: 15000,
  });

  const problems = [];
  let checked = 0;

  try {
    const { models, enums } = parseSchema(readFileSync(SCHEMA_FILE, "utf8"));
    const enumNames = new Set(enums);
    const real = await readRealSchema(conn, database);
    const modelTableByName = new Map(models.map((m) => [m.model, m.table]));

    for (const model of models) {
      const table = real.get(model.table);
      if (!table) {
        problems.push(`TABELLA MANCANTE: ${model.table} (model ${model.model})`);
        continue;
      }

      const realColumns = new Map(table.columns.map((c) => [c.name, c]));

      for (const col of model.columns) {
        checked++;
        const realCol = realColumns.get(col.name);
        if (!realCol) {
          problems.push(`COLONNA MANCANTE: ${model.table}.${col.name}`);
          continue;
        }
        const expected = expectedType(col, enumNames);
        if (expected && !String(realCol.type).toLowerCase().startsWith(expected)) {
          problems.push(
            `TIPO DIVERSO: ${model.table}.${col.name} atteso ${expected}, trovato ${realCol.type}`,
          );
        }
        const nullable = String(realCol.nullable).toUpperCase() === "YES";
        if (nullable !== col.optional) {
          problems.push(
            `NULLABILITY DIVERSA: ${model.table}.${col.name} atteso ${col.optional ? "NULL" : "NOT NULL"}, trovato ${nullable ? "NULL" : "NOT NULL"}`,
          );
        }
      }

      // Colonne in eccesso: non sono un errore (il DB può avere indici
      // o colonne aggiunte a mano), ma si segnala per info.
      const modelColumnNames = new Set(model.columns.map((c) => c.name));
      for (const c of table.columns) {
        if (!modelColumnNames.has(c.name)) {
          problems.push(`COLONNA EXTRA (info): ${model.table}.${c.name}`);
        }
      }

      // PRIMARY KEY
      const realPk = table.columns
        .filter((c) => c.colKey === "PRI")
        .map((c) => c.name);
      if (model.pk.length > 0) {
        const expectedPk = model.pk.map((f) => {
          const col = model.columns.find((c) => c.field === f);
          return col ? col.name : f;
        });
        if (expectedPk.join(",") !== realPk.join(",")) {
          problems.push(
            `PK DIVERSA: ${model.table} atteso (${expectedPk.join(",")}), trovato (${realPk.join(",")})`,
          );
        }
      }

      // Indici
      const realIndexCols = new Set(table.indexes.map((i) => i.cols));
      for (const idx of model.indexes) {
        const cols = idx.split(",").map((s) => s.trim());
        const expected = cols
          .map((f) => {
            const col = model.columns.find((c) => c.field === f);
            return col ? col.name : f;
          })
          .join(",");
        if (!realIndexCols.has(expected)) {
          problems.push(`INDICE MANCANTE: ${model.table} (${expected})`);
        }
      }

      // FOREIGN KEY
      for (const fk of model.fks) {
        checked++;
        const column = model.columns.find((c) => c.field === fk.field);
        const columnName = column ? column.name : fk.field;
        const anyFk = table.fks.find((f) => f.col === columnName);
        if (!anyFk) {
          problems.push(
            `FK MANCANTE: ${model.table}.${columnName} → ${fk.refModel}.${fk.refColumn}`,
          );
          continue;
        }
        // La tabella referenziata: il tipo del campo relazione in Prisma
        // è il model di destinazione ("user User @relation(...)").
        const expectedTable = modelTableByName.get(fk.refModel);
        if (expectedTable && anyFk.refTable !== expectedTable) {
          problems.push(
            `FK REFERENZIA DIVERSA: ${model.table}.${columnName} atteso ${expectedTable}, trovato ${anyFk.refTable}`,
          );
        }
        if (
          fk.onDelete &&
          fk.onDelete !== "NoAction" &&
          String(anyFk.onDelete).toUpperCase() !== fk.onDelete.toUpperCase()
        ) {
          problems.push(
            `FK ON DELETE DIVERSO: ${model.table}.${columnName} atteso ${fk.onDelete}, trovato ${anyFk.onDelete}`,
          );
        }
      }
    }
  } finally {
    await conn.end();
  }

  if (AS_JSON) {
    console.log(JSON.stringify({ database, checked, problems }, null, 2));
  } else {
    console.log(`[schema] database=${database} elementi verificati=${checked}`);
    if (problems.length === 0) {
      console.log("[schema] ✓ schema in parità");
    } else {
      console.log(`[schema] ✗ ${problems.length} differenze:`);
      for (const p of problems) console.log(`  - ${p}`);
    }
  }

  process.exitCode = problems.some((p) => !p.includes("(info)")) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("[schema] FATAL", err);
    process.exitCode = 1;
  });
}
