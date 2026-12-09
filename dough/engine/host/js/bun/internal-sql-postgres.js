// From Bun's src/js/internal/sql/postgres by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_VALUE, $getByIdDirect, $isArray, $isCallable, $isTypedArrayView, $natives, $newPromise, $rejectPromise, $resolvePromise, $thenOf } = require("internal/node-natives");
var { SQLResultArray, SQLArrayParameter } = require("internal/bun/sql/shared"), {
  BaseSQLAdapter,
  addResult,
  onRejectQuery,
  createPooledConnectionHandle,
  sameSettings,
  tryOtherPassword
} = require("internal/bun/sql/pool"), {
  symbols: { _results, _handle, _copy }
} = require("internal/bun/sql/query"), { PostgresError } = require("internal/bun/sql/errors"), {
  createConnection: createPostgresConnection,
  createQuery: createPostgresQuery,
  init: initPostgres
} = $natives.postgres, cmds = ["", "INSERT", "DELETE", "UPDATE", "MERGE", "SELECT", "MOVE", "FETCH", "COPY"], POSTGRES_ARRAY_TYPES = {
  1000: "BOOLEAN",
  1001: "BYTEA",
  1002: "CHAR",
  1003: "NAME",
  1009: "TEXT",
  1014: "CHAR",
  1015: "VARCHAR",
  1005: "SMALLINT",
  1006: "INT2VECTOR",
  1007: "INTEGER",
  1016: "BIGINT",
  1021: "REAL",
  1022: "DOUBLE PRECISION",
  1231: "NUMERIC",
  791: "MONEY",
  1028: "OID",
  1010: "TID",
  1011: "XID",
  1012: "CID",
  199: "JSON",
  3802: "JSONB",
  3807: "JSONB",
  4072: "JSONPATH",
  4073: "JSONPATH",
  143: "XML",
  2951: "UUID",
  1017: "POINT",
  1018: "LSEG",
  1019: "PATH",
  1020: "BOX",
  1027: "POLYGON",
  629: "LINE",
  719: "CIRCLE",
  651: "CIDR",
  1040: "MACADDR",
  1041: "INET",
  775: "MACADDR8",
  1182: "DATE",
  1183: "TIME",
  1115: "TIMESTAMP",
  1185: "TIMESTAMPTZ",
  1187: "INTERVAL",
  1270: "TIMETZ",
  1561: "BIT",
  1563: "VARBIT",
  1034: "ACLITEM",
  12052: "PG_DATABASE",
  10052: "PG_DATABASE"
};
function arrayKind(type) {
  return type === "JSON" || type === "JSONB" ? 1 /* json */ : type === "BOX" ? 2 /* box */ : 0 /* other */;
}
var arrayEscape = /[\\"]/g;
function quoteElement(text) {
  return '"' + text.replace(arrayEscape, "\\$&") + '"';
}
function hex(bytes) {
  return quoteElement("\\x" + bytes.toString("hex"));
}
function jsonElement(value) {
  let text = typeof value === "bigint" ? String(value) : JSON.stringify(value);
  return text === void 0 ? "NULL" : quoteElement(text);
}
function arrayLiteral(values, kind) {
  let delimiter = kind === 2 /* box */ ? ";" : ",", literal = "{";
  for (let i = 0, length = values.length;i < length; i++) {
    if (i > 0)
      literal += delimiter;
    let value = values[i];
    if (value === void 0 || value === null && kind !== 1 /* json */)
      literal += "NULL";
    else if ($isArray(value))
      literal += arrayLiteral(value, kind);
    else if (kind === 1 /* json */)
      literal += jsonElement(value);
    else if (typeof value !== "object")
      literal += quoteElement(String(value));
    else if (value instanceof Date)
      literal += quoteElement(value.toISOString());
    else if (ArrayBuffer.isView(value))
      literal += hex(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    else if (value instanceof ArrayBuffer || value instanceof SharedArrayBuffer)
      literal += hex(Buffer.from(value));
    else
      literal += jsonElement(value);
  }
  return literal + "}";
}

class SQLJSONParameter {
  value;
  constructor(value) {
    this.value = value;
  }
  toJSON(key) {
    let value = this.value, toJSON = value?.toJSON;
    return $isCallable(toJSON) ? toJSON.call(value, key) : value;
  }
}
function getArrayType(typeNameOrID) {
  let typeOfType = typeof typeNameOrID;
  if (typeOfType === "number")
    return POSTGRES_ARRAY_TYPES[typeNameOrID];
  if (typeOfType === "string") {
    let type = typeNameOrID.toUpperCase();
    if (!/^[A-Z_][A-Z0-9_]*(\( *[0-9]+( *, *[0-9]+)* *\))?([ .][A-Z_][A-Z0-9_]*(\( *[0-9]+( *, *[0-9]+)* *\))?)*$/.test(type))
      throw $ERR_INVALID_ARG_VALUE("type", typeNameOrID, "must be a valid PostgreSQL type name");
    return type;
  }
  return;
}
initPostgres(function onResolvePostgresQuery(query, result, commandTag, count, is_last, statement) {
  if (is_last) {
    query.resolve(query[_results]);
    return;
  }
  if (query[_handle].setPendingValue(new SQLResultArray), count ||= 0, typeof commandTag === "string") {
    if (commandTag.length > 0)
      result.command = commandTag;
    result.affectedRows = 0;
  } else
    result.command = cmds[commandTag], result.affectedRows = commandTag >= 1 && commandTag <= 4 ? count : 0;
  result.count = count, SQLResultArray.describe(result, query[_handle], statement), addResult(query, result);
}, onRejectQuery, arrayLiteral);

class PostgresAdapter extends BaseSQLAdapter {
  createNativeConnection = createPostgresConnection;
  createNativeQuery = createPostgresQuery;
  ErrorClass = PostgresError;
  codePrefix = "ERR_POSTGRES_";
  commitPrepared = "COMMIT PREPARED";
  rollbackPrepared = "ROLLBACK PREPARED";
  array(values, typeNameOrID) {
    let arrayType = getArrayType(typeNameOrID);
    return new SQLArrayParameter($isArray(values) || $isTypedArrayView(values) ? arrayLiteral(values, arrayKind(arrayType)) : values, arrayType);
  }
  json(value) {
    return new SQLJSONParameter(value);
  }
  getDistributedTransactionCommands(name) {
    return this.checkDistributedName(name), { BEGIN: "BEGIN", COMMIT: `PREPARE TRANSACTION '${name}'`, ROLLBACK: "ROLLBACK" };
  }
  placeholder(index) {
    return "$" + index;
  }
  copyStream(query, writable) {
    return writable ? new WritableStream(new CopySink(query)) : new ReadableStream(new CopySource(query), new ByteLengthQueuingStrategy({ highWaterMark: 65536 }));
  }
  #listener = null;
  listen(channel, onnotify, onlisten) {
    if (this.closed)
      return Promise.reject(this.connectionClosedError());
    return (this.#listener ??= ListenConnection.join(this)).listen(this, channel, onnotify, onlisten);
  }
  closeDedicatedConnections() {
    this.#listener?.leave(this), this.#listener = null;
  }
}

class ListenSubscription {
  channel;
  #connection;
  #registered;
  #onnotify;
  #onlisten;
  constructor(connection, registered, channel, onnotify, onlisten) {
    this.channel = channel, this.#connection = connection, this.#registered = registered.add(this), this.#onnotify = onnotify, this.#onlisten = onlisten;
  }
  unlisten() {
    let connection = this.#connection;
    if (connection === null)
      return Promise.resolve(void 0);
    return this.#connection = null, this.#registered.delete(this), connection.unsubscribe(this.channel, this.#onnotify, this.#onlisten);
  }
  [Symbol.asyncDispose]() {
    return this.unlisten();
  }
}

class Channel {
  listeners;
  onlisten = null;
  ready = null;
  constructor(listener) {
    this.listeners = listener;
  }
  add(listener) {
    let current = this.listeners;
    this.listeners = typeof current === "function" ? [current, listener] : [...current, listener];
  }
  remove(listener) {
    let current = this.listeners;
    if (typeof current === "function")
      return current === listener;
    let index = current.indexOf(listener);
    if (index !== -1)
      this.listeners = current.length === 2 ? current[1 - index] : current.toSpliced(index, 1);
    return !1;
  }
  addOnlisten(callback) {
    this.onlisten = this.onlisten === null ? [callback] : [...this.onlisten, callback];
  }
  removeOnlisten(callback) {
    let current = this.onlisten;
    if (current === null)
      return;
    let index = current.indexOf(callback);
    if (index !== -1)
      this.onlisten = current.length === 1 ? null : current.toSpliced(index, 1);
  }
  fireOnlisten() {
    let callbacks = this.onlisten;
    if (callbacks === null)
      return;
    for (let i = 0;i < callbacks.length; i++)
      invoke(callbacks[i]);
  }
}
function invoke(callback, arg) {
  try {
    callback(arg);
  } catch (err) {
    reportError(err);
  }
}

class ListenQuery {
  resolve;
  reject;
  [_results] = null;
  [_handle];
  constructor(handle) {
    this[_handle] = handle;
  }
  static run(conn, sql) {
    let handle = createPostgresQuery(sql, [], new SQLResultArray, !1, !0), query = new ListenQuery(handle), { promise, resolve, reject } = Promise.withResolvers();
    return query.resolve = resolve, query.reject = reject, handle.run(conn, query), promise;
  }
}
function quoteChannel(channel) {
  return '"' + channel.replaceAll('"', '""') + '"';
}
var RECONNECT_MIN_MS = 250, RECONNECT_MAX_MS = 32000, hotListeners = /* @__PURE__ */ new Set;

class ListenConnection {
  #adapter;
  #pools = /* @__PURE__ */ new Map;
  #channels = /* @__PURE__ */ new Map;
  #conn = null;
  #connecting = null;
  #handshake = null;
  #sweepTimer = null;
  #backoffMs = RECONNECT_MIN_MS;
  constructor(adapter) {
    this.#adapter = adapter, this.#pools.set(adapter, /* @__PURE__ */ new Set);
  }
  static join(adapter) {
    if (adapter.generation === -1)
      return new ListenConnection(adapter);
    for (let listener of hotListeners) {
      let earlier = listener.#adapter;
      if (earlier.generation < adapter.generation && sameSettings(earlier, adapter))
        return listener.#adapter = adapter, listener.#pools.set(adapter, /* @__PURE__ */ new Set), listener;
    }
    let listener = new ListenConnection(adapter);
    return hotListeners.add(listener), listener;
  }
  leave(adapter) {
    let pools = this.#pools, registered = pools.get(adapter);
    if (pools.delete(adapter), pools.size === 0)
      return this.#close();
    if (this.#adapter === adapter)
      this.#adapter = Array.from(pools.keys()).pop();
    for (let subscription of registered)
      subscription.unlisten();
  }
  #onNotification = (channel, payload) => {
    let entry = this.#channels.get(channel);
    if (entry === void 0)
      return;
    let listeners = entry.listeners;
    if (typeof listeners === "function") {
      listeners(payload);
      return;
    }
    for (let i = 0;i < listeners.length; i++)
      invoke(listeners[i], payload);
  };
  async listen(adapter, channel, onnotify, onlisten) {
    let entry = this.#channels.get(channel);
    if (entry === void 0)
      entry = new Channel(onnotify), this.#channels.set(channel, entry);
    else
      entry.add(onnotify);
    let registered = this.#pools.get(adapter), subscription = new ListenSubscription(this, registered, channel, onnotify, onlisten);
    try {
      await (entry.ready ??= this.#subscribe(channel, entry));
    } catch (err) {
      if (registered.delete(subscription) && this.#channels.get(channel) === entry)
        if (entry.remove(onnotify))
          this.#channels.delete(channel), this.#closeIfIdle();
        else
          this.#scheduleSweep();
      throw err;
    }
    if (!registered.has(subscription) || this.#channels.get(channel) !== entry)
      throw adapter.connectionClosedError();
    if (onlisten !== void 0)
      entry.addOnlisten(onlisten), invoke(onlisten);
    return subscription;
  }
  async unsubscribe(channel, onnotify, onlisten) {
    let entry = this.#channels.get(channel);
    if (entry === void 0)
      return;
    if (onlisten !== void 0)
      entry.removeOnlisten(onlisten);
    if (!entry.remove(onnotify))
      return;
    if (this.#channels.delete(channel), this.#channels.size === 0) {
      this.#closeIfIdle();
      return;
    }
    let conn = this.#conn;
    if (conn === null)
      return;
    try {
      await ListenQuery.run(conn, "UNLISTEN " + quoteChannel(channel));
    } catch {}
  }
  #close() {
    hotListeners.delete(this), this.#clearSweep(), this.#channels.clear();
    let conn = this.#conn, handshake = this.#handshake;
    this.#conn = this.#handshake = this.#connecting = null, conn?.close(), handshake?.close();
  }
  async#subscribe(channel, entry) {
    try {
      let conn = await this.#connection();
      if (this.#channels.get(channel) !== entry) {
        this.#closeIfIdle();
        return;
      }
      if (await ListenQuery.run(conn, "LISTEN " + quoteChannel(channel)), this.#channels.get(channel) !== entry)
        return;
      entry.fireOnlisten();
    } catch (err) {
      throw entry.ready = null, err;
    }
  }
  #connection() {
    if (this.#conn !== null)
      return Promise.resolve(this.#conn);
    return this.#connecting ??= this.#connect().finally(() => {
      this.#connecting = null;
    });
  }
  #connect(login = { saslprep: this.#adapter.saslprep === !0 }) {
    let adapter = this.#adapter, { promise, resolve, reject } = Promise.withResolvers(), live = null;
    return adapter.runAsOwner(() => createPooledConnectionHandle(adapter, { ...adapter.connectionInfo, idleTimeout: 0, maxLifetime: 0 }, adapter.ownerCallback((err, conn) => {
      if (this.#handshake = null, err)
        return reject(err);
      if (this.#adapter.closed)
        return conn.close(), reject(adapter.connectionClosedError());
      live = this.#conn = conn, this.#backoffMs = RECONNECT_MIN_MS, conn.onnotification = this.#onNotification, conn.ref(), resolve(conn), this.#clearSweep(), this.#sweep(), adapter.runUserCallback($getByIdDirect(adapter.connectionInfo, "onconnect"), null);
    }), adapter.ownerCallback((err) => {
      if (err = adapter.withAddress(err) ?? adapter.connectionClosedError(), live === null) {
        let handshake = this.#handshake;
        return this.#handshake = null, tryOtherPassword(login, err, handshake) ? resolve(this.#connect(login)) : reject(err);
      }
      if (this.#conn === live) {
        this.#conn = null;
        for (let entry of this.#channels.values())
          entry.ready = null;
        this.#scheduleSweep();
      }
      adapter.runUserCallback($getByIdDirect(adapter.connectionInfo, "onclose"), err);
    }), void 0, login), void 0).then((handle) => {
      if (handle === null || live !== null)
        return;
      if (this.#adapter.closed)
        handle.close();
      else
        this.#handshake = handle;
    }, reject), promise;
  }
  #sweep() {
    if (this.#adapter.closed)
      return;
    let failed = !1, pending = 1, settle = () => {
      if (--pending !== 0)
        return;
      if (failed)
        this.#scheduleSweep();
      else
        this.#backoffMs = RECONNECT_MIN_MS;
    };
    for (let [channel, entry] of this.#channels) {
      if (entry.ready !== null)
        continue;
      pending++, (entry.ready = this.#subscribe(channel, entry)).then(settle, (err) => {
        if (failed = !0, this.#channels.get(channel) === entry)
          console.warn(`bun:sql LISTEN ${quoteChannel(channel)} failed, retrying: ${err?.message ?? err}`);
        settle();
      });
    }
    settle();
  }
  #scheduleSweep() {
    if (this.#sweepTimer !== null || this.#adapter.closed || this.#channels.size === 0)
      return;
    let delay = this.#backoffMs * (0.75 + Math.random() * 0.5);
    this.#backoffMs = Math.min(this.#backoffMs * 2, RECONNECT_MAX_MS), this.#sweepTimer = setTimeout(() => {
      this.#sweepTimer = null, this.#sweep();
    }, delay);
  }
  #clearSweep() {
    if (this.#sweepTimer !== null)
      clearTimeout(this.#sweepTimer), this.#sweepTimer = null;
  }
  #closeIfIdle() {
    if (this.#channels.size !== 0)
      return;
    this.#clearSweep(), this.#backoffMs = RECONNECT_MIN_MS;
    let conn = this.#conn;
    if (conn !== null)
      this.#conn = null, conn.close();
  }
}
function noop() {}
function notACopyError(method, direction) {
  return new PostgresError(`${method} needs a COPY ... ${direction} statement`, {
    code: "ERR_POSTGRES_COPY_NOT_SUPPORTED"
  });
}

class CopySource {
  query;
  handle = null;
  started = !1;
  controller = null;
  constructor(query) {
    this.query = query, query[_copy] = this;
  }
  attach(handle) {
    this.handle = handle, handle.setCopy(onCopyOut.bind(this), !1);
  }
  start(controller) {
    this.controller = controller;
    let query = this.query;
    $thenOf(query, onCopyOutEnd.bind(this), onCopyOutError.bind(this)), query.execute();
  }
  pull() {
    this.handle?.copyResume();
  }
  cancel() {
    this.controller = null, this.query.cancel();
  }
  abandon(why) {
    this.query.reject(new PostgresError("COPY to stdout failed: " + why, { code: "ERR_POSTGRES_QUERY_CANCELLED" })), this.query.cancel();
  }
}
function onCopyOut(chunk) {
  if (chunk === void 0)
    return this.started = !0;
  let controller = this.controller;
  if (controller === null)
    return !0;
  return controller.enqueue(chunk), controller.desiredSize > 0;
}
function onCopyOutEnd() {
  let controller = this.controller;
  if (controller === null)
    return;
  if (this.started)
    controller.close();
  else
    controller.error(notACopyError("readable()", "TO STDOUT"));
}
function onCopyOutError(err) {
  let controller = this.controller;
  if (controller !== null)
    this.controller = null, controller.error(err);
}

class CopySink {
  query;
  handle = null;
  controller = null;
  waiting = null;
  failure = null;
  constructor(query) {
    this.query = query, query[_copy] = this;
  }
  attach(handle) {
    this.handle = handle, handle.setCopy(onCopyIn.bind(this), !0);
  }
  abandon(why) {
    this.failure ??= why, this.handle?.copyFail(why);
  }
  start(controller) {
    this.controller = controller;
    let query = this.query;
    $thenOf(query, onCopyInEnd.bind(this), onCopyInError.bind(this));
    let waiting = this.waiting = $newPromise();
    return query.execute(), waiting;
  }
  write(chunk) {
    try {
      if (this.handle.copyWrite(chunk))
        return;
    } catch (err) {
      throw this.abort(err), err;
    }
    return this.waiting = $newPromise();
  }
  close() {
    return this.handle.copyDone(), this.query;
  }
  abort(reason) {
    let message = "aborted";
    try {
      if (reason !== void 0)
        message = String(reason);
    } catch {}
    return this.abandon(message), $thenOf(this.query, noop, noop);
  }
}
function onCopyIn() {
  let failure = this.failure;
  if (failure !== null)
    return this.handle.copyFail(failure);
  let waiting = this.waiting;
  if (waiting !== null)
    this.waiting = null, $resolvePromise(waiting, void 0);
}
function onCopyInEnd() {
  let waiting = this.waiting;
  if (waiting !== null)
    this.waiting = null, $rejectPromise(waiting, notACopyError("writable()", "FROM STDIN"));
}
function onCopyInError(err) {
  let waiting = this.waiting;
  if (waiting !== null)
    this.waiting = null, $rejectPromise(waiting, err);
  else
    this.controller.error(err);
}
var in_default = {
  PostgresAdapter
};
module.exports = in_default;
