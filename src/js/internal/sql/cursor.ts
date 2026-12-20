// query.cursor(): what only a query with a cursor needs. Nothing loads this module before the first one.
import type { BaseQueryHandle, Query } from "./query";
import type { SQLStatementDescription } from "./shared";

type BunSQLite = $BunModules["bun:sqlite"];
type Database = InstanceType<BunSQLite["Database"]>;
type Statement = ReturnType<Database["prepare"]>;
type SQLResultArray<T> = import("./shared").SQLResultArray<T>;

const {
  CLOSE,
  SQLQueryResultMode,
  symbols: { _stream, _handle, _adapter },
} = require("internal/sql/query");
const { SQLResultArray, firstKeyword } = require("internal/sql/shared") as typeof import("./shared").default;
// The cast: the checker reports a class that extends a member of the generic `require` as its own base (TS2506).
const { SQLiteQueryHandle, toSQLiteError } = require("internal/sql/sqlite") as typeof import("./sqlite").default;
const AsyncContextFrame = require("internal/async_context_frame");

/// What the handle of a query with a cursor has.
export interface CursorQueryHandle extends BaseQueryHandle<any> {
  /// Before run(): the rows are read in batches, and the first one has `rows` rows. The batches go to the Cursor
  /// of the query, each after a cursorRead() but the first, and a result ends with the rows that it has left.
  setCursor(rows: number): void;
  cursorRead(rows: number): void;
  /// No more rows are wanted. `exclusive`: no other query waits for the connection, which may close instead of
  /// reading the rest. The query still ends as it would have.
  cursorClose(exclusive: boolean): void;
  /// PostgreSQL: whether the server has the query. See SQLDialect.cursorCancelledError().
  readonly cursorSent?: boolean;
}

export type { Cursor };
/// What is behind query.cursor(). The handle of the query reads a batch when it is asked for one and gives it to
/// batch(). The query settles when the server has nothing more to say of it: end() or fail().
class Cursor {
  query: Query<any, any>;
  rows: number;
  handle: CursorQueryHandle | null = null;
  /// Gets every batch. What it returns is awaited before the next batch is asked for, and CLOSE there asks for none.
  sink: (rows: any[]) => unknown;
  /// Of the caller of cursor(): a batch arrives from a socket event, which has none.
  context = AsyncContextFrame.current();
  /// The connection is the query's alone, see CursorQueryHandle.cursorClose().
  exclusive = false;
  /// `sink` has a batch and has not answered.
  busy = false;
  /// The consumer wants no more rows.
  closed = false;
  /// The server has no more rows.
  ended = false;
  settled = false;
  /// What the query rejects with once it has ended.
  failure: { error: unknown } | null = null;
  /// What the last result said of itself: the query resolves with it.
  result: SQLResultArray<unknown> | null = null;
  /// How many rows `sink` got.
  count = 0;

  // Of a CursorIterator. It is referenced from here only while a next() waits: one that is dropped closes the cursor.
  iterated: boolean;
  started = false;
  done = false;
  waiting: PromiseWithResolvers<IteratorResult<any[], undefined>> | null = null;
  iterator: CursorIterator | null = null;
  /// Answers `sink` for the batch that the iterator gave out.
  release: ((answer?: typeof CLOSE) => void) | null = null;
  /// What the query failed with while nobody waited. The next next() rejects with it.
  error: { error: unknown } | null = null;

  #answered = this.answered.bind(this);
  #threw = this.threw.bind(this);

  constructor(query: Query<any, any>, rows: number, sink: ((rows: any[]) => unknown) | undefined) {
    this.query = query;
    this.rows = rows;
    this.iterated = sink === undefined;
    this.sink = sink ?? nextOfIterator.bind(this);
    query[_stream] = this;
  }

  awaitsIterator() {
    return this.iterated && !this.started;
  }

  attach(handle: CursorQueryHandle) {
    this.handle = handle;
    handle.setCursor(this.rows);
  }

  /// The query is cancelled, or what it was made on ends.
  abandon(why: string) {
    if (!this.closed) {
      const sent = this.count > 0 || this.ended || this.handle?.cursorSent === true;
      this.failure ??= { error: this.query[_adapter].cursorCancelledError(why, sent) };
      this.close();
    }
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.ended) {
      // The consumer has the last batch. What it makes of it is not waited for.
      return this.#settle();
    }
    const query = this.query;
    if (query.active) {
      this.handle!.cursorClose(this.exclusive);
    } else {
      // It waits for a connection or for its text.
      query.cancel();
    }
  }

  batch(rows: any[]) {
    if (this.settled) {
      return;
    }
    // It was on its way when the consumer left. The server may wait for the next question.
    if (this.closed) {
      return this.handle!.cursorClose(this.exclusive);
    }
    this.busy = true;
    this.count += (rows as SQLResultArray<unknown>).count = rows.length;
    let answer: unknown;
    try {
      answer = AsyncContextFrame.run(this.context, this.sink, undefined, rows);
    } catch (error) {
      return this.threw(error);
    }
    Promise.$resolve(answer).$then(this.#answered, this.#threw);
  }

  answered(answer: unknown) {
    this.busy = false;
    if (this.ended) {
      this.#settle();
    } else if (answer === CLOSE) {
      this.close();
    } else if (!this.closed) {
      this.handle!.cursorRead(this.rows);
    }
  }

  threw(error: unknown) {
    this.busy = false;
    this.failure ??= { error };
    if (this.ended) {
      this.#settle();
    } else {
      this.close();
    }
  }

  /// `result`: without rows. They went to batch().
  end(result: SQLResultArray<unknown> | null) {
    this.result = result;
    this.ended = true;
    // What a consumer that was told to leave makes of its last batch is not waited for.
    if (!this.busy || this.closed) {
      this.#settle();
    }
  }

  fail(error: unknown) {
    // How the rest of the result went is nothing to a consumer that left.
    if (!this.closed) {
      this.failure ??= { error };
    }
    this.ended = true;
    this.#settle();
  }

  #settle() {
    if (this.settled) {
      return;
    }
    this.settled = true;
    const { query, failure } = this;
    if (failure !== null) {
      return query.reject(failure.error as Error);
    }
    let result = this.result;
    if (result === null) {
      // The consumer left before the server said what it says at the end of a result.
      result = this.result = new SQLResultArray();
      result.affectedRows = 0;
    }
    // Of a statement without rows, the adapter has the count.
    const count = this.count;
    if (count > 0 || result.count === null) {
      result.count = count;
    }
    query.resolve(result);
  }
}

/// `sink` of a cursor without a callback. A next() waits: it is what asked for the batch.
function nextOfIterator(this: Cursor, rows: any[]) {
  const waiting = this.waiting;
  if (waiting === null) {
    return CLOSE;
  }
  this.waiting = this.iterator = null;
  const held = Promise.withResolvers<typeof CLOSE | undefined>();
  this.release = held.resolve;
  waiting.resolve({ value: rows, done: false });
  return held.promise;
}

function onIterated(this: Cursor) {
  this.done = true;
  const waiting = this.waiting;
  if (waiting !== null) {
    this.waiting = this.iterator = null;
    waiting.resolve({ value: undefined, done: true });
  }
}

function onIterationFailed(this: Cursor, error: unknown) {
  // The query that close() cancels had not reached a connection.
  if (this.closed && this.failure === null) {
    return onIterated.$call(this);
  }
  this.done = true;
  const waiting = this.waiting;
  if (waiting !== null) {
    this.waiting = this.iterator = null;
    waiting.reject(error);
  } else {
    this.error = { error };
  }
}

function leaveIteration(cursor: Cursor) {
  if (!cursor.started || cursor.done) {
    return false;
  }
  cursor.done = true;
  const release = cursor.release;
  if (release !== null) {
    cursor.release = null;
    release(CLOSE);
  } else {
    cursor.close();
  }
  return true;
}

function returned(value: unknown): IteratorResult<any[], unknown> {
  return { value, done: true };
}

let droppedIterators: FinalizationRegistry<Cursor> | undefined;

/// What query.cursor(rows) returns.
class CursorIterator {
  #cursor: Cursor;

  constructor(cursor: Cursor) {
    this.#cursor = cursor;
    (droppedIterators ??= new FinalizationRegistry(leaveIteration)).register(this, cursor);
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  next(): Promise<IteratorResult<any[], undefined>> {
    const cursor = this.#cursor;
    const error = cursor.error;
    if (error !== null) {
      cursor.error = null;
      return Promise.$reject(error.error);
    }
    if (cursor.done) {
      return Promise.$resolve({ value: undefined, done: true });
    }
    if (cursor.waiting !== null) {
      return Promise.$reject($ERR_INVALID_STATE("next() was called before the batch of the call before it arrived"));
    }
    const waiting = (cursor.waiting = Promise.withResolvers());
    // The connection keeps the cursor: a next() that waits is not one that was dropped.
    cursor.iterator = this;
    const release = cursor.release;
    if (release !== null) {
      cursor.release = null;
      release();
    } else if (!cursor.started) {
      cursor.started = true;
      const query = cursor.query;
      query.$then(onIterated.bind(cursor), onIterationFailed.bind(cursor));
      query.execute();
    }
    return waiting.promise;
  }

  /// Settles when the connection can run the next query.
  return(value?: unknown): Promise<IteratorResult<any[], unknown>> {
    const cursor = this.#cursor;
    if (!leaveIteration(cursor)) {
      cursor.done = true;
      return Promise.$resolve({ value, done: true });
    }
    const left = returned.bind(undefined, value);
    return cursor.query.$then(left, left);
  }
}

/// For a query with a cursor. The native query gives the batch that the consumer asked for as `result`, with no
/// argument behind it. The rows that a result ends with come with the arguments of onResolveMySQLQuery(). null:
/// the consumer left, and the reply is read to its end.
function onMySQLResult(
  query: Query<any, any>,
  result: SQLResultArray<unknown> | null,
  is_last?: boolean,
  last_insert_rowid?: number | string | bigint,
  affected_rows?: number,
  statement?: SQLStatementDescription | number | null,
) {
  const cursor = query[_stream] as unknown as Cursor;
  if (result === null) {
    return cursor.end(null);
  }
  if (is_last !== true) {
    // As in onResolveMySQLQuery(): for the rows that follow.
    query[_handle].setPendingValue(new SQLResultArray());
  }
  if (result.length > 0) {
    cursor.batch(result);
  }
  if (is_last === true) {
    const summary = new SQLResultArray();
    if (affected_rows) {
      summary.count = affected_rows;
    }
    summary.lastInsertRowid = last_insert_rowid!;
    summary.affectedRows = affected_rows || 0;
    SQLResultArray.describe(summary, query[_handle], statement!);
    cursor.end(summary);
  }
}

/// For a query with a cursor. The native query gives the batch that an Execute of its portal asked for as `result`,
/// with no argument behind it. The rows that the portal ends with come with the arguments of
/// onResolvePostgresQuery(), and the end of the query does.
function onPostgresResult(
  cmds: string[],
  query: Query<any, any>,
  result: SQLResultArray<unknown>,
  commandTag?: string | number,
  count?: number,
  is_last?: boolean,
  statement?: SQLStatementDescription | number | null,
) {
  const cursor = query[_stream] as unknown as Cursor;
  if (is_last) {
    return cursor.end(cursor.result);
  }
  // For the rows that follow.
  query[_handle].setPendingValue(new SQLResultArray());
  if (commandTag === undefined) {
    return cursor.batch(result);
  }
  const summary = new SQLResultArray();
  if (typeof commandTag === "string") {
    if (commandTag.length > 0) {
      summary.command = commandTag;
    }
    summary.affectedRows = 0;
  } else {
    summary.command = cmds[commandTag];
    // The tag of a portal counts the rows of its last Execute. A statement that writes returns a row for each
    // row that it wrote, or none.
    const returned = cursor.count + result.length;
    summary.affectedRows = commandTag >= 1 && commandTag <= 4 ? returned || count! : 0;
  }
  summary.count = count || 0;
  SQLResultArray.describe(summary, query[_handle], statement!);
  cursor.result = summary;
  if (result.length > 0) {
    cursor.batch(result);
  }
}

/// The handle of a SQLite query with a cursor.
class SQLiteCursorHandle extends SQLiteQueryHandle implements CursorQueryHandle {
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
  }

  run(db: Database, query: Query<any, any>) {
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
          (adapter.openCursors ??= new Set()).add(this);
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
            mode === SQLQueryResultMode.objects ? native.iterateNext(runCount) : native.$iterateArray(runCount, raw);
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
    this.adapter.openCursors?.delete(this);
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
    const runCount = this.runCount;
    if (runCount !== -1) {
      native.iterateEnd(runCount);
    }
    if (ended) {
      native.$runTail(sql);
    }
    this.stmt = null;
    this.adapter.openCursors?.delete(this);
    stmt.finalize();
    result.affectedRows = 0;
    result.command = firstKeyword(sql);
    return result;
  }
}

export default {
  Cursor,
  CursorIterator,
  SQLiteCursorHandle,
  onMySQLResult,
  onPostgresResult,
};
