// From Bun's src/js/internal/sql/query by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_VALUE, $ERR_INVALID_STATE, $isCallable, $isPromisePending, $newPromise, $pokePromiseAsHandled, $resolvePromise, $thenOf } = require("internal/node-natives");
var _resolve = Symbol("resolve"), _reject = Symbol("reject"), _handle = Symbol("handle"), _queryStatus = Symbol("status"), _handler = Symbol("handler"), _strings = Symbol("strings"), _values = Symbol("values"), _flags = Symbol("flags"), _results = Symbol("results"), _adapter = Symbol("adapter"), _waiter = Symbol("waiter"), _settled = Symbol("settled"), _copy = Symbol("copy"), PublicPromise = Promise;

class Query extends PublicPromise {
  [_resolve];
  [_reject];
  [_handle];
  [_handler];
  [_queryStatus];
  [_strings];
  [_values];
  [_flags];
  [_waiter];
  [_settled];
  [_adapter];
  [Symbol.for("nodejs.util.inspect.custom")]() {
    let status = this[_queryStatus], query = "";
    if ((status & 2 /* active */) != 0)
      query += "active ";
    if ((status & 4 /* cancelled */) != 0)
      query += "cancelled ";
    if ((status & 16 /* executed */) != 0)
      query += "executed ";
    if ((status & 8 /* error */) != 0)
      query += "error ";
    return `Query { ${query.trimEnd()} }`;
  }
  #createHandle() {
    try {
      let adapter = this[_adapter], flags = this[_flags], [sql, values] = adapter.normalizeQuery(this[_strings], this[_values]), handle = adapter.createQueryHandle(sql, values, flags), mode = flags >> resultModeShift & 3;
      if (mode !== 0 /* objects */)
        handle.setMode(mode);
      if (flags & 512 /* copy */)
        this[_copy].attach(handle);
      return this[_handle] = handle;
    } catch (err) {
      return this.reject(err), null;
    }
  }
  #setMode(mode) {
    return this[_flags] = this[_flags] & ~(3 << resultModeShift) | mode << resultModeShift, this[_handle]?.setMode(mode), this;
  }
  constructor(strings, values, flags, handler, adapter) {
    let resolve_, reject_;
    super((resolve, reject) => {
      resolve_ = resolve, reject_ = reject;
    });
    if (this[_adapter] = adapter, typeof strings === "string" && !(flags & 2 /* unsafe */)) {
      if (strings.includes("\x00"))
        throw $ERR_INVALID_ARG_VALUE("name", strings, "must not contain null bytes");
      flags |= 16 /* notTagged */;
    }
    this[_resolve] = resolve_, this[_reject] = reject_, this[_handle] = null, this[_handler] = handler, this[_queryStatus] = 0 /* none */, this[_strings] = strings, this[_values] = values, this[_flags] = flags, this[_waiter] = null, this[_settled] = null, this[_results] = null;
  }
  #run() {
    let { [_handler]: handler, [_queryStatus]: status, [_flags]: flags } = this;
    if (status & 24)
      return;
    if (flags & 16 /* notTagged */) {
      this.reject(this[_adapter].notTaggedCallError());
      return;
    }
    if (status & 4 /* cancelled */) {
      $pokePromiseAsHandled(this), this.reject(this[_adapter].queryCancelledError());
      return;
    }
    this[_queryStatus] |= 16 /* executed */;
    let handle = null;
    if (!(flags & 64 /* deferredText */)) {
      if (handle = this.#createHandle(), handle === null)
        return;
    }
    try {
      handler(this, handle);
    } catch (err) {
      this.reject(err);
    }
  }
  setText(text) {
    if (this[_queryStatus] & 8 /* error */)
      return null;
    return this[_strings] = text, this[_flags] &= -65, this.#createHandle();
  }
  get active() {
    return (this[_queryStatus] & 2 /* active */) != 0;
  }
  set active(value) {
    if (this[_queryStatus] & 12)
      return;
    if (value)
      this[_queryStatus] |= 2 /* active */;
    else
      this[_queryStatus] &= -3;
  }
  get cancelled() {
    return (this[_queryStatus] & 4 /* cancelled */) !== 0;
  }
  #settling() {
    this[_handler] = null, this[_queryStatus] &= -3;
    let settled = this[_settled];
    if (settled !== null && $isPromisePending(settled))
      $resolvePromise(settled, void 0);
  }
  resolve(x) {
    return this.#settling(), this[_resolve](x);
  }
  reject(x) {
    return this[_queryStatus] |= 8 /* error */, this.#settling(), this[_reject](x);
  }
  cancel() {
    let status = this[_queryStatus];
    if (status & 4 /* cancelled */)
      return this;
    if (this[_queryStatus] |= 4 /* cancelled */, this[_flags] & 512 /* copy */)
      this[_copy].abandon("Query cancelled");
    let waiter = this[_waiter], handle = this[_handle];
    if (waiter)
      this[_waiter] = null, this[_adapter].cancelConnect(waiter), this.reject(this[_adapter].queryCancelledError());
    else if (handle)
      handle.cancel?.();
    else if (status & 16 /* executed */)
      this.reject(this[_adapter].queryCancelledError());
    return this;
  }
  execute() {
    return this.#run(), this;
  }
  #runTagged() {
    if (this[_flags] & 16 /* notTagged */)
      throw this[_adapter].notTaggedCallError();
    this.#run();
  }
  async run() {
    return this.#runTagged(), this;
  }
  raw() {
    return this.#setMode(2 /* raw */);
  }
  simple() {
    return this[_flags] |= 8 /* simple */, this;
  }
  values() {
    return this.#setMode(1 /* values */);
  }
  #copyStream(writable) {
    let adapter = this[_adapter];
    if (this[_flags] & 16 /* notTagged */)
      throw adapter.notTaggedCallError();
    if (adapter.copyStream === void 0)
      throw Error("readable() and writable() are not supported by this adapter (PostgreSQL only)");
    if (this[_queryStatus] & 16 /* executed */)
      throw $ERR_INVALID_STATE("readable() and writable() must be called before the query starts");
    return this[_flags] |= 520, adapter.copyStream(this, writable);
  }
  readable() {
    return this.#copyStream(!1);
  }
  writable() {
    return this.#copyStream(!0);
  }
  then() {
    return this.#run(), super.then.apply(this, arguments);
  }
  catch() {
    return this.#runTagged(), super.catch.apply(this, arguments);
  }
  finally(onFinally) {
    if (this.#runTagged(), !$isCallable(onFinally))
      return super.finally.apply(this, arguments);
    let result = super.finally(() => PublicPromise.resolve(onFinally()).then(() => $pokePromiseAsHandled(result)));
    return result;
  }
}
function onQuerySettled(query, callback) {
  $pokePromiseAsHandled(query);
  let settled = query[_settled];
  if (settled === null) {
    if (settled = query[_settled] = $newPromise(), !$isPromisePending(query))
      $resolvePromise(settled, void 0);
  }
  $thenOf(settled, callback);
}
Object.defineProperty(Query, Symbol.species, { value: PublicPromise });
Object.defineProperty(Query, Symbol.toStringTag, { value: "Query" });
var SQLQueryResultMode;
((SQLQueryResultMode) => {
  SQLQueryResultMode[SQLQueryResultMode.objects = 0] = "objects";
  SQLQueryResultMode[SQLQueryResultMode.values = 1] = "values";
  SQLQueryResultMode[SQLQueryResultMode.raw = 2] = "raw";
})(SQLQueryResultMode ||= {});
var SQLQueryFlags;
((SQLQueryFlags) => {
  SQLQueryFlags[SQLQueryFlags.none = 0] = "none";
  SQLQueryFlags[SQLQueryFlags.allowUnsafeTransaction = 1] = "allowUnsafeTransaction";
  SQLQueryFlags[SQLQueryFlags.unsafe = 2] = "unsafe";
  SQLQueryFlags[SQLQueryFlags.bigint = 4] = "bigint";
  SQLQueryFlags[SQLQueryFlags.simple = 8] = "simple";
  SQLQueryFlags[SQLQueryFlags.notTagged = 16] = "notTagged";
  SQLQueryFlags[SQLQueryFlags.internal = 32] = "internal";
  SQLQueryFlags[SQLQueryFlags.deferredText = 64] = "deferredText";
  SQLQueryFlags[SQLQueryFlags.copy = 512] = "copy";
})(SQLQueryFlags ||= {});
var resultModeShift = 7;
var in_default = {
  Query,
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
    _copy
  }
};
module.exports = in_default;
