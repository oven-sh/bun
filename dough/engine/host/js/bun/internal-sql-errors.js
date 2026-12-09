// From Bun's src/js/internal/sql/errors by tools/port-node.ts
"use strict";
class SQLError extends Error {
  constructor(message) {
    super(message);
    this.name = "SQLError";
  }
}
var postgresErrorFields = [
  "errno",
  "detail",
  "hint",
  "severity",
  "position",
  "internalPosition",
  "internalQuery",
  "where",
  "schema",
  "table",
  "column",
  "dataType",
  "constraint",
  "file",
  "line",
  "routine"
];

class PostgresError extends SQLError {
  code;
  constructor(message, options) {
    super(message);
    delete this.line, delete this.column, this.name = "PostgresError", this.code = options.code;
    for (let i = 0;i < postgresErrorFields.length; i++) {
      let value = options[postgresErrorFields[i]];
      if (value !== void 0)
        this[postgresErrorFields[i]] = value;
    }
  }
}

class SQLiteError extends SQLError {
  code;
  errno;
  constructor(message, options) {
    super(message);
    this.name = "SQLiteError";
    let { code, errno, byteOffset } = options;
    if (this.code = code, this.errno = errno, byteOffset !== void 0)
      this.byteOffset = byteOffset;
  }
}

class MySQLError extends SQLError {
  code;
  constructor(message, options) {
    super(message);
    this.name = "MySQLError";
    let { code, errno, sqlState } = options;
    if (this.code = code, errno !== void 0)
      this.errno = errno;
    if (sqlState !== void 0)
      this.sqlState = sqlState;
  }
}
var in_default = { PostgresError, SQLError, SQLiteError, MySQLError };
module.exports = in_default;
