// From Bun's src/js/internal/sql/mysql by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var { SQLResultArray } = require("internal/bun/sql/shared"), { BaseSQLAdapter, addResult, onRejectQuery } = require("internal/bun/sql/pool"), {
  symbols: { _results, _handle }
} = require("internal/bun/sql/query"), { MySQLError } = require("internal/bun/sql/errors"), {
  createConnection: createMySQLConnection,
  createQuery: createMySQLQuery,
  init: initMySQL
} = $natives.mysql;
initMySQL(function onResolveMySQLQuery(query, result, count, is_last, last_insert_rowid, affected_rows, statement) {
  if (result.count = count || affected_rows || 0, result.lastInsertRowid = last_insert_rowid, result.affectedRows = affected_rows || 0, SQLResultArray.describe(result, query[_handle], statement), addResult(query, result), !is_last) {
    query[_handle].setPendingValue(new SQLResultArray);
    return;
  }
  query.resolve(query[_results]);
}, onRejectQuery);

class MySQLAdapter extends BaseSQLAdapter {
  createNativeConnection = createMySQLConnection;
  createNativeQuery = createMySQLQuery;
  ErrorClass = MySQLError;
  codePrefix = "ERR_MYSQL_";
  quote = "`";
  begin = "START TRANSACTION";
  commitPrepared = "XA COMMIT";
  rollbackPrepared = "XA ROLLBACK";
  array() {
    throw Error("MySQL doesn't support arrays");
  }
  getDistributedTransactionCommands(name) {
    return this.checkDistributedName(name), {
      BEGIN: `XA START '${name}'`,
      BEFORE_COMMIT_OR_ROLLBACK: `XA END '${name}'`,
      COMMIT: `XA PREPARE '${name}'`,
      ROLLBACK: `XA ROLLBACK '${name}'`
    };
  }
}
var in_default = {
  MySQLAdapter
};
module.exports = in_default;
