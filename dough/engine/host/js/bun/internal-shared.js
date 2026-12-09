// From Bun's src/js/internal/shared by tools/port-node.ts
"use strict";
const { $Object, $getByIdDirect, $isJSArray, $natives, $newMap, $private, $putByIdDirectPrivate } = require("internal/node-natives");
var kept_util, kept_internal_bun_primordials, kept_internal_bun_async_context_frame;
var ObjectFreeze = Object.freeze;

class NotImplementedError extends Error {
  code;
  constructor(feature, issue, extra) {
    super(feature + " is not yet implemented in Bun." + (issue ? " Track the status & thumbs up the issue: https://github.com/oven-sh/bun/issues/" + issue : "") + (extra ? ". " + extra : ""));
    this.name = "NotImplementedError", this.code = "ERR_NOT_IMPLEMENTED", hideFromStack(NotImplementedError);
  }
  get ["constructor"]() {
    return Error;
  }
}
function throwNotImplemented(feature, issue, extra) {
  throw hideFromStack(throwNotImplemented), new NotImplementedError(feature, issue, extra);
}
function hideFromStack(...fns) {
  for (let fn of fns)
    Object.defineProperty(fn, "name", {
      value: "::bunternal::"
    });
}
var warned;
function warnNotImplementedOnce(feature, issue) {
  if (!warned)
    warned = /* @__PURE__ */ new Set;
  if (warned.has(feature))
    return;
  warned.add(feature), console.warn(new NotImplementedError(feature, issue));
}

class ExceptionWithHostPort extends Error {
  errno;
  syscall;
  port;
  address;
  constructor(err, syscall, address, port, additional) {
    let code = ((kept_util ??= require.toKeep("util")) ?? require("util")).getSystemErrorName(err), details = "";
    if (port && port > 0)
      details = ` ${address}:${port}`;
    else if (address)
      details = ` ${address}`;
    if (additional)
      details += ` - Local (${additional})`;
    super(`${syscall} ${code}${details}`);
    if (this.errno = err, this.code = code, this.syscall = syscall, this.address = address, port)
      this.port = port;
  }
  get ["constructor"]() {
    return Error;
  }
}

class NodeAggregateError extends AggregateError {
  constructor(errors, message) {
    super(new (((kept_internal_bun_primordials ??= require.toKeep("internal/bun/primordials")) ?? require("internal/bun/primordials"))).SafeArrayIterator(errors), message);
    this.code = errors[0]?.code;
  }
  get ["constructor"]() {
    return AggregateError;
  }
}

class ConnResetException extends Error {
  constructor(msg) {
    super(msg);
    this.code = "ECONNRESET";
  }
  get ["constructor"]() {
    return Error;
  }
}

class ErrnoException extends Error {
  errno;
  syscall;
  constructor(err, syscall, original) {
    let code = ((kept_util ??= require.toKeep("util")) ?? require("util")).getSystemErrorName(err), message = original ? `${syscall} ${code} ${original}` : `${syscall} ${code}`;
    super(message);
    this.errno = err, this.code = code, this.syscall = syscall;
  }
  get ["constructor"]() {
    return Error;
  }
}
function once(callback, { preserveReturnValue = !1 } = kEmptyObject) {
  let called = !1, returnValue;
  return function(...args) {
    if (called)
      return returnValue;
    called = !0;
    let fn = callback;
    callback = void 0;
    let result = fn.apply(this, args);
    return returnValue = preserveReturnValue ? result : void 0, result;
  };
}
var kEmptyObject = ObjectFreeze({ __proto__: null }), kInternalSendOptions = { __proto__: null };
$putByIdDirectPrivate(kInternalSendOptions, "internal", !0);
ObjectFreeze(kInternalSendOptions);
var reportUncaughtException = $natives.jsFunctionReportUncaughtException;
function guardCallback(callback) {
  return function guarded(a, b, c) {
    try {
      switch (arguments.length) {
        case 0:
          return callback();
        case 1:
          return callback(a);
        case 2:
          return callback(a, b);
        case 3:
          return callback(a, b, c);
        default:
          return callback.apply(void 0, arguments);
      }
    } catch (e) {
      reportUncaughtException(e);
    }
  };
}
var nodeModulesRE = /[\\/]node_modules[\\/]/, ErrorCaptureStackTrace = Error.captureStackTrace;
function returnStackFrames(_err, frames) {
  return frames;
}
function isInsideNodeModules(frameLimit) {
  let prevLimit, prevPrepare, frames;
  try {
    prevLimit = Error.stackTraceLimit, prevPrepare = Error.prepareStackTrace, Error.stackTraceLimit = frameLimit, Error.prepareStackTrace = returnStackFrames;
    let target = {};
    ErrorCaptureStackTrace(target, isInsideNodeModules), frames = target.stack;
  } catch {} finally {
    try {
      Error.stackTraceLimit = prevLimit, Error.prepareStackTrace = prevPrepare;
    } catch {}
  }
  if (!$isJSArray(frames))
    return !1;
  try {
    for (let frame of frames) {
      let filename = frame.getFileName();
      if (!filename || filename.startsWith("node:") || filename.startsWith("internal:") || filename === "native")
        continue;
      return nodeModulesRE.test(filename);
    }
  } catch {}
  return !1;
}
function resistStopPropagation(options) {
  return options[$private.kResistStopPropagation] = !0, options;
}
function withMembers(options, members) {
  let result = { __proto__: options, ...members };
  for (let object = options;object && object !== $Object.prototype; object = $Object.$getPrototypeOf(object)) {
    let keys = $Object.$getOwnPropertyNames(object);
    for (let i = 0;i < keys.length; i++) {
      let key = keys[i];
      if ($Object.$getOwnPropertyDescriptor(result, key))
        continue;
      let descriptor = $Object.$getOwnPropertyDescriptor(object, key);
      if (descriptor && $getByIdDirect(descriptor, "get"))
        $Object.$defineProperty(result, key, { __proto__: null, get: () => options[key] });
    }
  }
  return result;
}
function getLazy(initializer) {
  let value, initialized = !1;
  return function() {
    if (initialized)
      return value;
    return value = initializer(), initialized = !0, value;
  };
}
var observerCounts = /* @__PURE__ */ new Map, kObservers = /* @__PURE__ */ new Set, kNodeEntryTypes = /* @__PURE__ */ new Set(["net", "dns", "http", "http2", "function", "quic"]);
function hasObserver(type) {
  return (observerCounts.get(type) ?? 0) > 0;
}
function enqueueNodeEntry(entry) {
  for (let observer of kObservers)
    observer.bufferEntry(entry);
}

class PerformanceNodeEntry {
  name;
  entryType;
  startTime;
  duration;
  detail;
  constructor(name, entryType, startTime, duration, detail) {
    this.name = name, this.entryType = entryType, this.startTime = startTime, this.duration = duration, this.detail = detail;
  }
  toJSON() {
    return {
      name: this.name,
      entryType: this.entryType,
      startTime: this.startTime,
      duration: this.duration,
      detail: this.detail
    };
  }
}
function startPerf(target, key, context) {
  context.startTime = performance.now(), target[key] = context;
}
function stopPerf(target, key, context) {
  let ctx = target[key];
  if (!ctx)
    return;
  target[key] = void 0;
  let startTime = ctx.startTime, detail = ctx.detail !== void 0 || context?.detail !== void 0 ? { ...ctx.detail, ...context?.detail } : void 0;
  enqueueNodeEntry(new PerformanceNodeEntry(ctx.name, ctx.type, startTime, performance.now() - startTime, detail));
}
var isFrameOfStoppedModuleGraph = $natives.jsFunctionIsFrameOfStoppedModuleGraph;
function isStoppedModuleGraphRunning() {
  return isFrameOfStoppedModuleGraph(((kept_internal_bun_async_context_frame ??= require.toKeep("internal/bun/async_context_frame")) ?? require("internal/bun/async_context_frame")).current());
}

class NodeEntryObserver {
  callback;
  owner;
  types = /* @__PURE__ */ new Set;
  buffer = [];
  scheduled = !1;
  frame;
  constructor(callback, owner) {
    this.callback = callback, this.owner = owner, this.frame = ((kept_internal_bun_async_context_frame ??= require.toKeep("internal/bun/async_context_frame")) ?? require("internal/bun/async_context_frame")).currentGraphFrame();
  }
  observe(types) {
    for (let type of this.types)
      observerCounts.set(type, (observerCounts.get(type) ?? 1) - 1);
    this.types = new Set(types);
    for (let type of this.types)
      observerCounts.set(type, (observerCounts.get(type) ?? 0) + 1);
    kObservers.add(this);
  }
  disconnect() {
    for (let type of this.types)
      observerCounts.set(type, (observerCounts.get(type) ?? 1) - 1);
    this.types.clear(), this.buffer = [], kObservers.delete(this);
  }
  bufferEntry(entry) {
    if (!this.types.has(entry.entryType))
      return;
    if (isFrameOfStoppedModuleGraph(this.frame)) {
      this.disconnect();
      return;
    }
    if (this.buffer.push(entry), !this.scheduled) {
      this.scheduled = !0;
      let deliver = () => {
        this.scheduled = !1;
        let entries = this.buffer;
        if (entries.length === 0)
          return;
        this.buffer = [], this.callback.call(void 0, makeNodeEntryList(entries), this.owner);
      }, AsyncContextFrame = ((kept_internal_bun_async_context_frame ??= require.toKeep("internal/bun/async_context_frame")) ?? require("internal/bun/async_context_frame"));
      if (this.frame === void 0 && AsyncContextFrame.currentGraph() === void 0)
        setImmediate(deliver);
      else
        AsyncContextFrame.run(this.frame, setImmediate, void 0, deliver);
    }
  }
}
function makeNodeEntryList(entries) {
  let sorted = entries.slice().sort((a, b) => a.startTime - b.startTime);
  return {
    getEntries() {
      return sorted.slice();
    },
    getEntriesByType(type) {
      return sorted.filter((entry) => entry.entryType === type);
    },
    getEntriesByName(name, type) {
      return sorted.filter((entry) => entry.name === name && (type === void 0 || entry.entryType === type));
    }
  };
}

class BuiltinChannel {
  hasSubscribers = !1;
  channel = void 0;
  publish(message) {
    this.channel?.publish(message);
  }
}
var builtinChannels = { byName: $newMap(), link: void 0 };
function builtinChannel(name) {
  let channel = builtinChannels.byName.get(name);
  if (channel === void 0)
    builtinChannels.byName.set(name, channel = new BuiltinChannel), builtinChannels.link?.(name);
  return channel;
}
var kInternalAssertionSuffix = `
This is caused by either a bug in Node.js or incorrect usage of Node.js internals.
Please open an issue with this stack trace at https://github.com/nodejs/node/issues
`, kHandle = Symbol("kHandle"), kClusterOwner = Symbol("kClusterOwner"), kCapture = Symbol("kCapture"), kShapeMode = Symbol("shapeMode"), kWeakHandler = Symbol("kWeak"), kCustomPromisifyArgsSymbol = Symbol("customPromisifyArgs"), originals = { eventEmitter: void 0 }, in_default = {
  isStoppedModuleGraphRunning,
  kInternalAssertionSuffix,
  throwNotImplemented,
  hideFromStack,
  warnNotImplementedOnce,
  ExceptionWithHostPort,
  NodeAggregateError,
  ConnResetException,
  ErrnoException,
  once,
  getLazy,
  withMembers,
  guardCallback,
  reportUncaughtException,
  isInsideNodeModules,
  resistStopPropagation,
  hasObserver,
  startPerf,
  stopPerf,
  enqueueNodeEntry,
  kNodeEntryTypes,
  NodeEntryObserver,
  PerformanceNodeEntry,
  builtinChannel,
  builtinChannels,
  kHandle,
  kClusterOwner,
  kCapture,
  kShapeMode,
  kWeakHandler,
  kAutoDestroyed: Symbol("kAutoDestroyed"),
  kCustomPromisifyArgsSymbol,
  kEmptyObject,
  kInternalSendOptions,
  originals
};
module.exports = in_default;
