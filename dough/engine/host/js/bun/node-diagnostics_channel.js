// From Bun's src/js/node/diagnostics_channel by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $arrayPush, $natives, $newMap, $promiseThen } = require("internal/node-natives");
var { validateFunction } = require("internal/bun/validators"), { builtinChannels, reportUncaughtException } = require("internal/bun/shared"), observePromise = $natives.jsObservePromise, setHook = $natives.jsSetDiagnosticsHook, ArrayPrototypeAt = Array.prototype.at, ArrayPrototypeIndexOf = Array.prototype.indexOf, ArrayPrototypePush = Array.prototype.push, ArrayPrototypeSlice = Array.prototype.slice, ArrayPrototypeSplice = Array.prototype.splice, ArrayPrototypeUnshift = Array.prototype.unshift, ErrorCaptureStackTrace = Error.captureStackTrace, FinalizationRegistryPrototypeRegister = FinalizationRegistry.prototype.register, { defineProperty: ObjectDefineProperty, getPrototypeOf: ObjectGetPrototypeOf, is: ObjectIs, setPrototypeOf: ObjectSetPrototypeOf } = Object, SafeError = Error, SafeWeakRef = WeakRef, { dispose: SymbolDispose, hasInstance: SymbolHasInstance } = Symbol, WeakRefPrototypeDeref = WeakRef.prototype.deref, channels = $newMap(), activeChannels = $newMap(), finalizers = new FinalizationRegistry((name) => {
  if (findChannel(name) === void 0)
    channels.delete(name);
});
function findChannel(name) {
  let reference = channels.get(name);
  return reference === void 0 ? void 0 : WeakRefPrototypeDeref.call(reference);
}
function findActiveChannel(name) {
  let channel = findChannel(name);
  return channel !== void 0 && activeChannels.has(channel) ? channel : void 0;
}
function markActive(channel) {
  ObjectSetPrototypeOf(channel, ActiveChannel.prototype), channel._subscribers = [], channel._stores = $newMap(), activeChannels.set(channel, !0);
  try {
    link(channel.name);
  } catch (error) {
    throw maybeMarkInactive(channel), error;
  }
}
function maybeMarkInactive(channel) {
  if (!channel._subscribers.length && !channel._stores.size)
    ObjectSetPrototypeOf(channel, Channel.prototype), channel._subscribers = void 0, channel._stores = void 0, activeChannels.delete(channel), link(channel.name);
}
function reportOnNextTick(error) {
  process.nextTick(reportUncaughtException, error);
}
function aggregate(inner, outer) {
  return require("internal/bun/errors").aggregateTwoErrors(inner, outer);
}
var kNoScopes = [];
function enterStore(store, context) {
  if (store.withScope)
    return store.withScope(context);
  let previous = store.getStore();
  return store.enterWith(context), { [SymbolDispose]: () => store.enterWith(previous) };
}
function enterBoundStores(stores, data, scopes) {
  stores.forEach((transform, store) => {
    let context = data;
    if (transform)
      try {
        context = transform(data);
      } catch (error) {
        reportOnNextTick(error);
        return;
      }
    $arrayPush(scopes, enterStore(store, context));
  });
}
function enterStores(channel, data) {
  let stores = channel._stores, scopes = stores?.size ? [] : kNoScopes;
  try {
    if (scopes !== kNoScopes)
      enterBoundStores(stores, data, scopes);
    channel.publish(data);
  } catch (error) {
    exitStores(scopes, !0, error);
  }
  return scopes;
}
function exitStores(scopes, failed, error) {
  for (let i = scopes.length - 1;i >= 0; i--)
    try {
      scopes[i]?.[SymbolDispose]();
    } catch (thrown) {
      error = failed ? aggregate(thrown, error) : thrown, failed = !0;
    }
  if (failed)
    throw error;
}

class RunStoresScope {
  #scopes;
  constructor(activeChannel, data) {
    this.#scopes = enterStores(activeChannel, data);
  }
  [SymbolDispose]() {
    let scopes = this.#scopes;
    this.#scopes = kNoScopes, exitStores(scopes, !1);
  }
}

class ActiveChannel {
  subscribe(subscription) {
    validateFunction(subscription, "subscription"), this._subscribers = ArrayPrototypeSlice.call(this._subscribers), ArrayPrototypePush.call(this._subscribers, subscription);
  }
  unsubscribe(subscription) {
    let index = ArrayPrototypeIndexOf.call(this._subscribers, subscription);
    if (index === -1)
      return !1;
    let subscribers = ArrayPrototypeSlice.call(this._subscribers);
    return ArrayPrototypeSplice.call(subscribers, index, 1), this._subscribers = subscribers, maybeMarkInactive(this), !0;
  }
  bindStore(store, transform) {
    this._stores.set(store, transform);
  }
  unbindStore(store) {
    if (!this._stores.delete(store))
      return !1;
    return maybeMarkInactive(this), !0;
  }
  get hasSubscribers() {
    return !0;
  }
  publish(data) {
    let subscribers = this._subscribers;
    for (let i = 0;i < (subscribers?.length || 0); i++)
      try {
        let onMessage = subscribers[i];
        onMessage(data, this.name);
      } catch (error) {
        reportOnNextTick(error);
      }
  }
  withStoreScope(data) {
    return new RunStoresScope(this, data);
  }
  runStores(data, fn, thisArg, ...args) {
    let scopes = enterStores(this, data), result;
    try {
      result = fn.apply(thisArg, args);
    } catch (error) {
      exitStores(scopes, !0, error);
    }
    return exitStores(scopes, !1), result;
  }
}

class Channel {
  _subscribers;
  _stores;
  name;
  _index;
  constructor(name) {
    this._subscribers = void 0, this._stores = void 0, this.name = name, this._index = void 0, FinalizationRegistryPrototypeRegister.call(finalizers, this, name), channels.set(name, new SafeWeakRef(this));
  }
  static [SymbolHasInstance](instance) {
    if (instance == null)
      return !1;
    let prototype = ObjectGetPrototypeOf(instance);
    return prototype === Channel.prototype || prototype === ActiveChannel.prototype;
  }
  subscribe(subscription) {
    validateFunction(subscription, "subscription"), markActive(this), this.subscribe(subscription);
  }
  unsubscribe() {
    return !1;
  }
  bindStore(store, transform) {
    markActive(this), this.bindStore(store, transform);
  }
  unbindStore() {
    return !1;
  }
  get hasSubscribers() {
    return !1;
  }
  publish() {}
  runStores(data, fn, thisArg, ...args) {
    return fn.apply(thisArg, args);
  }
  withStoreScope() {
    return {
      [SymbolDispose]() {}
    };
  }
}
function channel(name) {
  let channel = findChannel(name);
  if (channel)
    return channel;
  if (typeof name !== "string" && typeof name !== "symbol")
    throw $ERR_INVALID_ARG_TYPE("channel", ["string", "symbol"], name);
  return new Channel(name);
}
function subscribe(name, subscription) {
  return channel(name).subscribe(subscription);
}
function unsubscribe(name, subscription) {
  return channel(name).unsubscribe(subscription);
}
function hasSubscribers(name) {
  let channel = findChannel(name);
  if (!channel)
    return !1;
  return channel.hasSubscribers;
}
function channelFromMap(nameOrChannels, name, className) {
  if (typeof nameOrChannels === "string")
    return channel(`tracing:${nameOrChannels}:${name}`);
  if (typeof nameOrChannels === "object" && nameOrChannels !== null) {
    let channel = nameOrChannels[name];
    if (!(channel instanceof Channel))
      throw $ERR_INVALID_ARG_TYPE(`nameOrChannels.${name}`, ["Channel"], channel);
    return channel;
  }
  throw $ERR_INVALID_ARG_TYPE("nameOrChannels", ["string", "object", className], nameOrChannels);
}
function openWindow(start, end, context) {
  return start.hasSubscribers || end.hasSubscribers ? enterStores(start, context) : void 0;
}
function closeWindow(end, context, scopes, failed, error) {
  if (scopes === void 0)
    scopes = kNoScopes;
  else
    try {
      end.publish(context);
    } catch (thrown) {
      error = failed ? aggregate(thrown, error) : thrown, failed = !0;
    }
  exitStores(scopes, failed, error);
}

class BoundedChannelScope {
  #context;
  #end;
  #scopes;
  constructor(boundedChannel, context) {
    if (!boundedChannel.hasSubscribers)
      return;
    if (context === void 0)
      context = { __proto__: null };
    let { start, end } = boundedChannel;
    this.#context = context, this.#end = end, this.#scopes = enterStores(start, context);
  }
  [SymbolDispose]() {
    let scopes = this.#scopes;
    this.#scopes = void 0, closeWindow(this.#end, this.#context, scopes, !1);
  }
}

class BoundedChannel {
  constructor(nameOrChannels) {
    ObjectDefineProperty(this, "start", {
      __proto__: null,
      value: channelFromMap(nameOrChannels, "start", "BoundedChannel")
    }), ObjectDefineProperty(this, "end", {
      __proto__: null,
      value: channelFromMap(nameOrChannels, "end", "BoundedChannel")
    });
  }
  get hasSubscribers() {
    return this.start?.hasSubscribers || this.end?.hasSubscribers;
  }
  subscribe(handlers) {
    let { start, end } = handlers;
    if (start)
      this.start?.subscribe(start);
    if (end)
      this.end?.subscribe(end);
  }
  unsubscribe(handlers) {
    let { start, end } = handlers, done = !0;
    if (start && !this.start?.unsubscribe(start))
      done = !1;
    if (end && !this.end?.unsubscribe(end))
      done = !1;
    return done;
  }
  withScope(context = void 0) {
    return new BoundedChannelScope(this, context);
  }
  run(context, fn, thisArg, ...args) {
    context ??= {};
    let scope = this.withScope(context), result;
    try {
      result = fn.apply(thisArg, args);
    } catch (error) {
      exitStores([scope], !0, error);
    }
    return scope[SymbolDispose](), result;
  }
}
function boundedChannel(nameOrChannels) {
  return new BoundedChannel(nameOrChannels);
}
function setResult(context, result) {
  try {
    context.result = result;
  } catch {}
}
function publishError(errorChannel, context, error) {
  try {
    context.error = error;
  } catch {}
  errorChannel.publish(context);
}
function closeWindowWithError(end, errorChannel, context, scopes, error) {
  try {
    publishError(errorChannel, context, error);
  } catch (thrown) {
    error = aggregate(thrown, error);
  }
  closeWindow(end, context, scopes, !0, error);
}
function traceSettlement(thenable, then, asyncStart, asyncEnd, errorChannel, context) {
  let settled = !1;
  function settle(failed, value) {
    if (settled)
      return;
    settled = !0;
    try {
      if (failed)
        publishError(errorChannel, context, value);
      else
        setResult(context, value);
      closeWindow(asyncEnd, context, openWindow(asyncStart, asyncEnd, context), !1);
    } catch (error) {
      reportOnNextTick(error);
    }
  }
  function onResolve(result) {
    return settle(!1, result), result;
  }
  function onReject(error) {
    settle(!0, error);
  }
  if (observePromise(thenable, then, onResolve, onReject))
    return;
  try {
    then.call(thenable, onResolve, onReject);
  } catch (error) {
    onReject(error);
  }
}
function wrapCallback(callback, asyncStart, asyncEnd, errorChannel, context) {
  return function wrappedCallback(err, res) {
    if (err)
      publishError(errorChannel, context, err);
    else
      setResult(context, res);
    let scopes = openWindow(asyncStart, asyncEnd, context), result;
    try {
      result = callback.apply(this, arguments);
    } catch (thrown) {
      closeWindow(asyncEnd, context, scopes, !0, thrown);
    }
    return closeWindow(asyncEnd, context, scopes, !1), result;
  };
}
function emitNonThenableWarning(fn) {
  process.emitWarning(`tracePromise was called with the function '${fn.name || "<anonymous>"}', which returned a non-thenable.`);
}

class TracingChannel {
  #start;
  #end;
  #asyncStart;
  #asyncEnd;
  constructor(nameOrChannels) {
    this.#start = channelFromMap(nameOrChannels, "start", "TracingChannel"), this.#end = channelFromMap(nameOrChannels, "end", "TracingChannel"), this.#asyncStart = channelFromMap(nameOrChannels, "asyncStart", "TracingChannel"), this.#asyncEnd = channelFromMap(nameOrChannels, "asyncEnd", "TracingChannel"), ObjectDefineProperty(this, "error", {
      __proto__: null,
      value: channelFromMap(nameOrChannels, "error", "TracingChannel")
    });
  }
  get start() {
    return this.#start;
  }
  get end() {
    return this.#end;
  }
  get asyncStart() {
    return this.#asyncStart;
  }
  get asyncEnd() {
    return this.#asyncEnd;
  }
  get hasSubscribers() {
    return this.#start.hasSubscribers || this.#end.hasSubscribers || this.#asyncStart.hasSubscribers || this.#asyncEnd.hasSubscribers || this.error?.hasSubscribers;
  }
  subscribe(handlers) {
    let { start, end, asyncStart, asyncEnd, error } = handlers;
    if (start)
      this.#start.subscribe(start);
    if (end)
      this.#end.subscribe(end);
    if (asyncStart)
      this.#asyncStart.subscribe(asyncStart);
    if (asyncEnd)
      this.#asyncEnd.subscribe(asyncEnd);
    if (error)
      this.error.subscribe(error);
  }
  unsubscribe(handlers) {
    let { start, end, asyncStart, asyncEnd, error } = handlers, done = !0;
    if (start && !this.#start.unsubscribe(start))
      done = !1;
    if (end && !this.#end.unsubscribe(end))
      done = !1;
    if (asyncStart && !this.#asyncStart.unsubscribe(asyncStart))
      done = !1;
    if (asyncEnd && !this.#asyncEnd.unsubscribe(asyncEnd))
      done = !1;
    if (error && !this.error.unsubscribe(error))
      done = !1;
    return done;
  }
  traceSync(fn, context = void 0, thisArg, ...args) {
    if (!this.hasSubscribers)
      return fn.apply(thisArg, args);
    context ??= { __proto__: null };
    let { error } = this, end = this.#end, scopes = openWindow(this.#start, end, context), result;
    try {
      result = fn.apply(thisArg, args);
    } catch (thrown) {
      closeWindowWithError(end, error, context, scopes, thrown);
    }
    return setResult(context, result), closeWindow(end, context, scopes, !1), result;
  }
  tracePromise(fn, context = void 0, thisArg, ...args) {
    if (!this.hasSubscribers) {
      let result = fn.apply(thisArg, args);
      if (typeof result?.then !== "function")
        emitNonThenableWarning(fn);
      return result;
    }
    context ??= { __proto__: null };
    let { error } = this, end = this.#end, scopes = openWindow(this.#start, end, context), result;
    try {
      result = fn.apply(thisArg, args);
      let then = result?.then;
      if (typeof then === "function")
        traceSettlement(result, then, this.#asyncStart, this.#asyncEnd, error, context);
      else
        emitNonThenableWarning(fn), setResult(context, result);
    } catch (thrown) {
      closeWindowWithError(end, error, context, scopes, thrown);
    }
    return closeWindow(end, context, scopes, !1), result;
  }
  traceCallback(fn, position = -1, context = void 0, thisArg, ...args) {
    if (!this.hasSubscribers)
      return fn.apply(thisArg, args);
    context ??= { __proto__: null };
    let { error } = this, end = this.#end, callback = ArrayPrototypeAt.call(args, position);
    validateFunction(callback, "callback");
    let wrapped = wrapCallback(callback, this.#asyncStart, this.#asyncEnd, error, context);
    ArrayPrototypeSplice.call(args, position, 1, wrapped);
    let scopes = openWindow(this.#start, end, context), result;
    try {
      result = fn.apply(thisArg, args);
    } catch (thrown) {
      closeWindowWithError(end, error, context, scopes, thrown);
    }
    return closeWindow(end, context, scopes, !1), result;
  }
}
function tracingChannel(nameOrChannels) {
  return new TracingChannel(nameOrChannels);
}
function linkBuiltinChannel(name) {
  let builtin = builtinChannels.byName.get(name);
  if (builtin !== void 0) {
    let active = findActiveChannel(name);
    builtin.channel = active, builtin.hasSubscribers = active !== void 0;
  }
}
builtinChannels.link = linkBuiltinChannel;
function linkHook(name, createHook) {
  let active = findActiveChannel(name);
  setHook(name, active && createHook(active));
}
function link(name) {
  switch (linkBuiltinChannel(name), name) {
    case "console.log":
    case "console.info":
    case "console.debug":
    case "console.warn":
    case "console.error":
      linkHook(name, createConsoleHook);
      break;
    case "tracing:module.require:start":
    case "tracing:module.require:end":
    case "tracing:module.require:asyncStart":
    case "tracing:module.require:asyncEnd":
    case "tracing:module.require:error":
      linkModuleRequire();
      break;
    case "tracing:module.import:start":
    case "tracing:module.import:end":
    case "tracing:module.import:asyncStart":
    case "tracing:module.import:asyncEnd":
    case "tracing:module.import:error":
      linkModuleImport();
      break;
    case "process.execve":
      linkHook(name, createExecveHook);
      break;
    case "sqlite.db.query":
      linkHook(name, createSqliteHook);
      break;
    case "undici:client:beforeConnect":
    case "undici:client:connected":
    case "undici:client:connectError":
    case "undici:client:sendHeaders":
    case "undici:request:create":
    case "undici:request:bodySent":
    case "undici:request:bodyChunkSent":
    case "undici:request:bodyChunkReceived":
    case "undici:request:headers":
    case "undici:request:trailers":
    case "undici:request:error":
      setHook("undici:request", require("internal/bun/undici_channels").requestHook());
      break;
    case "undici:websocket:open":
    case "undici:websocket:close":
    case "undici:websocket:socket_error":
    case "undici:websocket:ping":
    case "undici:websocket:pong":
      setHook("undici:websocket", require("internal/bun/undici_channels").webSocketHook());
      break;
  }
}
function createConsoleHook(channel) {
  return (args, method, callee) => {
    switch (method) {
      case void 0:
        return channel.publish(args), args;
      case "assert":
        if (typeof args[0] === "string")
          args[0] = `Assertion failed: ${args[0]}`;
        else
          ArrayPrototypeUnshift.call(args, "Assertion failed");
        break;
      case "count":
        args = [`${args[0]}: ${args[1]}`];
        break;
      case "time":
        args[1] = require("internal/bun/util/debuglog").formatTime(args[1]), ArrayPrototypeUnshift.call(args, "%s: %s");
        break;
      case "trace": {
        let trace = new SafeError(require("internal/bun/util/inspect").format.apply(void 0, args));
        trace.name = "Trace", ErrorCaptureStackTrace(trace, callee), args = [trace.stack];
        break;
      }
    }
    let made = ArrayPrototypeSlice.call(args);
    if (channel.publish(args), args.length !== made.length)
      return args;
    for (let i = 0;i < made.length; i++)
      if (!ObjectIs(args[i], made[i]))
        return args;
  };
}
function createExecveHook(channel) {
  return (execPath, args, env) => channel.publish({ execPath, args, env });
}
function createSqliteHook(channel) {
  return (sql, database, duration) => channel.publish({ __proto__: null, sql, database, duration });
}
var onRequire, originalRequire;
function traceRequire(parent, id, options) {
  if (typeof id !== "string" || id === "")
    return originalRequire.call(parent, id, options, traceRequire);
  let context = { __proto__: null, parentFilename: parent?.filename, id };
  return onRequire.traceSync(originalRequire, context, parent, id, options, traceRequire);
}
function evaluateModule(module) {
  return $natives.evaluateCommonJSModule(module), module.exports;
}
function traceEvaluation(module, id) {
  let context = { __proto__: null, parentFilename: void 0, id };
  onRequire.traceSync(evaluateModule, context, void 0, module);
}
function linkModuleRequire() {
  originalRequire ??= $natives.createOriginalRequireFunction;
  let { hasSubscribers } = onRequire ??= new TracingChannel("module.require");
  setHook("traceRequire", hasSubscribers ? traceRequire : void 0), setHook("module.require", hasSubscribers ? traceEvaluation : void 0);
}
var onImport;
function startImport(parentURL, url) {
  let { start, end, asyncStart, asyncEnd, error } = onImport, context = { __proto__: null, parentURL, url }, scopes = openWindow(start, end, context);
  return function endImport(promise) {
    traceSettlement(promise, $promiseThen, asyncStart, asyncEnd, error, context), closeWindow(end, context, scopes, !1);
  };
}
function linkModuleImport() {
  let { hasSubscribers } = onImport ??= new TracingChannel("module.import");
  setHook("module.import", hasSubscribers ? startImport : void 0);
}
var in_default = {
  channel,
  hasSubscribers,
  subscribe,
  tracingChannel,
  unsubscribe,
  boundedChannel,
  Channel,
  BoundedChannel
};
module.exports = in_default;

// From src/js/node/diagnostics_channel.ts:
// Hardcoded module "node:diagnostics_channel"
// Reference: https://github.com/nodejs/node/blob/v26.12.1/lib/diagnostics_channel.js
