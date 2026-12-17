// A connection works from the event loop of one thread, and any thread of the program can block. So only the thread that made
// a client and the main thread have pools of their own, and the service thread serves all others. Use this module only behind USES_THREADS.
import type { BaseSQLAdapter, PooledConnection, PooledConnectionFlags } from "./pool";
import type { BaseQueryHandle, QueryStrings } from "./query";
import type { DatabaseAdapter } from "./shared";

type Query = import("./query").Query<any, any>;
type Pool = BaseSQLAdapter<any, any>;
type OnConnected = (err: any, lease: any) => void;
type Task = (shared: SharedPool) => void;

const threads = require("internal/threads");
const AsyncContextFrame = require("internal/async_context_frame");
const {
  Query,
  SQLQueryFlags,
  symbols: { _waiter },
} = require("internal/sql/query");
const { closeTimeoutMs } = require("internal/sql/pool");
// The cast: as in pool.ts.
const { SQLDialect, SQLResultArray, firstKeyword, isUnsafeTransactionStart } =
  require("internal/sql/shared") as typeof import("./shared").default;

/** In order. False if that thread cannot be started, which takes a live Thread. */
const tryCallOnServiceThread: (callback: () => void) => boolean = $newCppFunction(
  "InternalThreads.cpp",
  "jsTryCallOnServiceThread",
  1,
);

const SWEEP_MS = 100;
const BLOCKED_AFTER_MS = 2000;

function noop() {}

function locked<T>(object: object, fn: () => T): T {
  threads.lock(object);
  try {
    return fn();
  } finally {
    threads.unlock(object);
  }
}

/// This thread stays alive until another calls the result, and then runs what that is given.
function expectAnswer(ofThisThread: object): (answer: () => void) => void {
  const keepAlive = setInterval(noop, 2 ** 31 - 1);
  return answer => threads.callOnThreadOf(ofThisThread, () => (clearInterval(keepAlive), answer()));
}

function closePool(pool: Pool, timeoutMs: number | undefined) {
  return pool.close(timeoutMs === undefined ? undefined : { timeout: timeoutMs / 1000 });
}

function threadEndedError(pool: Pool) {
  return pool.error("CONNECTION_CLOSED", "Connection closed because its thread has ended");
}

/** Whether its first statement begins, continues or ends a transaction of its session. */
function controlsTransaction(sql: string): boolean {
  switch (firstKeyword(sql)) {
    case "COMMIT":
    case "ROLLBACK":
      return !/\b(?:commit|rollback)\s+prepared\b/i.test(sql);
    case "END":
    case "ABORT":
    case "SAVEPOINT":
    case "RELEASE":
      return true;
    case "PREPARE":
      return /\bprepare\s+transaction\b/i.test(sql);
    case "SET":
      return /\bautocommit\s*:?=\s*['"]?(?:0|off|false)\b/i.test(sql);
    default:
      return isUnsafeTransactionStart(sql);
  }
}

/// If so, release() closes it.
function isLeftInTransaction({ connection, flags }: PooledConnection) {
  const prepared: PooledConnectionFlags.prepared = 4;
  return connection?.inTransaction === true && !(flags & prepared);
}

class PoolGroup {
  /// Of the thread that made the client.
  readonly first: Pool;
  /// If a Thread made the client. A connection that the service thread held for the main thread would keep the process alive.
  #ofMainThread: Pool | null = null;
  /// Those of the two that have not finished closing, and those that have work.
  readonly #open = new Set<Pool>();
  readonly #busy = new Set<Pool>();
  #isSharedOpen = false;
  #shared: SharedPool | null = null;
  readonly leases = new Set<Lease>();
  readonly client: WeakRef<object>;
  closed = false;
  readonly newPool: () => Pool;
  readonly #newRemotePool = () => new RemotePool(this);

  constructor(client: object, first: Pool, newPool: (options: Pool["connectionInfo"]) => unknown) {
    threads.markAsOfThisThread(first);
    this.client = new WeakRef(client);
    this.#open.$add((this.first = first));
    this.newPool = () => {
      const pool = AsyncContextFrame.run(first.callbackAsyncContext, newPool, undefined, first.connectionInfo) as Pool;
      threads.takeOwnership(pool);
      pool.refuses = controlsTransaction;
      return pool;
    };
  }

  poolOfThisThread(): DatabaseAdapter<any, any, any> {
    if (!threads.isOfAnotherThread(this.first)) return this.first;
    if (threads.onSpawnedThread()) return threads.ofThread(this.#newRemotePool);
    if (this.#ofMainThread === null) {
      const pool = (this.#ofMainThread = this.newPool());
      pool.group = this;
      this.#open.$add(pool);
    }
    return this.#ofMainThread;
  }

  /// Either close() sees that it has work, or this is false.
  admit(pool: Pool): boolean {
    return locked(this, () => !this.closed && !!this.#busy.$add(pool));
  }

  becameIdle(pool: Pool) {
    this.#busy.$delete(pool);
  }

  /// Before new work is posted. Either close() is going to close the shared pool, or this gives the error to refuse with.
  admitToShared(): Error | undefined {
    if (!this.#isSharedOpen && !this.closed) {
      if (!tryCallOnServiceThread(noop)) return new RangeError("Cannot start the thread for shared SQL connections");
      locked(this, () => (this.#isSharedOpen ||= !this.closed));
    }
    return this.closed ? this.first.connectionClosedError() : undefined;
  }

  /// To the service thread, with the caller's async context.
  post(task: Task) {
    const context = AsyncContextFrame.current();
    tryCallOnServiceThread(() => {
      AsyncContextFrame.run(context, task, undefined, (this.#shared ??= new SharedPool(this)));
    });
  }

  async close(options?: { timeout?: number }): Promise<void> {
    const timeoutMs = closeTimeoutMs(options);
    locked(this, () => (this.closed = true));
    const { promise, resolve } = Promise.withResolvers<boolean>();
    let own: Promise<unknown> | undefined;
    let others = 0;
    const onClosed = threads.onThisThread(() => --others === 0 && resolve(false));
    if (this.#isSharedOpen) {
      others++;
      // From then on the service thread keeps the process alive.
      const hasBegun = expectAnswer(onClosed);
      this.post(({ pool }) => {
        closePool(pool, timeoutMs).$then(() => ((this.#isSharedOpen = false), onClosed()));
        hasBegun(noop);
      });
    }
    this.#open.$forEach(pool => {
      const close = () => closePool(pool, timeoutMs).$then(() => this.#open.$delete(pool));
      if (!threads.isOfAnotherThread(pool)) return void (own = close());
      const isBusy = this.#busy.$has(pool);
      if (isBusy) others++;
      threads.callOnThreadOf(pool, () => close().$then(isBusy ? onClosed : noop));
    });

    if (others !== 0) {
      const timer =
        timeoutMs === undefined ? this.#watchForBlockedThread(resolve) : setInterval(resolve, timeoutMs, false);
      const isBlocked = await promise;
      clearInterval(timer);
      // It may be waiting for this thread, and any other query for its locks.
      if (isBlocked) {
        return process.emitWarning(
          "sql.close() stopped waiting because a thread is blocked. Unfinished queries continue when it returns to its event loop",
        );
      }
    }
    await own;
  }

  /// Calls back if the event loop of a thread that close() needs does not answer.
  #watchForBlockedThread(onBlocked: (isBlocked: true) => void) {
    const silent = new Set<object>();
    const forEachNeeded = (fn: (marked: object) => void) => {
      this.#busy.$forEach(fn);
      this.leases.$forEach(lease => lease.isOver || fn(lease.user));
    };
    const ask = (marked: object) => {
      if (!threads.isOfAnotherThread(marked)) return;
      silent.$add(marked);
      threads.callOnThreadOf(marked, () => silent.$delete(marked));
    };
    forEachNeeded(ask);
    const timer = setInterval(() => {
      // What is left may be a reservation that is never released.
      timer.unref();
      forEachNeeded(marked => silent.$has(marked) && onBlocked(true));
      forEachNeeded(ask);
    }, BLOCKED_AFTER_MS) as NodeJS.Timeout;
    return timer;
  }
}

let droppedClients: FinalizationRegistry<Pool> | undefined;
function closeDropped(pool: Pool) {
  pool.close();
}

/// Only the service thread uses it.
class SharedPool {
  readonly pool: Pool;
  readonly #leases: Set<Lease>;
  readonly #connectors = new Set<(err: Error | null) => void>();
  #sweeper: ReturnType<typeof setInterval> | undefined;
  lastUser: object;

  constructor(group: PoolGroup) {
    const { first } = group;
    const pool = (this.pool = group.newPool());
    pool.dialsOnDemand = true;
    // They could block, and so could the code that awaits a promise that they settle.
    pool.runUserCallback = (callback, err) => {
      if (callback) threads.callOnThreadOf(this.lastUser, () => first.runUserCallback(callback, err));
    };
    this.lastUser = first;
    this.#leases = group.leases;
    const client = group.client.deref();
    if (client) (droppedClients ??= new FinalizationRegistry(closeDropped)).register(client, pool);
  }

  /// Also for one query, so that none of another thread is sent behind one that leaves a transaction open or waits for a lock.
  #reserve(waiter: OnConnected) {
    this.pool.connect(waiter, true);
    this.#updateSweeper();
  }

  run(remote: RemoteQuery, lease: Lease | null, onSettled: (isOk: boolean, value: any, isQuiet: boolean) => void) {
    const pool = this.pool;
    const context = AsyncContextFrame.current();
    let used: PooledConnection | null = null;
    const dispatch = (query: Query, handle: BaseQueryHandle<any>) => {
      const onConnected = (err: Error | null, connection: PooledConnection | null) => {
        query[_waiter] = null;
        if (connection === null) return query.reject(err ?? pool.connectionClosedError());
        used = connection;
        try {
          AsyncContextFrame.run(context, handle.run, handle, pool.getConnectionForQuery(connection), query);
        } catch (err) {
          query.reject(err as Error);
        }
      };
      if (lease !== null) onConnected(null, lease.connection);
      else this.#reserve((query[_waiter] = onConnected));
    };
    const query = (remote.running = new Query(
      remote.text,
      remote.values,
      remote.flags | SQLQueryFlags.unsafe,
      dispatch,
      pool,
    ));
    const settle = (isOk: boolean, value: any) => {
      remote.running = null;
      try {
        if (isOk && lease === null && isLeftInTransaction(used!)) {
          throw pool.error(
            "UNSAFE_TRANSACTION",
            "The query left a transaction open, which is rolled back. Only use sql.begin or sql.reserve on this thread",
          );
        }
        if (isOk) describeNow(value);
        onSettled(isOk, value, used !== null || pool.closedAtOnce);
      } catch (err) {
        onSettled(false, err, false);
      }
      // Last, so that this answer comes before that of whoever gets the connection.
      if (lease !== null) this.release(lease);
      else if (used !== null) pool.release(used);
      this.#updateSweeper();
    };
    query.$then(settle.bind(undefined, true), settle.bind(undefined, false));
    if (lease !== null) lease.uses++;
    query.execute();
  }

  whenConnected(callback: (err: Error | null) => void) {
    const pool = this.pool;
    if (pool.isConnected()) return callback(null);
    if (this.#connectors.add(callback).size !== 1) return;
    this.#reserve((err, connection) => {
      for (const connector of this.#connectors) connector(err);
      this.#connectors.clear();
      if (!err) pool.release(connection);
    });
    // Or a reservation that waits for this would get the connection.
    if (this.#connectors.size !== 0) pool.queue.unshift(pool.queue.pop()!);
  }

  grant(lease: Lease) {
    this.#reserve(
      (lease.waiter = (err, connection: PooledConnection) => {
        lease.waiter = null;
        if (!err) {
          lease.connection = connection;
          this.#leases.add(lease);
          this.pool.attachConnectionCloseHandler(connection, (lease.onClosed = err => this.#lose(lease, err)));
        }
        lease.answer(() => lease.user.onAnswer(lease, err));
      }),
    );
  }

  /// Ends one of its `uses`.
  release(lease: Lease, prepared = false) {
    if (--lease.uses !== 0) return;
    if (lease.waiter !== null && this.pool.cancelConnect(lease.waiter)) lease.answer(noop);
    this.#takeBack(lease, prepared);
    this.#updateSweeper();
  }

  #takeBack(lease: Lease, prepared = false) {
    const { connection } = lease;
    if (connection === null) return;
    lease.connection = null;
    this.#leases.delete(lease);
    this.pool.detachConnectionCloseHandler(connection, lease.onClosed!);
    this.pool.release(connection, prepared);
  }

  #lose(lease: Lease, err: Error) {
    this.#takeBack(lease);
    // Behind the answer to a COMMIT that has just come.
    Promise.$resolve().$then(() => threads.callOnThreadOf(lease.user, () => lease.lose(err)));
  }

  #updateSweeper() {
    if (this.#leases.size + this.pool.queue.length !== 0) {
      this.#sweeper ??= AsyncContextFrame.run(undefined, () => setInterval(() => this.#sweep(), SWEEP_MS));
    } else if (this.#sweeper !== undefined) {
      clearInterval(this.#sweeper);
      this.#sweeper = undefined;
    }
  }

  #sweep() {
    for (const lease of this.#leases) {
      // In this order: a thread releases it and then ends.
      if (!threads.isOfEndedThread(lease.user) || lease.isOver) continue;
      lease.connection!.retire();
      this.#lose(lease, threadEndedError(this.pool));
    }
    this.pool.redialOrGiveUp();
    this.#updateSweeper();
  }
}

/// The first read of `statement` needs the native query, which is of this thread.
function describeNow(results: any) {
  if (!results) return;
  if (SQLResultArray.isResult(results)) results.statement = results.statement;
  else for (let i = 0; i < results.length; i++) describeNow(results[i]);
}

/// A connection of the service thread, for a transaction or a reservation of another.
class Lease {
  readonly user: RemotePool;
  readonly answer: (answer: () => void) => void;

  // Of the user's thread.
  onConnected: OnConnected | null;
  closeHandler: ((err: Error) => void) | null = null;
  isOver = false;

  // Of the service thread.
  waiter: OnConnected | null = null;
  connection: PooledConnection | null = null;
  onClosed: ((err: Error) => void) | null = null;
  /// That of its user, and one for each query that is running.
  uses = 1;

  constructor(user: RemotePool, onConnected: OnConnected) {
    this.user = user;
    this.answer = expectAnswer(user);
    this.onConnected = onConnected;
  }

  lose(err: Error) {
    if (this.isOver) return;
    this.isOver = true;
    this.closeHandler?.(err);
  }

  close() {
    if (this.isOver) return;
    this.user.group.post(() => this.connection?.close());
    this.lose(this.user.connectionClosedError());
  }
}

/// In place of a Lease. The service thread takes a connection and gives it back, whatever the thread of the query does meanwhile.
const anyConnection = { bindQuery: undefined };

class RemoteQuery implements BaseQueryHandle<Lease | null> {
  readonly #user: RemotePool;
  readonly text: string;
  readonly values: unknown[];
  readonly flags: number;
  #mode = 0;
  #isPending = false;
  /// Of the service thread.
  running: Query | null = null;

  constructor(user: RemotePool, text: string, values: unknown[], flags: number) {
    this.#user = user;
    this.text = text;
    this.values = values;
    this.flags = flags;
  }

  /// `flags` has the mode that the query starts with.
  setMode(mode: number) {
    if (this.#isPending && mode !== this.#mode) {
      threads.throwConcurrentAccessError("On this thread, call values() or raw() before the query starts");
    }
    this.#mode = mode;
  }

  run(lease: Lease | null, query: Query) {
    const user = this.#user;
    const answer = expectAnswer(user);
    const onSettled = (isOk: boolean, value: any, isQuiet: boolean) =>
      answer(() => {
        this.#isPending = false;
        // as in onQuerySettled()
        if (isQuiet) $pokePromiseAsHandled(query);
        if (isOk) query.resolve(value);
        else query.reject(value);
      });
    const task: Task = shared => shared.run(this, lease, onSettled);
    this.#isPending = true;
    if (lease === null) user.postNewWork(task, err => ((this.#isPending = false), onSettled(false, err, false)));
    else user.group.post(task);
  }

  cancel() {
    if (this.#isPending) this.#user.group.post(() => this.running?.cancel());
  }
}

/// What a thread that has not made the client has for a pool. Its transactions run on it, and only their statements are sent on.
class RemotePool extends SQLDialect implements DatabaseAdapter<any, Lease | null, RemoteQuery> {
  readonly group: PoolGroup;
  readonly connectionInfo: Pool["connectionInfo"];
  readonly supportsReservedConnections = true;
  readonly #waiting = new Map<OnConnected, Lease>();
  readonly isRemote = true;

  constructor(group: PoolGroup) {
    super();
    threads.markAsOfThisThread(this);
    this.group = group;
    // A copy, so that options that are restricted throw here and not on the service thread.
    this.connectionInfo = { ...group.first.connectionInfo };
  }

  postNewWork(task: Task, onRefused: (err: Error) => void) {
    const refusal = this.group.admitToShared();
    if (refusal) return onRefused(refusal);
    this.group.post(shared => {
      shared.lastUser = this;
      task(shared);
    });
  }

  whenConnected(callback: (err: Error | null) => void) {
    const answer = expectAnswer(this);
    const onDone = (err: Error | null) => answer(() => callback(err));
    this.postNewWork(shared => shared.whenConnected(onDone), onDone);
  }

  createQueryHandle(text: string, values: unknown[], flags: number) {
    if (flags & SQLQueryFlags.copy) this.copyStream();
    return new RemoteQuery(this, text, values, flags);
  }

  connect(onConnected: OnConnected, reserved = false) {
    if (!reserved) return onConnected(null, anyConnection);
    // Nothing tells when the heir of a Thread ends, which the service thread is too.
    if (threads.isOfEndedThread(this)) return onConnected(threadEndedError(this.group.first), null);
    const lease = new Lease(this, onConnected);
    this.#waiting.set(onConnected, lease);
    this.postNewWork(
      shared => shared.grant(lease),
      err => ((lease.isOver = true), lease.answer(() => this.onAnswer(lease, err))),
    );
  }

  onAnswer(lease: Lease, err: Error | null) {
    const onConnected = lease.onConnected!;
    if (!this.#waiting.delete(onConnected)) return;
    // It would keep the handle of a reservation from being collected.
    lease.onConnected = null;
    onConnected(err, err ? null : lease);
  }

  cancelConnect(onConnected: OnConnected) {
    const lease = this.#waiting.get(onConnected);
    if (lease !== undefined) this.release(lease);
    return this.#waiting.delete(onConnected);
  }

  release(lease: Lease, prepared = false) {
    if (lease.isOver) return;
    lease.isOver = true;
    this.group.post(shared => shared.release(lease, prepared));
  }

  getConnectionForQuery(lease: Lease | typeof anyConnection) {
    if (!(lease instanceof Lease)) return null;
    // Or a COMMIT would race with the sweep.
    if (threads.isThreadEnding() || threads.isOfEndedThread(this)) {
      this.group.post(() => lease.connection?.retire());
      throw threadEndedError(this.group.first);
    }
    return lease;
  }
  attachConnectionCloseHandler(lease: Lease, handler: (err: Error) => void) {
    lease.closeHandler = handler;
  }
  detachConnectionCloseHandler(lease: Lease) {
    lease.closeHandler = null;
  }

  get closed() {
    return this.group.closed;
  }
  /// Only the service thread knows, see whenConnected().
  isConnected() {
    return false;
  }
  /// The service thread sends each query at once.
  flush() {}
  close(options?: { timeout?: number }) {
    return this.group.close(options);
  }

  error(code: string, message: string) {
    return this.group.first.error(code, message);
  }
  normalizeQuery(strings: QueryStrings, values: unknown[]) {
    return this.group.first.normalizeQuery(strings, values);
  }
  array(values: any[], typeNameOrID?: number | string) {
    return this.group.first.array(values, typeNameOrID);
  }
  copyStream(): never {
    return threads.throwConcurrentAccessError("Only the thread that created an SQL client can use its COPY streams");
  }
  getTransactionCommands(options?: string) {
    return this.group.first.getTransactionCommands(options);
  }
  getDistributedTransactionCommands(name: string) {
    return this.group.first.getDistributedTransactionCommands(name);
  }
  getFinishDistributedSQL(commit: boolean, name: string) {
    return this.group.first.getFinishDistributedSQL(commit, name);
  }
}

export type { PoolGroup };

export default { PoolGroup };
