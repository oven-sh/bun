// From Bun's src/js/internal/sql/pool by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_VALUE, $getByIdDirect, $isArray, $isObject, $isPromise, $natives } = require("internal/node-natives");
var {
  SQLQueryFlags,
  onQuerySettled,
  symbols: { _results }
} = require("internal/bun/sql/query"), { SQLDialect, SQLResultArray, isUnsafeTransactionStart } = require("internal/bun/sql/shared"), { describeAddress } = require("internal/bun/sql/options"), AsyncContextFrame = require("internal/bun/async_context_frame"), { isStoppedModuleGraphRunning } = require("internal/bun/shared"), monotonicNowMs = $natives.monotonicNowMs, hotReloadGeneration = $natives.hotReloadGeneration;
class Reservation {
  onConnected;
  constructor(onConnected) {
    this.onConnected = onConnected;
  }
}

class PooledConnection {
  adapter;
  connection = null;
  state = 0 /* connecting */;
  closeHandlers = /* @__PURE__ */ new Set;
  flags = 0;
  queryCount = 0;
  connectStartedAt = monotonicNowMs();
  connectAttempts = 0;
  retryTimer = null;
  saslprep;
  otherPassword;
  #releaseQuery;
  constructor(adapter) {
    this.adapter = adapter, this.saslprep = adapter.saslprep === !0, this.#releaseQuery = adapter.release.bind(adapter, this);
  }
  async#startConnection() {
    let adapter = this.adapter;
    this.connection = await createPooledConnectionHandle(adapter, adapter.connectionInfo, adapter.ownerCallback(this.#handleConnected.bind(this)), adapter.ownerCallback(this.#handleNativeClose.bind(this)), adapter.ownerCallback(this.#handleRetire.bind(this)), this);
  }
  #isConnectFailure(err) {
    let adapter = this.adapter;
    return err instanceof adapter.ErrorClass && err.code === adapter.codePrefix + "CONNECTION_FAILED";
  }
  async dial() {
    try {
      await this.adapter.runAsOwner(this.#startConnection, this);
    } catch (err) {
      this.#handleClose(err);
    }
    if (this.state === 2 /* closed */)
      this.connection?.close(), this.connection = null;
  }
  #handleConnected(_err, connection) {
    if (this.state !== 0 /* connecting */)
      return;
    this.connection = connection, this.state = 1 /* open */, this.adapter.connectionOpened(this);
  }
  #handleNativeClose(err) {
    this.#handleClose(this.state === 0 /* connecting */ ? this.adapter.withAddress(err) : err);
  }
  #handleClose(err) {
    if (this.state === 2 /* closed */)
      return;
    let connection = this.connection;
    if (this.connection = null, this.state === 0 /* connecting */ && tryOtherPassword(this, err, connection)) {
      this.dial();
      return;
    }
    if (this.state === 0 /* connecting */ && this.#isConnectFailure(err) && this.#canKeepRetrying()) {
      let delay = Math.min(20 * 2 ** ++this.connectAttempts, 1000);
      this.retryTimer = setTimeout(PooledConnection.#retryTimerFired, delay, this, err);
      return;
    }
    this.#finishClose(err);
  }
  #handleRetire() {
    if (this.state !== 1 /* open */)
      return;
    this.flags |= 2 /* retiring */, this.adapter.readyConnections.delete(this);
  }
  retire() {
    if (this.#handleRetire(), this.queryCount === 0)
      this.close();
  }
  moveTo(adapter) {
    this.adapter = adapter, this.#releaseQuery = adapter.release.bind(adapter, this);
  }
  static #retryTimerFired(self, err) {
    if (self.retryTimer = null, self.#canKeepRetrying())
      self.dial();
    else
      self.#finishClose(err);
  }
  #canKeepRetrying() {
    let adapter = this.adapter;
    if (adapter.closed || adapter.queue.length === 0)
      return !1;
    let connectionTimeout = $getByIdDirect(adapter.connectionInfo, "connectionTimeout") ?? 30000;
    return connectionTimeout > 0 && monotonicNowMs() - this.connectStartedAt < connectionTimeout;
  }
  #finishClose(err) {
    let established = this.state === 1 /* open */;
    this.state = 2 /* closed */, this.flags = 0, this.adapter.connectionClosed(this, err || this.adapter.connectionClosedError(), established);
  }
  destroy() {
    if (this.retryTimer !== null)
      clearTimeout(this.retryTimer), this.retryTimer = null;
    if (this.connection?.close(), this.state !== 2 /* closed */)
      this.#finishClose(this.adapter.connectionClosedError());
  }
  bindQuery(query) {
    onQuerySettled(query, this.#releaseQuery);
  }
  close() {
    if (this.state === 1 /* open */)
      this.connection.close();
  }
  flush() {
    this.connection?.flush();
  }
}
function closeTimeoutMs(options) {
  let timeout = options?.timeout;
  if (timeout == null)
    return;
  let seconds = Number(timeout);
  if (seconds > 2147483648 || seconds < 0 || seconds !== seconds)
    throw $ERR_INVALID_ARG_VALUE("options.timeout", seconds, "must be a non-negative integer less than 2^31");
  return Math.min(seconds * 1000, 2147483647);
}
function idleFirst(a, b) {
  return a.queryCount - b.queryCount;
}
function sameOption(a, b) {
  if (a === b)
    return !0;
  if (!$isObject(a) || !$isObject(b))
    return !1;
  if ($isArray(a)) {
    if (!$isArray(b) || a.length !== b.length)
      return !1;
    for (let i = 0;i < a.length; i++)
      if (!sameOption(a[i], b[i]))
        return !1;
    return !0;
  }
  if (ArrayBuffer.isView(a))
    return ArrayBuffer.isView(b) && Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
  let prototype = Object.getPrototypeOf(a);
  if (prototype !== null && prototype !== Object.prototype || Object.getPrototypeOf(b) !== prototype)
    return !1;
  let keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length)
    return !1;
  for (let i = 0;i < keys.length; i++)
    if (!sameOption(a[keys[i]], b[keys[i]]))
      return !1;
  return !0;
}
var connectionSettings = [
  "adapter",
  "hostname",
  "port",
  "username",
  "password",
  "database",
  "path",
  "sslMode",
  "tls",
  "query",
  "prepare",
  "idleTimeout",
  "connectionTimeout",
  "maxLifetime",
  "allowPublicKeyRetrieval",
  "foundRows",
  "channelBinding"
];
function sameSettings(a, b) {
  let x = a.connectionInfo, y = b.connectionInfo;
  if ($isObject(x.password) || a.ownerGraphFrame !== void 0 || b.ownerGraphFrame !== void 0)
    return !1;
  for (let i = 0;i < connectionSettings.length; i++)
    if (!sameOption(x[connectionSettings[i]], y[connectionSettings[i]]))
      return !1;
  return $getByIdDirect(x, "transform")?.column.from === $getByIdDirect(y, "transform")?.column.from;
}
var hotPools = /* @__PURE__ */ new Set, sweptGeneration = 0;
function retireUnusedPools(generation) {
  sweptGeneration = generation;
  for (let pool of hotPools)
    if (pool.generation !== generation) {
      if (!pool.asked)
        pool.retire(), hotPools.delete(pool);
      pool.asked = !1;
    }
}
function saslprep(password) {
  return password.replace(/[\u00a0\u1680\u2000-\u200b\u202f\u205f\u3000]/g, " ").replace(/\u034f|\u200d|[\ufe00-\ufe0f]|[\u00ad\u1806\u180b-\u180d\u200c\u2060\ufeff]/g, "").normalize("NFKC");
}
function tryOtherPassword(login, err, connection) {
  if (!login.otherPassword || err?.errno !== "28P01" || connection?.sasl !== !0)
    return !1;
  return login.otherPassword = !1, login.saslprep = !login.saslprep, !0;
}
async function createPooledConnectionHandle(adapter, options, onConnected, onClose, onRetire, login) {
  let {
    hostname,
    port,
    username,
    tls,
    query,
    database,
    sslMode,
    idleTimeout = 0,
    connectionTimeout = 30000,
    maxLifetime = 0,
    prepare = !0,
    path,
    allowPublicKeyRetrieval = !1,
    foundRows,
    channelBinding,
    transform
  } = { __proto__: null, ...options };
  if (isStoppedModuleGraphRunning())
    return null;
  let password = options.password;
  if (typeof password === "function")
    password = password();
  if (password && $isPromise(password))
    password = await password;
  if (login.state === 2 /* closed */)
    return null;
  password = String(password || "");
  let prepared = saslprep(password);
  login.otherPassword ??= options.adapter === "postgres" && prepared !== password;
  try {
    return adapter.createNativeConnection(hostname, Number(port), username || "", password, database || "", sslMode, tls || null, query || "", path || "", onConnected, onClose, idleTimeout, connectionTimeout, maxLifetime, !prepare, !!allowPublicKeyRetrieval, onRetire, foundRows, channelBinding === "disable" ? 0 : channelBinding === "require" ? 2 : 1, transform?.column.from, login.saslprep ? prepared : password);
  } catch (err) {
    throw adapter.withAddress(err);
  }
}
function addResult(query, result) {
  let results = query[_results];
  if (!results)
    query[_results] = result;
  else if (SQLResultArray.isResult(results))
    query[_results] = [results, result];
  else
    results.push(result);
}
function onRejectQuery(query, err) {
  query.reject(err);
}

class BaseSQLAdapter extends SQLDialect {
  connectionInfo;
  supportsReservedConnections = !0;
  connections = [];
  readyConnections = /* @__PURE__ */ new Set;
  queue = [];
  totalQueries = 0;
  saslprep;
  #dialsHeld = !1;
  #most = 0;
  #refusedAt = -1 / 0;
  #tries = 0;
  generation = hotReloadGeneration();
  asked = !1;
  #closing = null;
  #tornDown = !1;
  #closeTimers = [];
  callbackAsyncContext;
  ownerGraphFrame;
  runAsOwner(dial, thisValue) {
    let graphFrame = this.ownerGraphFrame;
    return graphFrame === void 0 && AsyncContextFrame.currentGraph() === void 0 ? dial.call(thisValue) : AsyncContextFrame.run(graphFrame, dial, thisValue);
  }
  ownerCallback(callback) {
    let graphFrame = this.ownerGraphFrame;
    if (graphFrame === void 0)
      return callback;
    return AsyncContextFrame.run.bind(void 0, graphFrame, callback, void 0);
  }
  withAddress(err) {
    if (err instanceof this.ErrorClass && err.code === this.codePrefix + "CONNECTION_REFUSED")
      err.message = `Failed to connect to ${describeAddress(this.connectionInfo)}`;
    return err;
  }
  runUserCallback(callback, err) {
    if (callback)
      try {
        AsyncContextFrame.run(this.callbackAsyncContext, callback, this.connectionInfo, err);
      } catch (thrown) {
        reportError(thrown);
      }
  }
  constructor(connectionInfo) {
    super();
    if (this.connectionInfo = connectionInfo, this.ownerGraphFrame = AsyncContextFrame.currentGraphFrame(), this.callbackAsyncContext = $getByIdDirect(connectionInfo, "onconnect") || $getByIdDirect(connectionInfo, "onclose") ? AsyncContextFrame.current() : void 0, this.generation !== -1)
      hotPools.add(this);
  }
  get closed() {
    return this.#closing !== null;
  }
  closedAtOnce = !1;
  error(code, message) {
    return new this.ErrorClass(message, { code: this.codePrefix + code });
  }
  createQueryHandle(sql, values, flags) {
    if (!(flags & SQLQueryFlags.allowUnsafeTransaction) && this.connectionInfo.max !== 1 && isUnsafeTransactionStart(sql))
      throw this.error("UNSAFE_TRANSACTION", "Only use sql.begin, sql.reserved or max: 1");
    if (!values)
      values = [], flags |= SQLQueryFlags.simple;
    return this.createNativeQuery(sql, values, new SQLResultArray, !!(flags & SQLQueryFlags.bigint), !!(flags & SQLQueryFlags.simple));
  }
  cancelConnect(onConnected) {
    let queue = this.queue;
    for (let i = 0;i < queue.length; i++) {
      let waiter = queue[i];
      if (waiter === onConnected || waiter.onConnected === onConnected)
        return queue.splice(i, 1), this.#serve(), this.#closeIfDrained(), !0;
    }
    return !1;
  }
  getConnectionForQuery(pooledConnection) {
    if (pooledConnection.state !== 1 /* open */)
      throw this.connectionClosedError();
    return pooledConnection.connection;
  }
  attachConnectionCloseHandler(connection, handler) {
    connection.closeHandlers.add(handler);
  }
  detachConnectionCloseHandler(connection, handler) {
    connection.closeHandlers.delete(handler);
  }
  checkDistributedName(name) {
    if (typeof name !== "string")
      throw Error("Distributed transaction name must be a string.");
    if (name.includes("'"))
      throw Error("Distributed transaction name cannot contain single quotes.");
  }
  getFinishDistributedSQL(commit, name) {
    return this.checkDistributedName(name), `${commit ? this.commitPrepared : this.rollbackPrepared} '${name}'`;
  }
  #connecting() {
    let connections = this.connections, connecting = 0;
    for (let i = 0;i < connections.length; i++)
      if (connections[i].state === 0 /* connecting */)
        connecting++;
    return connecting;
  }
  #dialForQueued() {
    if (this.queue.length !== 0)
      this.#dial(this.readyConnections.size === 0);
  }
  #dial(start) {
    let connections = this.connections, pause = Math.min(20 * 2 ** this.#tries, 1000), limit = start ? 0 : this.#most + (monotonicNowMs() - this.#refusedAt < pause ? 0 : 1);
    while (!this.#dialsHeld && connections.length < this.connectionInfo.max && this.#closing === null && (start || connections.length < limit && this.#connecting() < this.queue.length))
      if (!this.#adopt()) {
        let connection = new PooledConnection(this);
        if (connections.push(connection), !start && connections.length > this.#most)
          this.#tries++;
        if (connection.dial(), connection.otherPassword === !0 && this.saslprep === void 0)
          this.#dialsHeld = !0;
      }
  }
  #adopt() {
    let generation = this.generation;
    if (generation !== -1)
      hotPools.add(this);
    if (generation <= 0 || generation !== hotReloadGeneration())
      return !1;
    if (sweptGeneration !== generation)
      retireUnusedPools(generation);
    let pools = Array.from(hotPools);
    for (let i = pools.length - 1;i >= 0; i--) {
      let pool = pools[i];
      if (pool.generation === generation || !sameSettings(pool, this))
        continue;
      for (let connection of pool.readyConnections)
        if (connection.queryCount === 0 && connection.connection.inTransaction !== !0)
          return pool.connections.splice(pool.connections.indexOf(connection), 1), pool.readyConnections.delete(connection), connection.moveTo(this), this.connections.push(connection), this.connectionOpened(connection), !0;
    }
    return !1;
  }
  retire() {
    let connections = this.connections.slice();
    for (let i = 0;i < connections.length; i++)
      connections[i].retire();
  }
  #leastBusy(limit, setAside) {
    let found;
    if (setAside === 0) {
      for (let connection of this.readyConnections)
        if (found === void 0 || connection.queryCount < found.queryCount)
          found = connection;
    } else
      found = Array.from(this.readyConnections).sort(idleFirst)[setAside];
    return found !== void 0 && found.queryCount < limit ? found : null;
  }
  #serveNext() {
    let queue = this.queue, reservationsAhead = 0;
    for (let i = 0;i < queue.length && reservationsAhead < this.connections.length; i++) {
      let waiter = queue[i];
      if (typeof waiter === "function") {
        let connection = this.#leastBusy(Math.ceil((queue.length + this.totalQueries) / this.connectionInfo.max), reservationsAhead && Math.max(reservationsAhead - this.#connecting(), 0));
        if (connection === null)
          return !1;
        return queue.splice(i, 1), connection.queryCount++, this.totalQueries++, waiter(null, connection), !0;
      }
      let connection = reservationsAhead++ === 0 ? this.#leastBusy(1, 0) : null;
      if (connection !== null)
        return queue.splice(i, 1), connection.flags |= 1 /* reserved */, connection.queryCount++, this.totalQueries++, this.readyConnections.delete(connection), connection.connection.hold(), waiter.onConnected(null, connection), !0;
    }
    return !1;
  }
  #serve() {
    while (this.#serveNext())
      ;
  }
  release(connection, prepared = !1) {
    connection.queryCount--, this.totalQueries--;
    let reserved = connection.flags & 1 /* reserved */;
    if (reserved)
      connection.flags &= -2, connection.connection.unhold();
    if (this.#closeIfDrained() || connection.state !== 1 /* open */)
      return;
    if (prepared)
      connection.flags |= 4 /* prepared */;
    if (reserved || this.connectionInfo.max !== 1) {
      if (connection.connection.inTransaction !== !0)
        connection.flags &= -5;
      else if (!(connection.flags & 4 /* prepared */)) {
        if (this.readyConnections.delete(connection), connection.queryCount === 0)
          connection.retire();
        return;
      }
    }
    if (connection.flags & 2 /* retiring */) {
      connection.retire();
      return;
    }
    this.readyConnections.add(connection), this.#serve();
  }
  connectionOpened(connection) {
    if (this.saslprep = connection.saslprep, this.#most = Math.max(this.#most, this.connections.length - this.#connecting()), this.#tries = 0, this.#refusedAt = -1 / 0, this.readyConnections.add(connection), this.#dialsHeld)
      this.#dialsHeld = !1, this.#dial(!0);
    if (this.runUserCallback($getByIdDirect(this.connectionInfo, "onconnect"), null), this.#serve(), this.queue.length !== 0)
      this.#dial(!1);
  }
  connectionClosed(connection, err, established) {
    let connections = this.connections;
    if (connections.splice(connections.indexOf(connection), 1), connections.length === 0)
      hotPools.delete(this), this.#dialsHeld = !1;
    if (this.readyConnections.delete(connection), !established)
      this.#most = connections.length - this.#connecting(), this.#refusedAt = monotonicNowMs();
    let closeHandlers = connection.closeHandlers;
    for (let onClose of closeHandlers)
      onClose(err);
    closeHandlers.clear();
    let waiting = this.queue.length;
    if (this.#tornDown) {
      if (!established)
        return;
    } else if (waiting > 0) {
      if (established)
        this.#serve(), this.#dialForQueued();
      if (connections.length === 0)
        this.#failQueued(err);
      this.#closeIfDrained();
    }
    this.runUserCallback($getByIdDirect(this.connectionInfo, "onclose"), err);
  }
  #failQueued(err) {
    let failed = this.queue.splice(0);
    for (let i = 0;i < failed.length; i++) {
      let waiter = failed[i];
      (typeof waiter === "function" ? waiter : waiter.onConnected)(err, null);
    }
  }
  isConnected() {
    let connections = this.connections;
    for (let i = 0;i < connections.length; i++)
      if (connections[i].state === 1 /* open */)
        return !0;
    return !1;
  }
  flush() {
    let connections = this.connections;
    for (let i = 0;i < connections.length; i++)
      if (connections[i].state === 1 /* open */)
        connections[i].flush();
  }
  #closeIfDrained() {
    if (this.#closing !== null && this.queue.length === 0 && this.totalQueries === 0)
      this.#teardown();
    return this.#tornDown;
  }
  #teardown() {
    if (this.#tornDown)
      return;
    this.#tornDown = !0;
    let timers = this.#closeTimers;
    for (let i = 0;i < timers.length; i++)
      clearTimeout(timers[i]);
    timers.length = 0, this.#failQueued(this.connectionClosedError());
    let connections = this.connections.slice();
    for (let i = 0;i < connections.length; i++)
      connections[i].destroy();
    this.#closing.resolve();
  }
  static #closeTimerFired(self) {
    self.#teardown();
  }
  closeDedicatedConnections() {}
  async close(options) {
    let timeout = closeTimeoutMs(options);
    if (this.#closing === null)
      this.#closing = Promise.withResolvers(), this.closeDedicatedConnections(), this.#closeIfDrained();
    if (timeout === 0)
      this.closedAtOnce = !0, this.#teardown();
    else if (timeout !== void 0 && !this.#tornDown) {
      let timer = setTimeout(BaseSQLAdapter.#closeTimerFired, timeout, this);
      timer.unref(), this.#closeTimers.push(timer);
    }
    return this.#closing.promise;
  }
  connect(onConnected, reserved = !1) {
    if (this.#closing !== null)
      return onConnected(this.connectionClosedError(), null);
    this.asked = !0, this.queue.push(reserved ? new Reservation(onConnected) : onConnected), this.#serve(), this.#dialForQueued();
  }
}
var in_default = {
  BaseSQLAdapter,
  addResult,
  onRejectQuery,
  closeTimeoutMs,
  createPooledConnectionHandle,
  sameSettings,
  tryOtherPassword
};
module.exports = in_default;
