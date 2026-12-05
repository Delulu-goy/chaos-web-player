// Chaos Radio — Helper SQL per gli script CLI
//
// `splitStatements` sta in un modulo dedicato (e non dentro
// `apply-migrations.mjs`) perché altri script devono poterlo usare senza
// importare quel file: importarlo eseguirebbe il runner delle migration.

/**
 * Split di uno script SQL in singole istruzioni.
 * Toglie i commenti `--` e separa su `;`, ignorando i `;` dentro stringhe.
 * @param {string} sql
 * @returns {string[]}
 */
export function splitStatements(sql) {
  const withoutComments = sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");

  const statements = [];
  let current = "";
  let quote = null;

  for (const ch of withoutComments) {
    if (quote) {
      current += ch;
      if (ch === quote && current[current.length - 2] !== "\\") quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";") {
      if (current.trim()) statements.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) statements.push(current.trim());

  return statements;
}
