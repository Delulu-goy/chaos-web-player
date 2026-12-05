// Chaos Radio — Configurazione del database: UNA sola convenzione
//
// Il drift (finding D-04): `prisma7.config.ts` leggeva `DATABASE_URL`
// mentre app e script usavano `DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME`.
// Le due convenzioni non convergevano: `prisma migrate deploy` non
// risolveva il datasource, e la `.env` locale (che usa solo DATABASE_URL)
// funzionava solo per caso, perché i fallback hardcoded in `src/db.js`
// coincidevano con i valori locali.
//
// REGOLA (unica, applicata da questo modulo):
//
//   1. `DATABASE_URL` è la BASE della configurazione.
//   2. Ogni variabile `DB_*` presente SOVRASCRIVE il campo corrispondente
//      della URL (campo per campo, non "tutto o niente"):
//        DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME.
//   3. `DB_*` è la convenzione canonica in produzione (è quella che
//      cPanel espone al processo: vedi deploy/DEPLOY.md) e vale anche
//      da sola, senza DATABASE_URL.
//   4. Se non c'è né DATABASE_URL né DB_* → errore esplicito. NON
//      esistono password di fallback nel codice (finding D-06):
//      `devpass` era committata e usata come fallback RUNTIME, quindi un
//      deploy con la password non impostata falliva in modo oscuro
//      invece che subito.
//
// Il mix "DB_NAME senza DB_USER" (o viceversa) NON è un errore: è un
// override parziale su una base DATABASE_URL. È il caso normale dei
// test, che puntano al database di test senza riscrivere la URL.

/** Configurazione di connessione, pronta per il driver adapter. */
export class DbConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "DbConfigError";
  }
}

/**
 * Parsing di `mysql://user:password@host:port/database`.
 * @param {string} url
 * @returns {{host: string, port: number, user: string, password: string, database: string}}
 */
export function parseDatabaseUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new DbConfigError(
      "DATABASE_URL non è un URL valido. Formato atteso: mysql://utente:password@host:port/database",
    );
  }
  if (!parsed.hostname) {
    throw new DbConfigError("DATABASE_URL non contiene un host.");
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!database) {
    throw new DbConfigError("DATABASE_URL non contiene il nome del database.");
  }
  return {
    host: parsed.hostname,
    port: parsed.port ? parseInt(parsed.port, 10) : 3306,
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database,
  };
}

/**
 * Configurazione effettiva del database.
 * @param {Record<string, string|undefined>} [env]
 * @returns {{host: string, port: number, user: string, password: string, database: string}}
 */
export function dbConfig(env = process.env) {
  const url = env.DATABASE_URL;
  const hasDiscrete = Boolean(env.DB_USER && env.DB_NAME);

  if (!url && !hasDiscrete) {
    // Nessuna fonte: neppure una password di fallback (D-06).
    throw new DbConfigError(
      "Configurazione DB mancante: imposta DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME " +
        "(oppure DATABASE_URL). Vedi backend/.env.example.",
    );
  }

  const base = url
    ? parseDatabaseUrl(url)
    : { host: "localhost", port: 3306, user: "", password: "", database: "" };

  return {
    host: env.DB_HOST || base.host,
    port: env.DB_PORT ? parseInt(env.DB_PORT, 10) : base.port,
    user: env.DB_USER || base.user,
    // Nessun fallback di default: se la password non è da nessuna parte
    // resta vuota e la connessione fallisce subito e con un messaggio
    // utile.
    password: env.DB_PASSWORD !== undefined ? env.DB_PASSWORD : base.password,
    database: env.DB_NAME || base.database,
  };
}

/**
 * URL di connessione per il CLI Prisma (`prisma migrate deploy`).
 *
 * Se `DATABASE_URL` è presente e non ci sono override `DB_*`, la URL
 * viene restituita così com'è (niente perdita di parametri). Altrimenti
 * viene ricostruita dalla configurazione effettiva.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {string}
 */
export function databaseUrl(env = process.env) {
  const hasOverride = Boolean(
    env.DB_HOST || env.DB_PORT || env.DB_USER || env.DB_PASSWORD || env.DB_NAME,
  );
  if (env.DATABASE_URL && !hasOverride) return env.DATABASE_URL;

  const cfg = dbConfig(env);
  const user = encodeURIComponent(cfg.user);
  const password = encodeURIComponent(cfg.password);
  const auth = password ? `${user}:${password}` : user;
  return `mysql://${auth}@${cfg.host}:${cfg.port}/${cfg.database}`;
}

/**
 * Opzioni di connessione per il driver adapter MariaDB.
 *
 * `connectTimeout` è esplicito perché il default del driver è 1000 ms:
 * con un DB remoto (o con un piccolo picco di latenza) la prima connessione
 * del pool fallisce e il pool si rifiuta di inizializzarsi. 10 s è
 * abbondante per un MySQL locale e sicuro per uno remoto.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {object} opzioni per `PrismaMariaDb`
 */
export function dbAdapterOptions(env = process.env) {
  const cfg = dbConfig(env);
  return {
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.database,
    connectTimeout: parseInt(env.DB_CONNECT_TIMEOUT_MS ?? "10000", 10),
  };
}
