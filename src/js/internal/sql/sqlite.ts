import type { DefinedSQLiteOptions } from "./options";
import type { BaseQueryHandle, Query } from "./query";
import type { DatabaseAdapter, OnConnected } from "./shared";

type BunSQLite = $BunModules["bun:sqlite"];
type Database = InstanceType<BunSQLite["Database"]>;
type Statement = ReturnType<Database["prepare"]>;
type Cursor = import("./query").Cursor;
type SQLQueryResultMode = import("./query").SQLQueryResultMode;
type SQLResultArray<T> = import("./shared").SQLResultArray<T>;

// The cast: the checker reports a class that extends a member of the generic `require` as its own base (TS2506).
const { SQLDialect, SQLResultArray, firstKeyword } =
  require("internal/sql/shared") as typeof import("./shared").default;
const {
  SQLQueryResultMode,
  symbols: { _stream },
} = require("internal/sql/query");
const { closeTimeoutMs } = require("internal/sql/pool");
const { SQLiteError } = require("internal/sql/errors");
const { reportUncaughtException } = require("internal/shared");

function toSQLiteError(err: unknown) {
  if (err && typeof err === "object" && "name" in err && err.name === "SQLiteError") {
    const code = "code" in err ? String(err.code) : "SQLITE_ERROR";
    const errno = "errno" in err ? Number(err.errno) : 1;
    const byteOffset = "byteOffset" in err ? Number(err.byteOffset) : undefined;
    const message = "message" in err ? String(err.message) : "SQLite error";

    return new SQLiteError(message, { code, errno, byteOffset });
  }
  return err;
}

function lastInsertRowid(db: Database) {
  return db.query("SELECT last_insert_rowid()").values()[0][0] as number | bigint;
}

class SQLiteQueryHandle implements BaseQueryHandle<Database> {
  private mode = SQLQueryResultMode.objects;

  private readonly sql: string;
  private readonly values: unknown[] | Record<string, unknown>;
  private readonly adapter: SQLiteAdapter;

  public constructor(sql: string, values: unknown[] | Record<string, unknown>, adapter: SQLiteAdapter) {
    this.sql = sql;
    this.values = values;
    this.adapter = adapter;
  }

  setMode(mode: SQLQueryResultMode) {
    this.mode = mode;
  }

  run(db: Database, query: Query<any, any>) {
    query.resolve(this.execute(db));
  }

  private execute(db: Database) {
    const { sql, values, mode, adapter } = this;
    const command = firstKeyword(sql);
    let result: SQLResultArray<unknown>;
    try {
      let rows: unknown[] | undefined;
      let changes: ReturnType<Database["run"]> | undefined;
      let readonly = false;
      // The rows that the statements after the first one changed. `undefined` when there are none.
      let tailChanges: number | undefined;
      // Text without a statement is left to db.run(), which says so.
      if (command !== "") {
        // Compiles the first statement of the text and runs nothing.
        const stmt = db.prepare<unknown, any[]>(sql);
        try {
          const returnsRows = stmt.native.columnsCount > 0;
          // A Statement without parameters ignores its arguments. Of one that returns no rows, db.run() has always
          // said that an array of values has no place.
          if (returnsRows || stmt.paramsCount > 0 || !($isArray(values) && values.length > 0)) {
            if (returnsRows) {
              readonly = stmt.readonly;
              if (mode === SQLQueryResultMode.values) {
                rows = stmt.values(values);
              } else if (mode === SQLQueryResultMode.raw) {
                rows = stmt.raw(values);
              } else {
                const columnFrom = $getByIdDirect(adapter.connectionInfo, "transform")?.column.from;
                if (columnFrom !== undefined) stmt.native.$setColumnNameTransform(columnFrom);
                rows = stmt.all(values);
              }
            } else {
              changes = stmt.run(values);
            }
            // Not db.run(): it runs a statement that got no values with NULL in their place.
            tailChanges = stmt.native.$runTail(sql);
          }
        } finally {
          stmt.finalize();
        }
      }

      if (rows !== undefined) {
        result = new SQLResultArray(rows);
        result.count = rows.length;
        if (readonly) {
          result.affectedRows = 0;
        } else {
          result.affectedRows = rows.length;
          result.lastInsertRowid = lastInsertRowid(db);
        }
      } else {
        changes ??= db.run(sql, values);
        result = new SQLResultArray();
        result.count = result.affectedRows = changes.changes + (tailChanges ?? 0);
        result.lastInsertRowid = tailChanges === undefined ? changes.lastInsertRowid : lastInsertRowid(db);
      }
    } catch (err) {
      throw toSQLiteError(err);
    } finally {
      // bun:sqlite refuses a close() that `column.from` makes: the statement is on a row
      if (adapter.closed) db.close();
    }
    result.command = command;
    return result;
  }

  // For query.cursor().
  private cursor: Cursor | null = null;
  private rows = 0;
  /// A statement that only reads stays on the last row of a batch until the next one is asked for.
  private stmt: Statement | null = null;
  private db: Database | null = null;
  /// Of `stmt`, once its first row is read.
  private runCount = -1;
  /// Inside a call of `stmt`, which can run `column.from`.
  private stepping = false;
  /// Any other statement has run to its end, as without a cursor: it would hold the write lock of the database
  /// between two batches. The rows that are left of it.
  private written: SQLResultArray<unknown> | null = null;

  setCursor(rows: number) {
    this.rows = rows;
    this.run = this.open;
  }

  private open(db: Database, query: Query<any, any>) {
    this.cursor = query[_stream] as unknown as Cursor;
    const { sql, mode, adapter } = this;
    let stmt: Statement | undefined;
    try {
      // As in execute(): text without a statement is left to db.run(), which says so.
      if (firstKeyword(sql) !== "") {
        stmt = db.prepare<unknown, any[]>(sql);
        if (stmt.native.columnsCount > 0 && stmt.readonly) {
          if (mode === SQLQueryResultMode.objects) {
            const columnFrom = $getByIdDirect(adapter.connectionInfo, "transform")?.column.from;
            if (columnFrom !== undefined) stmt.native.$setColumnNameTransform(columnFrom);
          }
          this.stmt = stmt;
          this.db = db;
          adapter.openCursors.add(this);
        }
      }
    } catch (err) {
      throw toSQLiteError(err);
    } finally {
      if (this.stmt === null) stmt?.finalize();
    }
    if (this.stmt === null) {
      this.written = this.execute(db);
    }
    this.cursorRead(this.rows);
  }

  cursorRead(rows: number) {
    const written = this.written;
    if (written !== null) {
      if (written.length > rows) {
        return this.cursor!.batch(new SQLResultArray(written.splice(0, rows)));
      }
      return this.endWritten(written, written.length > 0 ? new SQLResultArray(written.splice(0)) : null);
    }
    const stmt = this.stmt;
    if (stmt === null) {
      return;
    }
    const { mode, values, adapter } = this;
    const native = stmt.native;
    const raw = mode === SQLQueryResultMode.raw;
    const batch = new SQLResultArray();
    let result: SQLResultArray<unknown> | undefined;
    this.stepping = true;
    try {
      let length = 0;
      while (length < rows) {
        let row: unknown;
        const runCount = this.runCount;
        if (runCount !== -1) {
          row =
            mode === SQLQueryResultMode.objects
              ? native.iterateNext(runCount)
              : native.$iterateArrayNext(runCount, raw);
        } else {
          // A Statement without parameters ignores its arguments.
          const bindings = stmt.paramsCount > 0 ? [values] : undefined;
          row = mode === SQLQueryResultMode.objects ? native.iterate(bindings) : native.$iterateArray(bindings, raw);
          this.runCount = native.runCount;
        }
        // `column.from` closed the client.
        if (adapter.closed) {
          throw adapter.connectionClosedError();
        }
        if (row === null) {
          result = this.finish(stmt, true);
          break;
        }
        $putByValDirect(batch, length++, row);
      }
    } catch (err) {
      return this.cursorFailed(err);
    } finally {
      this.stepping = false;
    }
    const cursor = this.cursor!;
    if (batch.length > 0) {
      cursor.batch(batch);
    }
    if (result !== undefined) {
      cursor.end(result);
    }
  }

  cursorClose() {
    const written = this.written;
    if (written !== null) {
      return this.endWritten(written, null);
    }
    const stmt = this.stmt;
    if (stmt === null) {
      return;
    }
    let result: SQLResultArray<unknown>;
    try {
      result = this.finish(stmt, false);
    } catch (err) {
      return this.cursorFailed(err);
    }
    this.cursor!.end(result);
  }

  /// `last`: the rows that the consumer has not had.
  private endWritten(written: SQLResultArray<unknown>, last: SQLResultArray<unknown> | null) {
    this.written = null;
    written.length = 0;
    const cursor = this.cursor!;
    if (last !== null) {
      cursor.batch(last);
    }
    cursor.end(written);
  }

  /// The client closes. A statement that is on a row would keep the database open.
  abort(err: Error) {
    if (!this.stepping) {
      this.cursorFailed(err);
    }
  }

  private cursorFailed(err: unknown) {
    const stmt = this.stmt;
    this.stmt = null;
    this.adapter.openCursors.delete(this);
    try {
      stmt?.finalize();
      // bun:sqlite refused the close() that `column.from` made: the statement was on a row.
      if (this.adapter.closed) this.db!.close();
    } catch {}
    this.cursor!.fail(toSQLiteError(err));
  }

  /// Ends the run of the statement, wherever it is, and makes what the query resolves with. `ended`: the
  /// statement has no more rows, and the statements behind it in the text run, as without a cursor.
  private finish(stmt: Statement, ended: boolean) {
    const sql = this.sql;
    const native = stmt.native;
    const result = new SQLResultArray();
    if (this.runCount !== -1) {
      native.iterateEnd(this.runCount);
    }
    if (ended) {
      native.$runTail(sql);
    }
    this.stmt = null;
    this.adapter.openCursors.delete(this);
    stmt.finalize();
    result.affectedRows = 0;
    result.command = firstKeyword(sql);
    return result;
  }
}

/** What the adapter reads of the options that `parseOptions()` made. */
interface SQLiteConnectionInfo {
  filename: string;
  readonly?: boolean;
  create?: boolean;
  safeIntegers?: boolean;
  strict?: boolean;
  onconnect?: (err: Error | null) => void;
  onclose?: (err: Error | null) => void;
}

class SQLiteAdapter extends SQLDialect implements DatabaseAdapter<Database, Database, SQLiteQueryHandle> {
  public readonly connectionInfo: DefinedSQLiteOptions;
  public db: Database | null = null;
  public storedError: Error | null = null;
  public closed: boolean = false;
  /// There is one connection and plain queries always run on it, so reserve() has nothing to give.
  public readonly supportsReservedConnections = false;
  readonly emptyList = "()";
  readonly namedParameters = true;
  /// A begin() has the database, and the ones that came after it wait in order. Plain queries do not wait: they join.
  private inBegin: boolean = false;
  private waitingBegins: OnConnected<Database>[] = [];
  private closeHandlers: Set<(err: Error) => void> = new Set();
  /// The cursors whose statement is on a row.
  public readonly openCursors: Set<SQLiteQueryHandle> = new Set();

  constructor(connectionInfo: DefinedSQLiteOptions) {
    super();
    this.connectionInfo = connectionInfo;

    const { filename, readonly, create, safeIntegers, strict, onconnect } = {
      __proto__: null,
      ...connectionInfo,
    } as unknown as SQLiteConnectionInfo;
    try {
      // not before an SQLite client is made
      const { Database } = require("../../bun/sqlite.ts") as BunSQLite;
      this.db = new Database(
        filename,
        // Read-only wins over `create` and `readwrite`. Else a file that is not there is made, unless `create` is false.
        (readonly
          ? { __proto__: null, readonly: true, safeIntegers, strict }
          : {
              __proto__: null,
              readwrite: true,
              create: create !== false,
              safeIntegers,
              strict,
            }) as unknown as ConstructorParameters<BunSQLite["Database"]>[1],
      );
    } catch (err) {
      // A mistake in the options, not a database that cannot be opened: `new SQL()` throws it.
      if (err instanceof TypeError) throw err;
      this.storedError = toSQLiteError(err) as Error;
    }
    try {
      if (onconnect) onconnect(this.storedError);
    } catch (thrown) {
      reportUncaughtException(thrown);
    }
  }

  createQueryHandle(sql: string, values: unknown[] | Record<string, unknown>): SQLiteQueryHandle {
    return new SQLiteQueryHandle(sql, values, this);
  }
  error(code: string, message: string) {
    return new SQLiteError(message, { code: "ERR_SQLITE_" + code, errno: 0 });
  }

  connect(onConnected: OnConnected<Database>, reserved?: boolean) {
    if (this.closed) {
      return onConnected(this.connectionClosedError(), null);
    }

    // Since SQLite connection is synchronous, we immediately know the result
    const storedError = this.storedError;
    const db = this.db!;
    if (storedError) {
      onConnected(storedError, null);
    } else if (!reserved) {
      onConnected(null, db);
    } else if (this.inBegin) {
      this.waitingBegins.push(onConnected);
    } else {
      this.inBegin = true;
      onConnected(null, db);
    }
  }

  cancelConnect(onConnected: OnConnected<Database>): boolean {
    const index = this.waitingBegins.indexOf(onConnected);
    if (index === -1) {
      return false;
    }
    this.waitingBegins.splice(index, 1);
    return true;
  }

  /// Pairs with a connect(onConnected, true) that got the database.
  release(connection: Database) {
    const next = this.waitingBegins.shift();
    if (next) {
      next(null, connection);
    } else {
      this.inBegin = false;
    }
  }

  async close(options?: { timeout?: number }) {
    closeTimeoutMs(options);
    if (this.closed) {
      return;
    }

    this.closed = true;

    this.storedError = new Error("Connection closed");

    for (const cursor of Array.from(this.openCursors)) {
      cursor.abort(this.connectionClosedError());
    }

    if (this.db) {
      try {
        this.db.close();
      } catch {}
      this.db = null;
    }

    const waitingBegins = this.waitingBegins;
    const closeHandlers = this.closeHandlers;
    this.waitingBegins = [];
    this.closeHandlers = new Set();
    for (let i = 0; i < waitingBegins.length; i++) {
      waitingBegins[i](this.connectionClosedError(), null);
    }
    for (const onClose of closeHandlers) {
      onClose(this.connectionClosedError());
    }

    try {
      const onclose: SQLiteConnectionInfo["onclose"] = $getByIdDirect(this.connectionInfo, "onclose");
      if (onclose) onclose(this.storedError);
    } catch (thrown) {
      reportUncaughtException(thrown);
    }
  }

  flush() {
    // Queries run synchronously, so nothing is ever buffered.
  }

  isConnected() {
    return this.db !== null;
  }

  getConnectionForQuery(connection: Database): Database {
    if (connection !== this.db) {
      throw this.connectionClosedError();
    }
    return connection;
  }

  attachConnectionCloseHandler(_connection: Database, handler: (err: Error) => void): void {
    this.closeHandlers.add(handler);
  }

  detachConnectionCloseHandler(_connection: Database, handler: (err: Error) => void): void {
    this.closeHandlers.delete(handler);
  }

  isInTransaction(connection: Database): boolean {
    return connection === this.db && connection.inTransaction;
  }
  array(): never {
    throw new Error("SQLite doesn't support arrays");
  }
  getTransactionCommands(options?: string) {
    const upperOptions = options?.toUpperCase();
    if (upperOptions === "READONLY" || upperOptions === "READ") {
      throw new Error(`SQLite doesn't support '${options}' transaction mode. Use DEFERRED, IMMEDIATE, or EXCLUSIVE.`);
    }
    return super.getTransactionCommands(options);
  }

  getDistributedTransactionCommands() {
    return null;
  }
  getFinishDistributedSQL(): never {
    throw new Error("SQLite doesn't support distributed transactions.");
  }
}

export default {
  SQLiteAdapter,
};
