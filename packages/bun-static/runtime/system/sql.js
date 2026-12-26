// Bun.SQL: src/js/bun/sql.ts, over sql-postgres.js, sql-mysql.js and sqlite.js.
// A Bun.ModuleGraph closes the connections that belong to it, and only knows those of the engine.
// See sqlite.js for a program that may change the classes of that.
// Spelled: ^(?=[^]*?([bB]un\d*"?\)*\??\.(SQL|sql|postgres)\b|(?:\.Bun;|"bun"\))(?<=(?<alias>\w+) ?= ?(?:globalThis\.Bun;|__module\("bun"\)))[^]*?\b\k<alias>\??\.(SQL|sql|postgres)\b|\} = (?<=\b(SQL|sql|postgres)\b.{4,200})(await [\w.]+\()?(globalThis\.)?Bun\b))(?![^]*?\b(ModuleGraph|__withoutClients)\b)(?!(?=[^]*?bun:sqlite)(?=[^]*?\b(Database|Statement)\d*\.prototype\b)[^]*?(\bBun\.(SQL|sql)\b|\b(SQL|sql)\b.{0,200}\} = (globalThis\.)?Bun\b))
$provideLazily("Bun.SQL", () => {
  const { SQL } = require("bun/sql");
  for (const name of ["SQLError", "PostgresError", "MySQLError", "SQLiteError"])
    $standsFor(SQL[name], `Bun.SQL.${name}`);
  return SQL;
});
$provideLazily("Bun.sql", () => require("bun/sql").default);
$provideLazily("Bun.postgres", () => require("bun/sql").default);
