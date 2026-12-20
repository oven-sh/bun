import type { DatabaseAdapter, SQLHelper } from "./shared.ts";

type SQLResultArray = import("./shared").SQLResultArray<unknown>;

const _resolve = Symbol("resolve");
const _reject = Symbol("reject");
const _handle = Symbol("handle");
const _queryStatus = Symbol("status");
const _handler = Symbol("handler");
const _strings = Symbol("strings");
const _values = Symbol("values");
const _flags = Symbol("flags");
const _results = Symbol("results");
const _adapter = Symbol("adapter");
const _waiter = Symbol("waiter");
const _settled = Symbol("settled");
const _stream = Symbol("stream");

const PublicPromise = Promise;
const AsyncContextFrame = require("internal/async_context_frame");
const { validateInteger } = require("internal/validators");

/// `sql.CLOSE`: what the callback of a cursor returns to end the result early.
const CLOSE = Symbol("sql.CLOSE");

export interface BaseQueryHandle<Connection> {
  cancel?(): void;
  setMode(mode: SQLQueryResultMode): void;
  run(connection: Connection, query: Query<any, any>): void | Promise<void>;
  /// Before run(): the rows are read in batches, and the first one has `rows` rows. The batches go to the Cursor
  /// of the query, each after a cursorRead() but the first, and a result ends with the rows that it has left.
  setCursor(rows: number): void;
  cursorRead(rows: number): void;
  /// No more rows are wanted. `exclusive`: no other query waits for the connection, which may close instead of
  /// reading the rest. The query still ends as it would have.
  cursorClose(exclusive: boolean): void;
  /// PostgreSQL: whether the server has the query of a cursor. See SQLDialect.cursorCancelledError().
  readonly cursorSent?: boolean;
}

export type QueryHandler = (query: Query<any, any>, handle: any) => unknown;

export type { Cursor, Query, SQLQueryResultMode };
export type QueryStrings = string | TemplateStringsArray | SQLHelper<any> | Query<any, any>;
class Query<T, Handle extends BaseQueryHandle<any>> extends PublicPromise<T> {
  public [_resolve]: (value: T) => void;
  public [_reject]: (reason?: Error) => void;
  public [_handle]: Handle | null;
  /// null: the query settled, and no longer keeps what the handler is bound to
  public [_handler]: QueryHandler | null;
  public [_queryStatus]: SQLQueryStatus;
  public [_strings]: QueryStrings;
  public [_values]: any[];
  public [_flags]: SQLQueryFlags;
  public [_waiter]: ((err: Error | null, connection: any) => void) | null;
  public [_settled]: Promise<void> | null;
  /// What is behind the stream of a query with SQLQueryFlags.copy, or the Cursor of one with SQLQueryFlags.cursor.
  /// No other query has the property.
  declare public [_stream]: { attach(handle: Handle): void; abandon(why: string): void; exclusive?: boolean };

  public readonly [_adapter]: DatabaseAdapter<any, any, Handle>;

  [Symbol.for("nodejs.util.inspect.custom")](): `Query { ${string} }` {
    const status = this[_queryStatus];

    let query = "";
    if ((status & SQLQueryStatus.active) != 0) query += "active ";
    if ((status & SQLQueryStatus.cancelled) != 0) query += "cancelled ";
    if ((status & SQLQueryStatus.executed) != 0) query += "executed ";
    if ((status & SQLQueryStatus.error) != 0) query += "error ";

    return `Query { ${query.trimEnd()} }`;
  }

  #createHandle(): Handle | null {
    try {
      const adapter = this[_adapter];
      const flags = this[_flags];
      const [sql, values] = adapter.normalizeQuery(this[_strings], this[_values]);
      const handle = adapter.createQueryHandle(sql, values, flags);
      const mode = (flags >> resultModeShift) & 3;
      if (mode !== SQLQueryResultMode.objects) {
        handle.setMode(mode);
      }
      if (flags & (SQLQueryFlags.copy | SQLQueryFlags.cursor)) {
        this[_stream].attach(handle);
      }
      return (this[_handle] = handle);
    } catch (err) {
      this.reject(err as Error);
      return null;
    }
  }

  #setMode(mode: SQLQueryResultMode) {
    this[_flags] = (this[_flags] & ~(3 << resultModeShift)) | (mode << resultModeShift);
    this[_handle]?.setMode(mode);
    return this;
  }

  constructor(
    strings: QueryStrings,
    values: any[],
    flags: number,
    handler,
    adapter: DatabaseAdapter<any, any, Handle>,
  ) {
    let resolve_: (value: T) => void, reject_: (reason?: any) => void;

    super((resolve, reject) => {
      resolve_ = resolve;
      reject_ = reject;
    });

    this[_adapter] = adapter;

    if (typeof strings === "string" && !(flags & SQLQueryFlags.unsafe)) {
      // identifier (cannot be executed in safe mode); the adapter that runs the statement quotes it
      if (strings.includes("\0")) {
        throw $ERR_INVALID_ARG_VALUE("name", strings, "must not contain null bytes");
      }
      flags |= SQLQueryFlags.notTagged;
    }

    this[_resolve] = resolve_!;
    this[_reject] = reject_!;
    this[_handle] = null;
    this[_handler] = handler;
    this[_queryStatus] = SQLQueryStatus.none;
    this[_strings] = strings;
    this[_values] = values;
    this[_flags] = flags;
    this[_waiter] = null;
    this[_settled] = null;

    this[_results] = null;
  }

  #run() {
    const { [_queryStatus]: status, [_flags]: flags } = this;

    if (status & (SQLQueryStatus.executed | SQLQueryStatus.error)) {
      return;
    }

    if (flags & SQLQueryFlags.notTagged) {
      this.reject(this[_adapter].notTaggedCallError());
      return;
    }

    if (status & SQLQueryStatus.cancelled) {
      // as in onQuerySettled()
      $pokePromiseAsHandled(this);
      this.reject(this[_adapter].queryCancelledError());
      return;
    }

    // then() would take the rows that the iterator is for.
    if (flags & SQLQueryFlags.cursor && (this[_stream] as unknown as Cursor).awaitsIterator()) {
      this.reject($ERR_INVALID_STATE("The query of cursor() without a callback starts when its rows are iterated"));
      return;
    }

    this[_queryStatus] |= SQLQueryStatus.executed;
    let handle: Handle | null = null;
    if (!(flags & SQLQueryFlags.deferredText)) {
      handle = this.#createHandle();
      if (handle === null) {
        return;
      }
    }

    try {
      this[_handler]!(this, handle);
    } catch (err) {
      this.reject(err as Error);
    }
  }

  setText(text: string): Handle | null {
    if (this[_queryStatus] & SQLQueryStatus.error) {
      return null;
    }
    this[_strings] = text;
    this[_flags] &= ~SQLQueryFlags.deferredText;
    return this.#createHandle();
  }

  get active() {
    return (this[_queryStatus] & SQLQueryStatus.active) != 0;
  }

  set active(value) {
    const status = this[_queryStatus];
    if (status & (SQLQueryStatus.cancelled | SQLQueryStatus.error)) {
      return;
    }

    if (value) {
      this[_queryStatus] |= SQLQueryStatus.active;
    } else {
      this[_queryStatus] &= ~SQLQueryStatus.active;
    }
  }

  get cancelled() {
    return (this[_queryStatus] & SQLQueryStatus.cancelled) !== 0;
  }

  #settling() {
    this[_handler] = null;
    this[_queryStatus] &= ~SQLQueryStatus.active;
    const settled = this[_settled];
    if (settled !== null && $isPromisePending(settled)) {
      $resolvePromise(settled, undefined);
    }
  }

  resolve(x: T) {
    this.#settling();

    return this[_resolve](x);
  }

  reject(x: Error) {
    this[_queryStatus] |= SQLQueryStatus.error;
    this.#settling();

    return this[_reject](x);
  }

  cancel() {
    const status = this[_queryStatus];
    if (status & SQLQueryStatus.cancelled) {
      return this;
    }

    this[_queryStatus] |= SQLQueryStatus.cancelled;
    if (this[_flags] & (SQLQueryFlags.copy | SQLQueryFlags.cursor)) {
      this[_stream].abandon("Query cancelled");
    }

    const waiter = this[_waiter];
    const handle = this[_handle];
    if (waiter) {
      this[_waiter] = null;
      this[_adapter].cancelConnect(waiter);
      this.reject(this[_adapter].queryCancelledError());
    } else if (handle) {
      handle.cancel?.();
    } else if (status & SQLQueryStatus.executed) {
      // it waits for its text
      this.reject(this[_adapter].queryCancelledError());
    }

    return this;
  }

  execute() {
    this.#run();
    return this;
  }

  /// then() rejects what these throw.
  #runTagged() {
    if (this[_flags] & SQLQueryFlags.notTagged) {
      throw this[_adapter].notTaggedCallError();
    }
    this.#run();
  }

  async run() {
    this.#runTagged();
    return this;
  }

  raw() {
    return this.#setMode(SQLQueryResultMode.raw);
  }

  simple() {
    this[_flags] |= SQLQueryFlags.simple;
    return this;
  }

  values() {
    return this.#setMode(SQLQueryResultMode.values);
  }

  /// The server takes no parameters in a COPY, so nothing is lost with the simple protocol.
  #copyStream(writable: boolean) {
    const adapter = this[_adapter];
    if (this[_flags] & SQLQueryFlags.notTagged) {
      throw adapter.notTaggedCallError();
    }
    if (adapter.copyStream === undefined) {
      throw new Error("readable() and writable() are not supported by this adapter (PostgreSQL only)");
    }
    if (this[_queryStatus] & SQLQueryStatus.executed) {
      throw $ERR_INVALID_STATE("readable() and writable() must be called before the query starts");
    }
    if (this[_flags] & SQLQueryFlags.cursor) {
      throw $ERR_INVALID_STATE("The query has a cursor");
    }
    this[_flags] |= SQLQueryFlags.simple | SQLQueryFlags.copy;
    return adapter.copyStream(this, writable);
  }

  readable() {
    return this.#copyStream(false) as ReadableStream<Uint8Array>;
  }

  writable() {
    return this.#copyStream(true) as WritableStream<string | ArrayBufferView | ArrayBufferLike>;
  }

  /// The rows in batches of `rows`, each read when the one before it is dealt with. With `fn`: the query, which
  /// gives every batch to `fn` and settles after the last one. Without: the batches as an async iterator, which
  /// starts the query at its first next().
  cursor(rows?: number | ((rows: any[]) => unknown), fn?: (rows: any[]) => unknown) {
    if ($isCallable(rows)) {
      fn = rows;
      rows = 1;
    }
    rows ??= 1;
    if (this[_flags] & SQLQueryFlags.notTagged) {
      throw this[_adapter].notTaggedCallError();
    }
    // The most that an Execute of PostgreSQL can ask for.
    validateInteger(rows, "rows", 1, 2 ** 31 - 1);
    if (fn !== undefined && !$isCallable(fn)) {
      throw $ERR_INVALID_ARG_TYPE("fn", "function", fn);
    }
    if (this[_queryStatus] & SQLQueryStatus.executed) {
      throw $ERR_INVALID_STATE("cursor() must be called before the query starts");
    }
    if (this[_flags] & (SQLQueryFlags.copy | SQLQueryFlags.cursor)) {
      throw $ERR_INVALID_STATE("The query has a stream or a cursor already");
    }
    this[_flags] |= SQLQueryFlags.cursor;
    const cursor = new Cursor(this, rows as number, fn);
    return fn !== undefined ? this : new CursorIterator(cursor);
  }

  then<TResult1 = T, TResult2 = never>(
    onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2>;
  then() {
    this.#run();

    return super.$then.$apply(this, arguments);
  }

  catch<TResult = never>(onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | null): Promise<T | TResult>;
  catch() {
    this.#runTagged();
    return super.catch.$apply(this, arguments);
  }

  finally(onFinally?: (() => void) | undefined | null) {
    this.#runTagged();
    if (!$isCallable(onFinally)) {
      return super.finally.$apply(this, arguments);
    }
    // Once `onFinally` and what it returned are through, the failure of the query passes on to `result`: as with
    // execute(), nobody has to handle it. What `onFinally` throws is the caller's own, and the mark is not reached.
    const result = super.finally(() => PublicPromise.$resolve(onFinally()).$then(() => $pokePromiseAsHandled(result)));
    return result;
  }
}

/// What is behind query.cursor(). The handle of the query reads a batch when it is asked for one and gives it to
/// batch(). The query settles when the server has nothing more to say of it: end() or fail().
class Cursor {
  query: Query<any, any>;
  rows: number;
  handle: BaseQueryHandle<any> | null = null;
  /// Gets every batch. What it returns is awaited before the next batch is asked for, and CLOSE there asks for none.
  sink: (rows: any[]) => unknown;
  /// Of the caller of cursor(): a batch arrives from a socket event, which has none.
  context = AsyncContextFrame.current();
  /// The connection is the query's alone, see BaseQueryHandle.cursorClose().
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
  result: SQLResultArray | null = null;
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

  attach(handle: BaseQueryHandle<any>) {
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
    if (this.closed || this.ended) {
      return;
    }
    this.closed = true;
    const query = this.query;
    if (query.active) {
      this.handle!.cursorClose(this.exclusive);
    } else if (query[_queryStatus] & SQLQueryStatus.executed) {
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
    this.count += (rows as SQLResultArray).count = rows.length;
    let answer: unknown;
    try {
      answer = AsyncContextFrame.run(this.context, this.sink, undefined, rows);
    } catch (error) {
      return this.threw(error);
    }
    PublicPromise.$resolve(answer).$then(this.#answered, this.#threw);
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
  end(result: SQLResultArray | null) {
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
      result = this.result = new (require("internal/sql/shared").SQLResultArray)() as SQLResultArray;
      result.affectedRows = 0;
    }
    // Of a statement without rows, the adapter has the count.
    if (this.count > 0 || result.count === null) {
      result.count = this.count;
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
  const held = PublicPromise.withResolvers<typeof CLOSE | undefined>();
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
      return PublicPromise.$reject(error.error);
    }
    if (cursor.done) {
      return PublicPromise.$resolve({ value: undefined, done: true });
    }
    if (cursor.waiting !== null) {
      return PublicPromise.$reject(
        $ERR_INVALID_STATE("next() was called before the batch of the call before it arrived"),
      );
    }
    const waiting = (cursor.waiting = PublicPromise.withResolvers());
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
      return PublicPromise.$resolve({ value, done: true });
    }
    const left = returned.bind(undefined, value);
    return cursor.query.$then(left, left);
  }
}

/// Calls `callback` in a microtask once the query has settled, before the reactions of the caller.
function onQuerySettled(query: Query<any, any>, callback: () => void) {
  // A query that is only started, sql`...`.execute(), does not end the process when it fails. What the caller makes
  // of it with then() or catch() is a promise like any other.
  $pokePromiseAsHandled(query);
  let settled = query[_settled];
  if (settled === null) {
    settled = query[_settled] = $newPromise<void>();
    if (!$isPromisePending(query)) {
      $resolvePromise(settled, undefined);
    }
  }
  settled.$then(callback);
}

Object.defineProperty(Query, Symbol.species, { value: PublicPromise });
Object.defineProperty(Query, Symbol.toStringTag, { value: "Query" });

enum SQLQueryResultMode {
  objects = 0,
  values = 1,
  raw = 2,
}

enum SQLQueryFlags {
  none = 0,
  allowUnsafeTransaction = 1 << 0,
  unsafe = 1 << 1,
  bigint = 1 << 2,
  simple = 1 << 3,
  notTagged = 1 << 4,
  /// sent by begin() / savepoint() themselves: nothing that cancels a handle's queries cancels it
  internal = 1 << 5,
  /// the handler gets no handle: it finds the text (sql.file()) and calls setText()
  deferredText = 1 << 6,
  copy = 1 << 9,
  cursor = 1 << 10,
}
/// Bits 7 and 8 of the flags: the SQLQueryResultMode asked for before the handle exists.
const resultModeShift = 7;

const enum SQLQueryStatus {
  none = 0,
  active = 1 << 1,
  cancelled = 1 << 2,
  error = 1 << 3,
  executed = 1 << 4,
}

export default {
  Query,
  CLOSE,
  onQuerySettled,
  SQLQueryFlags,
  SQLQueryResultMode,

  symbols: {
    _handle,
    _strings,
    _values,
    _flags,
    _results,
    _waiter,
    _stream,
  },
};
