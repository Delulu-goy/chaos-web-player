// Chaos Radio — Bootstrap dell'ambiente per i test
//
// Da importare PRIMA di qualsiasi modulo che legga `process.env` al
// boot (in particolare `src/lib/jwt.js`, che legge JWT_SECRET).
//
// I test girano su un DB REALE (MySQL) ma su un database DEDICATO
// (`chaos_radio_test`): il database di sviluppo resta intatto e i test
// possono creare/cancellare righe senza timori.
//
// Nessuna dipendenza: solo `node --test`.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "../../scripts/_shared.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(__dirname, "../..");

// ── 1. .env del backend (se esiste) ──────────────────────────────────
// `loadEnv` non sovrascrive le env già presenti: quelle passate dalla
// shell (CI, test runner) hanno la precedenza.
loadEnv();

// ── 2. DB di test ────────────────────────────────────────────────────
// `TEST_DB_NAME` permette di puntare a un altro schema; il default è
// `chaos_radio_test`. Se il DB di test non esiste i test di integrazione
// vengono SKIPPATI (vedi helpers/db.mjs) invece di fallire: su una
// macchina senza MySQL la suite unit resta comunque verde.
const TEST_DB_NAME = process.env.TEST_DB_NAME ?? "chaos_radio_test";

// Il database di test: `DB_NAME` sovrascrive il campo "database" della
// DATABASE_URL (le env `DB_*` hanno la precedenza campo per campo,
// vedi src/lib/dbConfig.js). Basta quindi impostare DB_NAME.
process.env.DB_NAME = TEST_DB_NAME;

// ── 3. JWT ───────────────────────────────────────────────────────────
// `src/lib/jwt.js` legge il secret al boot e rifiuta secret < 32 char.
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET =
    "test-secret-non-usare-in-produzione-0123456789abcdef0123456789abcdef";
}

// ── 4. Ambiente di test ──────────────────────────────────────────────
// "test" e non "development": con NODE_ENV=production il cookie diventa
// `secure` e su http://localhost il browser lo rifiuterebbe; "test" tiene
// il comportamento di sviluppo senza attivare i limiti di produzione.
process.env.NODE_ENV = process.env.TEST_NODE_ENV ?? "test";

// ── 5. Rate limit ────────────────────────────────────────────────────
// Nei test il rate limit deve essere spento: altrimenti il test di
// registrazione/login consuma la quota e i test successivi prendono 429
// (fallimento falso). Il comportamento del limiter è verificato a parte
// (test/unit/rateLimit.test.mjs).
process.env.AUTH_RATE_LIMIT_MAX = "10000";
process.env.NOTIFICATIONS_RATE_LIMIT_MAX = "10000";

// ── 6. Admin ─────────────────────────────────────────────────────────
// L'admin dei test: `isAdmin` legge la lista da ADMIN_EMAILS.
export const TEST_ADMIN_EMAIL = process.env.TEST_ADMIN_EMAIL ?? "admin@test.chaos";
process.env.ADMIN_EMAILS = TEST_ADMIN_EMAIL;

// ── 7. Chiave di debug ───────────────────────────────────────────────
export const TEST_DEBUG_KEY = "test-debug-key-0123456789";
process.env.DEBUG_KEY = TEST_DEBUG_KEY;

// ── 8. Percorsi ───────────────────────────────────────────────────────
// Il Pirate Day sta in una cartella di test DENTRO di MUSIC_DIR: la
// regola "PIRATE_DAY_DIR dentro MUSIC_DIR" deve valere anche qui, altrimenti
// i test non riproducono la configurazione di produzione.
process.env.MUSIC_DIR = process.env.TEST_MUSIC_DIR ?? path.join(BACKEND_ROOT, "private/audio");
process.env.COVERS_DIR = process.env.TEST_COVERS_DIR ?? path.join(BACKEND_ROOT, "private/covers");
process.env.WAVEFORMS_DIR = process.env.TEST_WAVEFORMS_DIR ?? path.join(BACKEND_ROOT, "private/waveforms");
process.env.AVATARS_DIR = process.env.TEST_AVATARS_DIR ?? path.join(BACKEND_ROOT, "private/avatars");
process.env.PIRATE_DAY_DIR = process.env.TEST_PIRATE_DAY_DIR ?? path.join(process.env.MUSIC_DIR, "pirate-day");

export { TEST_DB_NAME };
