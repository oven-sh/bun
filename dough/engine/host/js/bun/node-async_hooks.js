// From Bun's src/js/node/async_hooks by tools/port-node.ts
"use strict";
const { $ERR_ASYNC_CALLBACK, $ERR_ASYNC_TYPE, $ERR_INVALID_ASYNC_ID, $arrayPush, $getAsyncContext, $natives, $setAsyncContext } = require("internal/node-natives");
var setAsyncHooksEnabled = $natives.jsSetAsyncHooksEnabled, { validateFunction, validateString, validateObject } = require("internal/bun/validators");
function sameValue(a, b) {
  if (a === b)
    return a !== 0 || 1 / a === 1 / b;
  return a !== a && b !== b;
}

class Frame {
  storage;
  value;
  prev;
  masked;
  constructor(storage, value, prev, masked) {
    this.storage = storage, this.value = value, this.prev = prev, this.masked = masked;
  }
}
var frameMutations = 0;
function get() {
  return $getAsyncContext();
}
var hasResourceConstructorMoreToDo = !0;
function set(frame) {
  return $setAsyncContext(frame);
}
function isMasked(frame, storage) {
  if (frame === void 0 || frame.masked === void 0)
    return !1;
  var masked = frame.masked;
  for (var i = 0, n = masked.length;i < n; i++)
    if (masked[i] === storage)
      return !0;
  return !1;
}
function unmask(masked, storage) {
  if (masked === void 0)
    return;
  var rest = [];
  for (var i = 0, n = masked.length;i < n; i++)
    if (masked[i] !== storage)
      $arrayPush(rest, masked[i]);
  return rest.length === 0 ? void 0 : rest.length === masked.length ? masked : rest;
}
function lookup(start, storage) {
  if (isMasked(start, storage))
    return;
  return find(start, storage);
}
function find(frame, storage) {
  for (var f = frame;f !== void 0; f = f.prev)
    if (f.storage === storage)
      return f;
  return;
}
function push(head, storage, value) {
  return new Frame(storage, value, head, head === void 0 ? void 0 : unmask(head.masked, storage));
}
function without(frame, storage) {
  var found = find(frame, storage);
  if (found === void 0)
    return frame;
  return copyUntil(frame, found, found.prev);
}
function copyUntil(from, stop, tail) {
  if (from === stop) {
    if (tail === void 0 || tail.masked === from.masked)
      return tail;
    return new Frame(tail.storage, tail.value, tail.prev, from.masked);
  }
  var copied = [];
  for (var f = from;f !== stop; f = f.prev)
    $arrayPush(copied, f);
  for (var i = copied.length - 1;i >= 0; i--)
    tail = new Frame(copied[i].storage, copied[i].value, tail, copied[i].masked);
  return tail;
}
function mergeMasks(a, b) {
  if (a === void 0)
    return b;
  var merged = [];
  for (var i = 0, n = a.length;i < n; i++)
    $arrayPush(merged, a[i]);
  for (var i = 0, n = b.length;i < n; i++)
    $arrayPush(merged, b[i]);
  return merged;
}

class RunScope {
  #storage;
  #previousStore;
  #disposed = !1;
  constructor(storage, store) {
    this.#storage = storage, this.#previousStore = storage.getStore(), storage.enterWith(store);
  }
  dispose() {
    if (this.#disposed)
      return;
    this.#disposed = !0, this.#storage.enterWith(this.#previousStore);
  }
  [Symbol.dispose]() {
    this.dispose();
  }
}

class AsyncLocalStorage {
  #defaultValue = void 0;
  #name = void 0;
  constructor(options) {
    if (options !== void 0) {
      validateObject(options, "options"), this.#defaultValue = options.defaultValue;
      let name = options.name;
      if (name !== void 0)
        this.#name = `${name}`;
    }
    setAsyncHooksEnabled(!0);
  }
  static bind(fn, ...args) {
    return validateFunction(fn, "fn"), this.snapshot().bind(null, fn, ...args);
  }
  static snapshot() {
    var context = get();
    return (fn, ...args) => {
      var prev = get();
      set(context);
      try {
        return fn.apply(void 0, args);
      } finally {
        set(prev);
      }
    };
  }
  enterWith(store) {
    set(push(without(get(), this), this, store));
  }
  exit(cb, ...args) {
    return this.run(void 0, cb, ...args);
  }
  run(store_value, callback, ...args) {
    var prior = get(), bound = find(prior, this), beforeValue = bound !== void 0 && !isMasked(prior, this) ? bound.value : this.#defaultValue;
    if (sameValue(beforeValue, store_value))
      return callback.apply(void 0, args);
    var mutations = frameMutations, frame = push(bound === void 0 ? prior : copyUntil(prior, bound, bound.prev), this, store_value);
    set(frame);
    try {
      return callback.apply(void 0, args);
    } finally {
      var head = get();
      if (mutations === frameMutations && (head === frame || head !== void 0 && head.prev === frame.prev && head.storage === this && head.masked === frame.masked))
        set(prior === void 0 ? void 0 : new Frame(prior.storage, prior.value, prior.prev, prior.masked));
      else
        set(push(without(head, this), this, beforeValue));
    }
  }
  disable() {
    var top = get();
    if (top !== void 0 && lookup(top, this) !== void 0)
      top.masked = mergeMasks(top.masked, [this]), frameMutations++;
  }
  get name() {
    return this.#name || "";
  }
  getStore() {
    var start = get();
    if (start === void 0 || isMasked(start, this))
      return this.#defaultValue;
    for (var f = start;f !== void 0; f = f.prev)
      if (f.storage === this)
        return f.value;
    return this.#defaultValue;
  }
  withScope(store) {
    return new RunScope(this, store);
  }
  _enable() {}
  _propagate(_resource, _triggerResource, _type) {}
}

class AsyncResource {
  type;
  #snapshot;
  #triggerAsyncId;
  constructor(type, opts) {
    validateString(type, "type");
    let triggerAsyncId = typeof opts === "number" ? opts : opts?.triggerAsyncId === void 0 ? 0 : opts.triggerAsyncId;
    if (!Number.isSafeInteger(triggerAsyncId) || triggerAsyncId < -1)
      throw $ERR_INVALID_ASYNC_ID("triggerAsyncId", triggerAsyncId);
    if (hasEnabledCreateHook) {
      if (hasEnabledCreateHook && type.length === 0)
        throw $ERR_ASYNC_TYPE(type);
    }
    setAsyncHooksEnabled(!0), this.type = type, this.#snapshot = get(), this.#triggerAsyncId = triggerAsyncId;
  }
  emitBefore() {
    return !0;
  }
  emitAfter() {
    return !0;
  }
  asyncId() {
    return 0;
  }
  triggerAsyncId() {
    return this.#triggerAsyncId;
  }
  emitDestroy() {}
  runInAsyncScope(fn, thisArg, ...args) {
    var prev = get();
    set(this.#snapshot);
    try {
      return fn.apply(thisArg, args);
    } finally {
      set(prev);
    }
  }
  bind(fn, thisArg) {
    validateFunction(fn, "fn");
    let { defineProperties: _ObjectDefineProperties } = Object;
    if (thisArg !== void 0) {
      let bound = this.runInAsyncScope.bind(this, fn, thisArg);
      return Object.defineProperty(bound, "length", {
        __proto__: null,
        configurable: !0,
        enumerable: !1,
        value: fn.length,
        writable: !1
      });
    }
    let resource = this, bound = function(...args) {
      return resource.runInAsyncScope(fn, this, ...args);
    }, length = fn.length;
    if (sameValue(length, 0))
      return bound;
    return Object.defineProperty(bound, "length", {
      __proto__: null,
      configurable: !0,
      enumerable: !1,
      value: length,
      writable: !1
    });
  }
  static bind(fn, type, thisArg) {
    return type = type || fn.name, new AsyncResource(type || "bound-anonymous-fn").bind(fn, thisArg);
  }
}
function createWarning(message, isCreateHook) {
  let warned = !1;
  var wrapped = function(arg1) {
    if (warned || !Bun.env.BUN_FEATURE_FLAG_VERBOSE_WARNINGS && (warned = !0))
      return;
    let known_supported_modules = [
      "zx/build/core.js",
      "datadog-core/src/storage/async_resource.js"
    ], e = Error().stack;
    if (known_supported_modules.some((m) => e.includes(m)))
      return;
    if (isCreateHook && arg1) {
      if (typeof arg1 === "object") {
        let { init, promiseResolve, destroy } = arg1;
        if (init && promiseResolve && destroy) {
          if (isEmptyFunction(init) && isEmptyFunction(destroy))
            return;
        }
      }
    }
    warned = !0, console.warn("[bun] Warning:", message);
  };
  return wrapped;
}
function isEmptyFunction(f) {
  let str = f.toString();
  if (!str.startsWith("function()"))
    return !1;
  return str = str.slice(10).trim(), /^{\s*}$/.test(str);
}
var createHookNotImpl = createWarning("async_hooks.createHook is not implemented in Bun. Hooks can still be created but will never be called.", !0), hasEnabledCreateHook = !1, kHookEnabled = Symbol("kHookEnabled");
function createHook(hook) {
  validateObject(hook, "hook");
  let { init, before, after, destroy, promiseResolve } = hook;
  if (init !== void 0 && typeof init !== "function")
    throw $ERR_ASYNC_CALLBACK("hook.init");
  if (before !== void 0 && typeof before !== "function")
    throw $ERR_ASYNC_CALLBACK("hook.before");
  if (after !== void 0 && typeof after !== "function")
    throw $ERR_ASYNC_CALLBACK("hook.after");
  if (destroy !== void 0 && typeof destroy !== "function")
    throw $ERR_ASYNC_CALLBACK("hook.destroy");
  if (promiseResolve !== void 0 && typeof promiseResolve !== "function")
    throw $ERR_ASYNC_CALLBACK("hook.promiseResolve");
  let enabledInit;
  return {
    enable() {
      if (init !== void 0 && enabledInit === void 0)
        enabledInit = (asyncId, type, triggerAsyncId, resource) => init(asyncId, type, triggerAsyncId, resource), $natives.showTicksToHooks(), require("internal/bun/async_hooks_tick").tickInitHooks.push(enabledInit);
      if (before !== void 0 || after !== void 0 || destroy !== void 0 || promiseResolve !== void 0)
        createHookNotImpl(hook);
      if (hasEnabledCreateHook = !0, hasResourceConstructorMoreToDo = !0, !this[kHookEnabled])
        this[kHookEnabled] = !0, require("internal/bun/async_hooks").markHookEnabled();
      return this;
    },
    disable() {
      if (enabledInit !== void 0) {
        let hooks = require("internal/bun/async_hooks_tick").tickInitHooks, idx = hooks.indexOf(enabledInit);
        if (idx !== -1)
          hooks.splice(idx, 1);
        enabledInit = void 0;
      }
      if (this[kHookEnabled])
        this[kHookEnabled] = !1, require("internal/bun/async_hooks").markHookDisabled();
      return this;
    }
  };
}
var executionAsyncIdNotImpl = createWarning("async_hooks.executionAsyncId/triggerAsyncId are not implemented in Bun. It will return 0 every time.");
function executionAsyncId() {
  return executionAsyncIdNotImpl(), 0;
}
function triggerAsyncId() {
  return 0;
}
var executionAsyncResourceWarning = createWarning("async_hooks.executionAsyncResource is not implemented in Bun. It returns a reference to process.stdin every time.");
function executionAsyncResource() {
  return executionAsyncResourceWarning(), process.stdin;
}
var asyncWrapProviders = {
  NONE: 0,
  DIRHANDLE: 1,
  DNSCHANNEL: 2,
  ELDHISTOGRAM: 3,
  FILEHANDLE: 4,
  FILEHANDLECLOSEREQ: 5,
  FIXEDSIZEBLOBCOPY: 6,
  FSEVENTWRAP: 7,
  FSREQCALLBACK: 8,
  FSREQPROMISE: 9,
  GETADDRINFOREQWRAP: 10,
  GETNAMEINFOREQWRAP: 11,
  HEAPSNAPSHOT: 12,
  HTTP2SESSION: 13,
  HTTP2STREAM: 14,
  HTTP2PING: 15,
  HTTP2SETTINGS: 16,
  HTTPINCOMINGMESSAGE: 17,
  HTTPCLIENTREQUEST: 18,
  JSSTREAM: 19,
  JSUDPWRAP: 20,
  MESSAGEPORT: 21,
  PIPECONNECTWRAP: 22,
  PIPESERVERWRAP: 23,
  PIPEWRAP: 24,
  PROCESSWRAP: 25,
  PROMISE: 26,
  QUERYWRAP: 27,
  SHUTDOWNWRAP: 28,
  SIGNALWRAP: 29,
  STATWATCHER: 30,
  STREAMPIPE: 31,
  TCPCONNECTWRAP: 32,
  TCPSERVERWRAP: 33,
  TCPWRAP: 34,
  TTYWRAP: 35,
  UDPSENDWRAP: 36,
  UDPWRAP: 37,
  SIGINTWATCHDOG: 38,
  WORKER: 39,
  WORKERHEAPSNAPSHOT: 40,
  WRITEWRAP: 41,
  ZLIB: 42,
  CHECKPRIMEREQUEST: 43,
  PBKDF2REQUEST: 44,
  KEYPAIRGENREQUEST: 45,
  KEYGENREQUEST: 46,
  KEYEXPORTREQUEST: 47,
  CIPHERREQUEST: 48,
  DERIVEBITSREQUEST: 49,
  HASHREQUEST: 50,
  RANDOMBYTESREQUEST: 51,
  RANDOMPRIMEREQUEST: 52,
  SCRYPTREQUEST: 53,
  SIGNREQUEST: 54,
  TLSWRAP: 55,
  VERIFYREQUEST: 56,
  INSPECTORJSBINDING: 57
}, in_default = {
  AsyncLocalStorage,
  createHook,
  executionAsyncId,
  triggerAsyncId,
  executionAsyncResource,
  asyncWrapProviders,
  AsyncResource
};
module.exports = in_default;
