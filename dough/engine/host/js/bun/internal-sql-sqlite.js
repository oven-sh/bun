// From Bun's src/js/internal/sql/sqlite by tools/port-node.ts
"use strict";
const { $getByIdDirect, $isArray } = require("internal/node-natives");
var { SQLDialect, SQLResultArray, firstKeyword } = require("internal/bun/sql/shared"), { SQLQueryResultMode } = require("internal/bun/sql/query"), { closeTimeoutMs } = require("internal/bun/sql/pool"), { SQLiteError } = require("internal/bun/sql/errors");
function toSQLiteError(err) {
  if (err && typeof err === "object" && "name" in err && err.name === "SQLiteError") {
    let code = "code" in err ? String(err.code) : "SQLITE_ERROR", errno = "errno" in err ? Number(err.errno) : 1, byteOffset = "byteOffset" in err ? Number(err.byteOffset) : void 0, message = "message" in err ? String(err.message) : "SQLite error";
    return new SQLiteError(message, { code, errno, byteOffset });
  }
  return err;
}
function lastInsertRowid(db) {
  return db.query("SELECT last_insert_rowid()").values()[0][0];
}

class SQLiteQueryHandle {
  mode = SQLQueryResultMode.objects;
  sql;
  values;
  adapter;
  constructor(sql, values, adapter) {
    this.sql = sql, this.values = values, this.adapter = adapter;
  }
  setMode(mode) {
    this.mode = mode;
  }
  run(db, query) {
    let { sql, values, mode, adapter } = this, command = firstKeyword(sql), result;
    try {
      let rows, changes, readonly = !1, tailChanges;
      if (command !== "") {
        let stmt = db.prepare(sql);
        try {
          let returnsRows = stmt.native.columnsCount > 0;
          if (returnsRows || stmt.paramsCount > 0 || !($isArray(values) && values.length > 0)) {
            if (returnsRows)
              if (readonly = stmt.readonly, mode === SQLQueryResultMode.values)
                rows = stmt.values(values);
              else if (mode === SQLQueryResultMode.raw)
                rows = stmt.raw(values);
              else {
                let columnFrom = $getByIdDirect(adapter.connectionInfo, "transform")?.column.from;
                if (columnFrom !== void 0)
                  binding.setColumnNameTransform.call(stmt.native, columnFrom);
                rows = stmt.all(values);
              }
            else
              changes = stmt.run(values);
            tailChanges = binding.runTail.call(stmt.native, sql);
          }
        } finally {
          stmt.finalize();
        }
      }
      if (rows !== void 0)
        if (result = new SQLResultArray(rows), result.count = rows.length, readonly)
          result.affectedRows = 0;
        else
          result.affectedRows = rows.length, result.lastInsertRowid = lastInsertRowid(db);
      else
        changes ??= db.run(sql, values), result = new SQLResultArray, result.count = result.affectedRows = changes.changes + (tailChanges ?? 0), result.lastInsertRowid = tailChanges === void 0 ? changes.lastInsertRowid : lastInsertRowid(db);
    } catch (err) {
      throw toSQLiteError(err);
    } finally {
      if (adapter.closed)
        db.close();
    }
    result.command = command, query.resolve(result);
  }
}

class SQLiteAdapter extends SQLDialect {
  connectionInfo;
  db = null;
  storedError = null;
  closed = !1;
  supportsReservedConnections = !1;
  emptyList = "()";
  namedParameters = !0;
  inBegin = !1;
  waitingBegins = [];
  closeHandlers = /* @__PURE__ */ new Set;
  constructor(connectionInfo) {
    super();
    this.connectionInfo = connectionInfo;
    let { filename, readonly, create, safeIntegers, strict, onconnect } = {
      __proto__: null,
      ...connectionInfo
    };
    try {
      let { Database } = require("bun:sqlite");
      this.db = new Database(filename, readonly ? { __proto__: null, readonly: !0, safeIntegers, strict } : {
        __proto__: null,
        readwrite: !0,
        create: create !== !1,
        safeIntegers,
        strict
      });
    } catch (err) {
      if (err instanceof TypeError)
        throw err;
      this.storedError = toSQLiteError(err);
    }
    try {
      if (onconnect)
        onconnect(this.storedError);
    } catch (thrown) {
      reportError(thrown);
    }
  }
  createQueryHandle(sql, values) {
    return new SQLiteQueryHandle(sql, values, this);
  }
  error(code, message) {
    return new SQLiteError(message, { code: "ERR_SQLITE_" + code, errno: 0 });
  }
  connect(onConnected, reserved) {
    if (this.closed)
      return onConnected(this.connectionClosedError(), null);
    let storedError = this.storedError, db = this.db;
    if (storedError)
      onConnected(storedError, null);
    else if (!reserved)
      onConnected(null, db);
    else if (this.inBegin)
      this.waitingBegins.push(onConnected);
    else
      this.inBegin = !0, onConnected(null, db);
  }
  cancelConnect(onConnected) {
    let index = this.waitingBegins.indexOf(onConnected);
    if (index === -1)
      return !1;
    return this.waitingBegins.splice(index, 1), !0;
  }
  release(connection) {
    let next = this.waitingBegins.shift();
    if (next)
      next(null, connection);
    else
      this.inBegin = !1;
  }
  async close(options) {
    if (closeTimeoutMs(options), this.closed)
      return;
    if (this.closed = !0, this.storedError = Error("Connection closed"), this.db) {
      try {
        this.db.close();
      } catch {}
      this.db = null;
    }
    let waitingBegins = this.waitingBegins, closeHandlers = this.closeHandlers;
    this.waitingBegins = [], this.closeHandlers = /* @__PURE__ */ new Set;
    for (let i = 0;i < waitingBegins.length; i++)
      waitingBegins[i](this.connectionClosedError(), null);
    for (let onClose of closeHandlers)
      onClose(this.connectionClosedError());
    try {
      let onclose = $getByIdDirect(this.connectionInfo, "onclose");
      if (onclose)
        onclose(this.storedError);
    } catch (thrown) {
      reportError(thrown);
    }
  }
  flush() {}
  isConnected() {
    return this.db !== null;
  }
  getConnectionForQuery(connection) {
    if (connection !== this.db)
      throw this.connectionClosedError();
    return connection;
  }
  attachConnectionCloseHandler(_connection, handler) {
    this.closeHandlers.add(handler);
  }
  detachConnectionCloseHandler(_connection, handler) {
    this.closeHandlers.delete(handler);
  }
  isInTransaction(connection) {
    return connection === this.db && connection.inTransaction;
  }
  array() {
    throw Error("SQLite doesn't support arrays");
  }
  getTransactionCommands(options) {
    let upperOptions = options?.toUpperCase();
    if (upperOptions === "READONLY" || upperOptions === "READ")
      throw Error(`SQLite doesn't support '${options}' transaction mode. Use DEFERRED, IMMEDIATE, or EXCLUSIVE.`);
    return super.getTransactionCommands(options);
  }
  getDistributedTransactionCommands() {
    return null;
  }
  getFinishDistributedSQL() {
    throw Error("SQLite doesn't support distributed transactions.");
  }
}
var in_default = {
  SQLiteAdapter
};
module.exports = in_default;
