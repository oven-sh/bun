// From Bun's src/js/bun/sql by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $isArray, $isCallable, $pokePromiseAsHandled, $thenOf } = require("internal/node-natives");
var {
  Query,
  SQLQueryFlags,
  onQuerySettled,
  symbols: { _flags, _strings, _waiter, _copy }
} = require("internal/bun/sql/query"), { PostgresAdapter } = require("internal/bun/sql/postgres"), { MySQLAdapter } = require("internal/bun/sql/mysql"), { SQLiteAdapter } = require("internal/bun/sql/sqlite"), { SQLHelper, SQLResultArray, transforms } = require("internal/bun/sql/shared"), { closeTimeoutMs } = require("internal/bun/sql/pool"), { parseOptions } = require("internal/bun/sql/options"), { SQLError, PostgresError, SQLiteError, MySQLError } = require("internal/bun/sql/errors"), { validateAbortSignal } = require("internal/bun/validators"), { resistStopPropagation } = require("internal/bun/shared"), AsyncContextFrame = require("internal/bun/async_context_frame"), { defineProperty, setPrototypeOf, hasOwn } = Object, propertyIsEnumerable = Object.prototype.propertyIsEnumerable, arraySlice = Array.prototype.slice;
function noop() {}
function adapterFromOptions(options) {
  switch (options.adapter) {
    case "postgres":
      return new PostgresAdapter(options);
    case "mysql":
    case "mariadb":
      return new MySQLAdapter(options);
    case "sqlite":
      return new SQLiteAdapter(options);
    default:
      throw Error(`Unsupported adapter: ${options.adapter}.`);
  }
}

class Client {
  client = this;
  pool;
  options;
  flags;
  handler = dispatchToPool.bind(this);
  reserve = reserve.bind(this);
  listen = listen.bind(this);
  array = array.bind(this);
  json = json.bind(this);
  constructor(pool, options) {
    this.pool = pool, this.options = options, this.flags = options.bigint ? SQLQueryFlags.bigint : SQLQueryFlags.none;
  }
}
class Scope {
  client;
  pool;
  flags;
  handler = dispatch.bind(this);
  kind;
  parent;
  connection;
  accepting = !0;
  finishing = null;
  awaitingAnswer = !1;
  error = null;
  running = /* @__PURE__ */ new Set;
  children = /* @__PURE__ */ new Set;
  whenIdle = null;
  onConnectionClosed = null;
  statements = null;
  distributed = !1;
  savepoints = 0;
  start = null;
  resolve = null;
  reject = null;
  failure = null;
  constructor(client, kind, parent, connection) {
    this.client = client, this.pool = client.pool, this.flags = client.flags | SQLQueryFlags.allowUnsafeTransaction, this.kind = kind, this.parent = parent, this.connection = connection;
  }
}
function isTemplateObject(strings) {
  if (!$isArray(strings.raw) || !hasOwn(strings, "raw"))
    return !1;
  if (propertyIsEnumerable.call(strings, "raw"))
    throw $ERR_INVALID_ARG_VALUE("strings", strings, "has an enumerable 'raw' property, so it is not a template object. Use sql.unsafe(), or define 'raw' with Object.defineProperty()");
  return !0;
}
function tag(strings, ...values) {
  if ($isArray(strings)) {
    if (!isTemplateObject(strings))
      return new SQLHelper(strings, values);
  } else if (typeof strings === "object" && !(strings instanceof Query) && !(strings instanceof SQLHelper))
    return new SQLHelper([strings], values);
  return new Query(strings, values, this.flags, this.handler, this.pool);
}
function unsafeQuery(target, text, values, flags, handler) {
  if (values == null)
    values = [], flags |= SQLQueryFlags.simple;
  else if ($isArray(values)) {
    if (values = arraySlice.call(values), values.length === 0)
      flags |= SQLQueryFlags.simple;
  }
  return new Query(text, values, target.flags | SQLQueryFlags.unsafe | flags, handler, target.pool);
}
function unsafe(text, values) {
  return unsafeQuery(this, text, values, SQLQueryFlags.none, this.handler);
}
function rejectQuery(err) {
  this.reject(err);
}
function onFileRead(query, text) {
  let handle = query.setText(text);
  if (handle !== null)
    this.handler(query, handle);
}
function readFileThenDispatch(query) {
  Bun.file(query[_strings]).text().then(onFileRead.bind(this, query), rejectQuery.bind(query));
}
function file(path, values) {
  return unsafeQuery(this, path, values, SQLQueryFlags.deferredText, readFileThenDispatch.bind(this));
}
function runOn(pool, pooledConnection, query, handle) {
  try {
    let connection = pool.getConnectionForQuery(pooledConnection);
    query.active = !0, handle.run(connection, query);
  } catch (err) {
    query.reject(err);
  }
}
function onQueryConnected(query, handle, err, pooledConnection) {
  if (query[_waiter] = null, err) {
    if (this.closedAtOnce)
      $pokePromiseAsHandled(query);
    return query.reject(err);
  }
  pooledConnection.bindQuery?.(query), runOn(this, pooledConnection, query, handle);
}
function dispatchToPool(query, handle) {
  let pool = this.pool;
  if (pool.closed)
    return query.reject(pool.connectionClosedError());
  pool.connect(query[_waiter] = onQueryConnected.bind(pool, query, handle));
}
function refusal(scope) {
  for (let around = scope;around !== null; around = around.parent) {
    let { error } = around;
    if (error !== null)
      return error;
  }
  return scope.kind === 0 /* reservation */ ? scope.pool.connectionClosedError() : scope.pool.invalidTransactionStateError("cannot run a query after its transaction or savepoint ended");
}
function isIdle(scope) {
  return scope.running.size === 0 && scope.children.size === 0;
}
function settleIfIdle(scope) {
  let whenIdle = scope.whenIdle;
  if (whenIdle !== null && isIdle(scope))
    scope.whenIdle = null, whenIdle();
}
function forget(query) {
  this.running.delete(query), settleIfIdle(this);
}
function start(scope, query, handle) {
  scope.running.add(query), onQuerySettled(query, forget.bind(scope, query)), runOn(scope.pool, scope.connection, query, handle);
}
function dispatch(query, handle) {
  if (!this.accepting || this.kind !== 0 /* reservation */ && this.pool.isInTransaction?.(this.connection) === !1)
    return $pokePromiseAsHandled(query), query.reject(refusal(this));
  start(this, query, handle);
}
function dispatchToReservation(_reserved, query, handle) {
  dispatch.call(this, query, handle);
}
function dispatchOwn(query, handle) {
  if (this.connection === null)
    return query.reject(refusal(this));
  start(this, query, handle);
}
var nothingToEnd = Symbol("nothingToEnd");
function dispatchEnd(commit, query, handle) {
  let connection = this.connection;
  if (connection === null)
    return query.reject(nothingToEnd);
  if (shut(this), abandonChildren(this, null), start(this, query, handle), commit && this.kind === 1 /* transaction */ && this.pool.isInTransaction?.(connection) === !0)
    send(this, this.statements.ROLLBACK, dispatchOwn.bind(this)).then(void 0, noop);
}
function send(scope, text, handler) {
  return new Query(text, [], scope.flags | SQLQueryFlags.unsafe | SQLQueryFlags.simple | SQLQueryFlags.internal, handler, scope.pool);
}
function shut(scope) {
  if (scope.accepting = !1, scope.kind !== 0 /* reservation */)
    for (let child of scope.children)
      shut(child);
}
function cancelRunning(scope, reason) {
  for (let query of scope.running)
    if (!(query[_flags] & SQLQueryFlags.internal)) {
      if (reason !== void 0)
        query.reject(reason);
      query.cancel();
    }
  for (let child of scope.children)
    cancelRunning(child, reason);
}
var kindNames = ["reservation", "transaction", "savepoint"];
function abandonCopies(scope, ended, copies = []) {
  for (let query of scope.running)
    if (query[_flags] & SQLQueryFlags.copy)
      query[_copy].abandon(`the ${kindNames[ended.kind]} ended before the COPY stream did`), copies.push(query);
  if (scope.kind !== 0 /* reservation */)
    for (let child of scope.children)
      abandonCopies(child, ended, copies);
  return copies;
}
function startNextTransaction(reservation) {
  for (let next of reservation.children) {
    let start = next.start;
    return next.start = null, start();
  }
}
function leave(scope, prepared = !1) {
  let connection = scope.connection;
  if (connection === null)
    return;
  scope.connection = null, scope.accepting = !1, abandonChildren(scope, null);
  let parent = scope.parent;
  if (parent !== null) {
    if (parent.children.delete(scope), parent.kind === 0 /* reservation */)
      startNextTransaction(parent);
    settleIfIdle(parent);
    return;
  }
  if (scope.pool.detachConnectionCloseHandler(connection, scope.onConnectionClosed), scope.kind === 0 /* reservation */)
    reservations.unregister(scope);
  scope.pool.release(connection, prepared);
}
function abandon(scope, err) {
  if (scope.connection === null)
    return;
  if (scope.connection = null, scope.accepting = !1, scope.error ??= err, err !== null)
    for (let query of scope.running)
      query.reject(err);
  if (abandonChildren(scope, err), scope.kind === 1 /* transaction */ && !scope.awaitingAnswer) {
    let failure = scope.failure;
    settle(scope, scope.reject, failure !== null && err !== null ? withCause(err, failure.error) : refusal(scope));
  }
  let whenIdle = scope.whenIdle;
  if (whenIdle !== null)
    scope.whenIdle = null, whenIdle();
}
function abandonChildren(scope, err) {
  let children = scope.children;
  for (let child of children)
    abandon(child, err);
  children.clear();
}
function onConnectionClosed(err) {
  let connection = this.connection;
  if (connection === null)
    return;
  if (abandon(this, err), this.kind === 0 /* reservation */)
    reservations.unregister(this);
  this.pool.release(connection);
}
function ownConnection(scope) {
  scope.pool.attachConnectionCloseHandler(scope.connection, scope.onConnectionClosed = onConnectionClosed.bind(scope));
}
function withCause(error, cause) {
  if (!Error.isError(error) || "cause" in error)
    return error;
  let copy = Error(error.message, { cause });
  return setPrototypeOf(copy, Object.getPrototypeOf(error)), Object.assign(copy, error);
}
function stopWaiting(timer, resolve) {
  clearTimeout(timer), resolve();
}
function idleOrTimeout(scope, ms) {
  if (ms === 0 || isIdle(scope))
    return;
  let { promise, resolve } = Promise.withResolvers(), timer = setTimeout(resolve, ms);
  return timer.unref(), scope.whenIdle = stopWaiting.bind(null, timer, resolve), promise;
}
function settle(scope, settler, value) {
  scope.resolve = scope.reject = scope.failure = null, settler?.(value);
}
function finish(scope, commit, grace) {
  return scope.finishing ??= end(scope, commit, grace);
}
async function end(scope, commit, grace) {
  let prepared = !1;
  try {
    if (grace !== void 0) {
      let idle = idleOrTimeout(scope, grace);
      if (idle !== void 0)
        await idle;
      cancelRunning(scope);
    }
    if (scope.connection === null)
      throw nothingToEnd;
    if (!commit && scope.pool.isInTransaction?.(scope.connection) === !1)
      return;
    let { BEFORE_COMMIT_OR_ROLLBACK, COMMIT, ROLLBACK } = scope.statements, last = commit ? COMMIT : ROLLBACK;
    if (BEFORE_COMMIT_OR_ROLLBACK) {
      await send(scope, BEFORE_COMMIT_OR_ROLLBACK, dispatchEnd.bind(scope, !1));
      let answer = await send(scope, last, dispatchOwn.bind(scope));
      return prepared = commit, answer;
    }
    try {
      return await send(scope, last, dispatchEnd.bind(scope, commit));
    } catch (err) {
      if (commit && scope.kind === 2 /* savepoint */ && scope.connection !== null)
        await send(scope, ROLLBACK, dispatchOwn.bind(scope)).then(void 0, noop);
      throw err;
    }
  } finally {
    leave(scope, prepared);
  }
}
async function run(scope, callback) {
  let parent = scope.parent;
  try {
    await (scope.kind === 2 /* savepoint */ ? send(parent, scope.statements.BEGIN, parent.handler) : send(scope, scope.statements.BEGIN, dispatchOwn.bind(scope)));
  } catch (err) {
    return leave(scope), settle(scope, scope.reject, err);
  }
  if (!scope.accepting) {
    if (scope.finishing === null && scope.connection !== null)
      await finish(scope, !1, void 0).then(void 0, noop);
    return settle(scope, scope.reject, refusal(scope));
  }
  let result;
  try {
    if (result = await callback(makeHandle(scope)), $isArray(result) && !SQLResultArray.isResult(result))
      result = await Promise.all(result);
  } catch (error) {
    scope.failure = { error };
  }
  if (!isIdle(scope)) {
    let copies = abandonCopies(scope, scope);
    if (copies.length > 0)
      shut(scope);
    for (let i = 0;i < copies.length; i++)
      try {
        await copies[i];
      } catch (error) {
        scope.failure ??= { error };
      }
  }
  let { failure, finishing: closing } = scope;
  if (closing !== null || scope.connection === null) {
    if (closing !== null)
      await $thenOf(closing, void 0, noop);
    return settle(scope, scope.reject, failure !== null ? failure.error : refusal(scope));
  }
  let answer;
  scope.awaitingAnswer = !0;
  try {
    answer = await finish(scope, failure === null, void 0);
  } catch (err) {
    if (failure === null)
      return settle(scope, scope.reject, err === nothingToEnd ? refusal(scope) : err);
    return settle(scope, scope.reject, err === nothingToEnd ? failure.error : withCause(err, failure.error));
  }
  if (failure !== null)
    return settle(scope, scope.reject, failure.error);
  if (scope.kind === 1 /* transaction */ && answer?.command === "ROLLBACK")
    return settle(scope, scope.reject, new PostgresError("COMMIT was rolled back by the server because the transaction was already aborted", {
      code: "ERR_POSTGRES_COMMIT_ROLLED_BACK"
    }));
  settle(scope, scope.resolve, result);
}
function transactionCommands(pool, options, distributed) {
  if (!distributed)
    return pool.getTransactionCommands(options);
  let commands = pool.getDistributedTransactionCommands(options);
  if (!commands)
    throw Error("This adapter doesn't support distributed transactions.");
  return commands;
}
function onTransactionConnected(scope, callback, err, pooledConnection) {
  if (err)
    return settle(scope, scope.reject, err);
  scope.connection = pooledConnection, ownConnection(scope), run(scope, callback);
}
function inCallerContext(fn, scope, callback) {
  return AsyncContextFrame.currentGraph() !== void 0 ? fn.bind(void 0, scope, callback) : AsyncContextFrame.run.bind(void 0, AsyncContextFrame.current(), fn, void 0, scope, callback);
}
function begin(distributed, optionsOrFn, fn) {
  let pool = this.pool, reservation = this instanceof Scope ? this : null;
  if (reservation !== null ? !reservation.accepting : pool.closed)
    return Promise.reject(pool.connectionClosedError());
  let options = optionsOrFn, callback = fn;
  if (distributed) {
    if (typeof optionsOrFn !== "string")
      return Promise.reject($ERR_INVALID_ARG_VALUE("name", optionsOrFn, "must be a string"));
  } else if ($isCallable(optionsOrFn))
    callback = optionsOrFn, options = void 0;
  else if (typeof optionsOrFn !== "string")
    return Promise.reject($ERR_INVALID_ARG_VALUE("options", optionsOrFn, "must be a string"));
  if (!$isCallable(callback))
    return Promise.reject($ERR_INVALID_ARG_VALUE("fn", callback, "must be a function"));
  let statements;
  try {
    statements = transactionCommands(pool, options, distributed);
  } catch (err) {
    return Promise.reject(err);
  }
  let { promise, resolve, reject } = Promise.withResolvers(), scope = new Scope(this.client, 1 /* transaction */, reservation, reservation && reservation.connection);
  if (scope.statements = statements, scope.distributed = distributed, scope.resolve = resolve, scope.reject = reject, reservation === null)
    pool.connect(inCallerContext(onTransactionConnected, scope, callback), !0);
  else if (reservation.children.add(scope).size === 1)
    run(scope, callback);
  else
    scope.start = inCallerContext(run, scope, callback);
  return promise;
}
function transactionOf(scope) {
  while (scope.kind === 2 /* savepoint */)
    scope = scope.parent;
  return scope;
}
function beginInsideTransaction(method) {
  throw this.pool.invalidTransactionStateError(transactionOf(this).distributed ? `cannot call ${method} inside a distributed transaction` : `cannot call ${method} inside a transaction use savepoint() instead`);
}
function savepoint(nameOrFn, fnOrName) {
  let name, callback;
  if ($isCallable(fnOrName))
    callback = fnOrName, name = $isCallable(nameOrFn) ? "" : nameOrFn;
  else
    callback = nameOrFn, name = fnOrName;
  if (name)
    name = String(name).replace(/[^a-zA-Z0-9_]/g, "_");
  let transaction = transactionOf(this);
  if (transaction.distributed)
    return Promise.reject(this.pool.invalidTransactionStateError("cannot call savepoint inside a distributed transaction"));
  if (!this.accepting)
    return Promise.reject(refusal(this));
  if (!$isCallable(callback))
    return Promise.reject($ERR_INVALID_ARG_VALUE("fn", callback, "must be a function"));
  let id = `s${transaction.savepoints++}${name ? `_${name}` : ""}`, { promise, resolve, reject } = Promise.withResolvers(), scope = new Scope(this.client, 2 /* savepoint */, this, this.connection);
  return scope.statements = {
    BEGIN: `SAVEPOINT ${id}`,
    COMMIT: `RELEASE SAVEPOINT ${id}`,
    ROLLBACK: `ROLLBACK TO SAVEPOINT ${id}`
  }, scope.resolve = resolve, scope.reject = reject, this.children.add(scope), run(scope, callback), promise;
}
async function closeTransaction(options) {
  let grace = closeTimeoutMs(options) ?? 0;
  if (this.connection === null)
    return;
  let transaction = transactionOf(this), { finishing } = transaction;
  if (finishing !== null) {
    await $thenOf(finishing, void 0, noop);
    return;
  }
  shut(transaction), transaction.error = transaction.pool.connectionClosedError();
  try {
    await finish(transaction, !1, grace);
  } catch (err) {
    if (err !== nothingToEnd)
      throw err;
  }
}
var reservations;
function releaseDropped(scope) {
  release.call(scope);
}
function release() {
  if (this.accepting)
    if (this.accepting = !1, isIdle(this))
      leave(this);
    else
      this.whenIdle = leave.bind(null, this), abandonCopies(this, this);
  return Promise.resolve(void 0);
}
async function endReservation(scope, grace) {
  let idle = idleOrTimeout(scope, grace);
  if (idle !== void 0)
    await idle;
  let connection = scope.connection;
  if (connection !== null)
    cancelRunning(scope, scope.pool.connectionClosedError()), connection.close();
}
async function closeReservation(options) {
  let grace = closeTimeoutMs(options) ?? 0;
  if (this.accepting)
    this.accepting = !1, this.finishing = endReservation(this, grace);
  await this.finishing;
}
function onReserveConnected(err, pooledConnection) {
  if (this.signal?.removeEventListener("abort", this.onAbort), err)
    return this.reject(err);
  let scope = new Scope(this.client, 0 /* reservation */, null, pooledConnection);
  ownConnection(scope);
  let handle = makeHandle(scope);
  (reservations ??= new FinalizationRegistry(releaseDropped)).register(handle, scope, scope), this.resolve(handle);
}
function onReserveAbort() {
  if (this.client.pool.cancelConnect(this.onConnected))
    this.reject(this.signal.reason);
}
function reserve(options) {
  let pool = this.pool;
  if (pool.closed)
    return Promise.reject(pool.connectionClosedError());
  if (!pool.supportsReservedConnections)
    return Promise.reject(Error("This adapter doesn't support connection reservation"));
  let signal = options?.signal;
  if (signal !== void 0) {
    try {
      validateAbortSignal(signal, "options.signal");
    } catch (err) {
      return Promise.reject(err);
    }
    if (signal.aborted)
      return Promise.reject(signal.reason);
  }
  let { promise, resolve, reject } = Promise.withResolvers(), pending = { client: this, signal, resolve, reject, onConnected: null, onAbort: null };
  if (pending.onConnected = onReserveConnected.bind(pending), signal === void 0)
    return pool.connect(pending.onConnected, !0), promise;
  if (pending.onAbort = onReserveAbort.bind(pending), signal.addEventListener("abort", pending.onAbort, resistStopPropagation({ __proto__: null, once: !0 })), pool.connect(pending.onConnected, !0), signal.aborted)
    onReserveAbort.call(pending);
  return promise;
}
function validateChannel(channel) {
  if (typeof channel !== "string" || channel.length === 0)
    throw $ERR_INVALID_ARG_VALUE("channel", channel, "must be a non-empty string");
  if (channel.includes("\x00"))
    throw $ERR_INVALID_ARG_VALUE("channel", channel, "must not contain null bytes");
  if (Buffer.byteLength(channel) > 63)
    throw $ERR_INVALID_ARG_VALUE("channel", channel, "must be at most 63 bytes");
}
function validateCallback(name, fn, optional) {
  if (!$isCallable(fn) && !(optional && fn === void 0))
    throw $ERR_INVALID_ARG_TYPE(name, "function", fn);
}
function listenUnsupported() {
  return Promise.reject(Error("LISTEN/NOTIFY is not supported by this adapter (PostgreSQL only)"));
}
async function listen(channel, onnotify, onlisten) {
  validateChannel(channel), validateCallback("onnotify", onnotify, !1), validateCallback("onlisten", onlisten, !0);
  let pool = this.pool;
  return "listen" in pool ? pool.listen(channel, onnotify, onlisten) : listenUnsupported();
}
function notify(channel, payload) {
  if (validateChannel(channel), payload === void 0)
    payload = "";
  else if (typeof payload !== "string")
    throw $ERR_INVALID_ARG_TYPE("payload", "string", payload);
  if (!("listen" in this.pool))
    return listenUnsupported();
  return new Query("SELECT pg_notify($1, $2)", [channel, payload], this.flags | SQLQueryFlags.unsafe, this.handler, this.pool).execute();
}
async function finishDistributed(commit, name) {
  let text = this.pool.getFinishDistributedSQL(commit, name);
  return await unsafeQuery(this, text, void 0, SQLQueryFlags.none, this.handler).execute();
}
function array(values, typeNameOrID) {
  return this.pool.array(values, typeNameOrID);
}
function json(value) {
  let pool = this.pool;
  return pool.json ? pool.json(value) : JSON.stringify(value);
}
function onClientConnected(handle, resolve, reject, err, pooledConnection) {
  if (err)
    return reject(err);
  this.release(pooledConnection), resolve(handle);
}
function connectClient(handle) {
  let pool = this.pool;
  if (pool.closed)
    return Promise.reject(pool.connectionClosedError());
  if (pool.isConnected())
    return Promise.resolve(handle);
  let { promise, resolve, reject } = Promise.withResolvers();
  return pool.connect(onClientConnected.bind(pool, handle, resolve, reject)), promise;
}
function connectScope(handle) {
  return this.connection === null ? Promise.reject(this.pool.connectionClosedError()) : Promise.resolve(handle);
}
async function closeClient(options) {
  await this.pool.close(options);
}
function flushClient() {
  return this.pool.flush();
}
function flushScope() {
  let connection = this.connection;
  if (connection === null)
    throw this.pool.connectionClosedError();
  return connection.flush ? connection.flush() : this.pool.flush();
}
var handleName = { __proto__: null, value: "sql", configurable: !0 };
function makeHandle(target) {
  let { client, pool, flags } = target, isReservation = target instanceof Scope && target.kind === 0 /* reservation */, queries = isReservation ? { client, pool, flags, handler: target.handler } : target, handle = tag.bind(queries);
  if (isReservation)
    queries.handler = dispatchToReservation.bind(target, handle);
  if (defineProperty(handle, "name", handleName), handle.unsafe = unsafe.bind(queries), handle.file = file.bind(queries), handle.notify = notify.bind(queries), handle.commitDistributed = finishDistributed.bind(queries, !0), handle.rollbackDistributed = finishDistributed.bind(queries, !1), handle.reserve = client.reserve, handle.listen = client.listen, handle.array = client.array, handle.json = client.json, handle.options = client.options, target instanceof Client)
    handle.connect = connectClient.bind(target, handle), handle.flush = flushClient.bind(target), handle.begin = handle.transaction = begin.bind(target, !1), handle.beginDistributed = handle.distributed = begin.bind(target, !0), handle.close = handle.end = closeClient.bind(target), handle[Symbol.asyncDispose] = closeClient.bind(target, void 0);
  else if (handle.connect = connectScope.bind(target, handle), handle.flush = flushScope.bind(target), isReservation)
    handle.begin = handle.transaction = begin.bind(target, !1), handle.beginDistributed = handle.distributed = begin.bind(target, !0), handle.close = handle.end = closeReservation.bind(target), handle.release = handle[Symbol.dispose] = handle[Symbol.asyncDispose] = release.bind(target);
  else
    handle.begin = handle.transaction = beginInsideTransaction.bind(target, "begin"), handle.beginDistributed = handle.distributed = beginInsideTransaction.bind(target, "beginDistributed"), handle.savepoint = savepoint.bind(target), handle.close = handle.end = closeTransaction.bind(target), handle[Symbol.asyncDispose] = closeTransaction.bind(target, void 0);
  return setPrototypeOf(handle, SQLPrototype);
}
function SQL(stringOrUrlOrOptions = void 0, definitelyOptionsButMaybeEmpty = {}) {
  if (new.target !== void 0 && new.target.prototype !== SQLPrototype)
    throw TypeError("Bun.SQL cannot be subclassed. Its methods are own properties of the client, so a subclass cannot override them. Wrap the client instead.");
  let options = parseOptions(stringOrUrlOrOptions, definitelyOptionsButMaybeEmpty);
  return makeHandle(new Client(adapterFromOptions(options), options));
}
var SQLPrototype = Object.create(Function.prototype, {
  constructor: { value: SQL, writable: !0, configurable: !0 }
});
defineProperty(SQL, "prototype", { value: SQLPrototype });
SQL.SQLError = SQLError;
SQL.PostgresError = PostgresError;
SQL.SQLiteError = SQLiteError;
SQL.MySQLError = MySQLError;
Object.assign(SQL, transforms);
var lazyDefaultSQL;
function defaultSQL() {
  return lazyDefaultSQL ??= AsyncContextFrame.run(void 0, SQL, void 0, void 0);
}
function callDefaultSQL(member, ...args) {
  return defaultSQL()[member].apply(void 0, args);
}
function defaultSQLOptions() {
  return defaultSQL().options;
}
function defaultSQLAsyncDispose() {
  return defaultSQL()[Symbol.asyncDispose];
}
var defaultSQLObject = function sql(strings, options) {
  if (new.target)
    return SQL(strings, options);
  return defaultSQL().apply(void 0, arguments);
}, defaultSQLMembers = [
  "unsafe",
  "file",
  "notify",
  "commitDistributed",
  "rollbackDistributed",
  "reserve",
  "listen",
  "array",
  "json",
  "connect",
  "flush",
  "begin",
  "transaction",
  "beginDistributed",
  "distributed",
  "close",
  "end"
];
for (let i = 0;i < defaultSQLMembers.length; i++)
  defaultSQLObject[defaultSQLMembers[i]] = callDefaultSQL.bind(void 0, defaultSQLMembers[i]);
defineProperty(defaultSQLObject, "options", { get: defaultSQLOptions });
defineProperty(defaultSQLObject, Symbol.asyncDispose, { get: defaultSQLAsyncDispose });
setPrototypeOf(defaultSQLObject, SQLPrototype);
var in_default = {
  default: defaultSQLObject,
  SQL
};
module.exports = in_default;
