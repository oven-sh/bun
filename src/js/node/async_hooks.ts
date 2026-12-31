// Hardcoded module "node:async_hooks"
// createHook() and the async ids are in internal/async_hooks, which is loaded when a program first asks for them.
// API: https://nodejs.org/api/async_hooks.html
//
// JSC has been patched to include a special global variable $asyncContext which is set to
// a constant InternalFieldTuple<[AsyncContextData, never]>. `get` and `set` read/write to the
// first element of this tuple. Inside of PromiseOperations.js, we "snapshot" the context (store it
// in the promise reaction) and then just before we call .then, we restore it.
//
// This means context tracking is *kind-of* manual. If we receive a callback in native code
// - In Rust, call jsValue.with_async_context_if_needed(); which returns another JSValue. Store that and
//   then run .$call() on it later.
// - In C++, call AsyncContextFrame::withAsyncContextIfNeeded(jsValue). Then to call it,
//   use AsyncContextFrame:: call(...) instead of JSC:: call.
//
// The above functions will return the same JSFunction if the context is empty, and there are many
// other checks to ensure that AsyncLocalStorage has virtually no impact on performance when not in
// use. But the nature of this approach makes the implementation *itself* very low-impact on performance.
//
// AsyncContextData is the innermost Frame of a persistent linked list managed in
// here: each Frame binds one AsyncLocalStorage to a value and points at the frame
// it was pushed onto, so run() allocates one small object on entry and, when
// nested, one on exit (re-linking only the frames of other storages above an
// existing binding of the same storage), getStore() walks a chain no longer
// than the number of storages, and a captured context is a single reference
// that shares its tail with every other capture.
//
const setAsyncHooksEnabled = $newCppFunction("NodeAsyncHooks.cpp", "jsSetAsyncHooksEnabled", 1);
const asyncContext = $asyncContext;
const { validateBoolean, validateFunction, validateString, validateObject } = require("internal/validators");
const { domainHooks, asyncWrap } = require("internal/shared");
const { newAsyncId } = require("internal/async_hooks_tick");
// SameValue in pure operators. Node compares stores with the primordial
// ObjectIs; capturing Object.is here would still inherit a patch applied
// before this module was lazily loaded.
function sameValue(a, b) {
  if (a === b) return a !== 0 || 1 / a === 1 / b;
  return a !== a && b !== b;
}

class Frame {
  readonly storage: AsyncLocalStorage;
  readonly value: unknown;
  readonly prev: Frame | undefined;
  // Storages that disable() exited while this frame was current. A lookup that
  // *starts* here (or at a frame later pushed on top, which inherits the mask)
  // sees no binding for them; lookups that merely pass through from an older
  // frame above are unaffected. This is Node deleting the key from the current
  // frame object: holders of that exact frame and copies made from it later lose
  // the binding, earlier copies keep it. Usually undefined.
  masked: AsyncLocalStorage[] | undefined;
  constructor(
    storage: AsyncLocalStorage,
    value: unknown,
    prev: Frame | undefined,
    masked: AsyncLocalStorage[] | undefined,
  ) {
    this.storage = storage;
    this.value = value;
    this.prev = prev;
    this.masked = masked;
  }
}

// Only run during debug
function assertValidFrame(frame: unknown): boolean {
  for (var f = frame, n = 0; f !== undefined; f = (f as Frame).prev, n++) {
    // A Bun.ModuleGraph's context is a frame whose storage is the graph, and a module mock's
    // factory runs in one whose storage is the mock: made in ModuleGraph.cpp (null prototype),
    // or a copy of one made here. BundlerPlugin.ts makes one like them for each request.
    $assert(
      f instanceof Frame || Object.getPrototypeOf(f) === null,
      "AsyncContextData must be a Frame chain or undefined, got",
      f,
    );
    $assert(
      $isObject((f as Frame).storage),
      "Frame.storage must be an AsyncLocalStorage, a ModuleGraph, a module mock, a bundler plugin's requests, or (leaving a graph's context) the global object",
    );
    $assert((f as Frame).masked === undefined || $isJSArray((f as Frame).masked), "Frame.masked must be an array");
    $assert(n < 10000, "AsyncContextData chain is unreasonably long (cycle?)");
  }
  return true;
}

// Only run during debug
function debugFormatContextValue(frame: Frame | undefined) {
  if (frame === undefined) return "undefined";
  let str = "{";
  for (var f: Frame | undefined = frame; f !== undefined; f = f.prev) {
    str += ` ${(f.storage as any).__id__}: ${typeof f.value};`;
  }
  return str + " }";
}

// Bumped whenever disable() masks a frame in place, so run() can tell that the
// chain it installed changed under it even though its identity did not.
let frameMutations = 0;

function get(): Frame | undefined {
  $debug("get", debugFormatContextValue($getInternalField(asyncContext, 0)));
  return $getInternalField(asyncContext, 0);
}

// Until a frame is put in place for the first time, every context that a job could capture is undefined, and the engine captures and restores nothing.
// Compiled code waits for that frame, which keeps an await short in a program that only creates an AsyncLocalStorage. Under the JIT an await costs
// the same either way, and a call in set() that is never made again costs every run(): there the constructors turn tracking on.
// A job that began after the first constructor ran puts back what was in place in front of it either way: compiled code says when that was.
let isTrackingEnabled = false;
let hasConstructorRun = false;

function constructorRunsForFirstTime() {
  if (!IS_COMPILED_AHEAD_OF_TIME) setAsyncHooksEnabled(true);
  else if (!isTrackingEnabled) setAsyncHooksEnabled(false);
  hasConstructorRun = true;
}

function set(frame: Frame | undefined) {
  $assert(assertValidFrame(frame));
  $debug("set", debugFormatContextValue(frame));
  if (IS_COMPILED_AHEAD_OF_TIME && !isTrackingEnabled && frame !== undefined) {
    isTrackingEnabled = true;
    setAsyncHooksEnabled(true);
  }
  return $putInternalField(asyncContext, 0, frame);
}

function isMasked(frame: Frame | undefined, storage: AsyncLocalStorage): boolean {
  if (frame === undefined || frame.masked === undefined) return false;
  var masked = frame.masked;
  for (var i = 0, n = masked.length; i < n; i++) {
    if (masked[i] === storage) return true;
  }
  return false;
}

function unmask(masked: AsyncLocalStorage[] | undefined, storage: AsyncLocalStorage): AsyncLocalStorage[] | undefined {
  if (masked === undefined) return undefined;
  var rest: AsyncLocalStorage[] = [];
  for (var i = 0, n = masked.length; i < n; i++) {
    if (masked[i] !== storage) $arrayPush(rest, masked[i]);
  }
  return rest.length === 0 ? undefined : rest.length === masked.length ? masked : rest;
}

// The binding of `storage` visible from `start`, or undefined.
function lookup(start: Frame | undefined, storage: AsyncLocalStorage): Frame | undefined {
  if (isMasked(start, storage)) return undefined;
  return find(start, storage);
}

// The innermost frame binding `storage` at or below `frame`, ignoring masks.
function find(frame: Frame | undefined, storage: AsyncLocalStorage): Frame | undefined {
  for (var f = frame; f !== undefined; f = f.prev) {
    if (f.storage === storage) return f;
  }
  return undefined;
}

// A new binding on top of `head`; what was visible from `head` stays visible.
function push(head: Frame | undefined, storage: AsyncLocalStorage, value: unknown): Frame {
  return new Frame(storage, value, head, head === undefined ? undefined : unmask(head.masked, storage));
}

// `frame` with the binding of `storage` removed. Frames above it are copied
// (they may be shared with other captures); the tail below it is shared. The
// view from the result is the view from `frame` minus that binding, masks
// included. run() (inlined on entry) and enterWith() both drop the old binding
// this way, so a chain never holds two bindings of one storage and a capture
// never keeps a shadowed value alive.
function without(frame: Frame | undefined, storage: AsyncLocalStorage): Frame | undefined {
  var found = find(frame, storage);
  if (found === undefined) return frame;
  return copyUntil(frame!, found, found.prev);
}

// Copies [from, stop) onto tail so that the view from the result is the view
// from `from` minus what was cut out: the new head carries `from`'s mask (a
// deeper frame's own mask describes lookups that start *there* and is not
// inherited), interior copies keep theirs.
function copyUntil(from: Frame, stop: Frame, tail: Frame | undefined): Frame | undefined {
  if (from === stop) {
    if (tail === undefined || tail.masked === from.masked) return tail;
    return new Frame(tail.storage, tail.value, tail.prev, from.masked);
  }
  var copied: Frame[] = [];
  for (var f = from; f !== stop; f = f.prev!) {
    $arrayPush(copied, f);
  }
  for (var i = copied.length - 1; i >= 0; i--) {
    tail = new Frame(copied[i].storage, copied[i].value, tail, copied[i].masked);
  }
  return tail;
}

function mergeMasks(a: AsyncLocalStorage[] | undefined, b: AsyncLocalStorage[]): AsyncLocalStorage[] {
  if (a === undefined) return b;
  var merged: AsyncLocalStorage[] = [];
  for (var i = 0, n = a.length; i < n; i++) $arrayPush(merged, a[i]);
  for (var i = 0, n = b.length; i < n; i++) $arrayPush(merged, b[i]);
  return merged;
}

// Node parity: dispose() is enterWith(previousStore), which on a fresh ALS
// leaves a binding to undefined rather than removing it like run(). Like any
// enterWith() residue, it is dropped at the next top-level checkpoint.
class RunScope {
  #storage: AsyncLocalStorage;
  #previousStore: unknown;
  #disposed = false;

  constructor(storage: AsyncLocalStorage, store: unknown) {
    this.#storage = storage;
    this.#previousStore = storage.getStore();
    storage.enterWith(store);
  }

  dispose() {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#storage.enterWith(this.#previousStore);
  }

  [Symbol.dispose]() {
    this.dispose();
  }
}

class AsyncLocalStorage<T = any> {
  #defaultValue: T | undefined = undefined;
  #name: string | undefined = undefined;

  constructor(options?) {
    if (options !== undefined) {
      validateObject(options, "options");
      this.#defaultValue = options.defaultValue;
      const name = options.name;
      if (name !== undefined) {
        this.#name = `${name}`;
      }
    }
    if (!hasConstructorRun) constructorRunsForFirstTime();

    // In debug mode assign every AsyncLocalStorage a unique ID
    if (IS_BUN_DEVELOPMENT) {
      const uid = Math.random().toString(36).slice(2, 8);
      const source = require("bun:jsc").callerSourceOrigin();

      (this as any).__id__ = uid + "@" + require("node:path").basename(source!);

      $debug("new AsyncLocalStorage uid=", (this as any).__id__, source);
    }
  }

  static bind(fn: (...args: any[]) => unknown, ...args: any) {
    validateFunction(fn, "fn");
    return this.snapshot().bind(null, fn, ...args);
  }

  static snapshot() {
    var context = get();
    return <R extends unknown>(fn: (...args: any[]) => R, ...args: unknown[]): R => {
      var prev = get();
      set(context);
      try {
        return fn.$apply(undefined, args);
      } finally {
        set(prev);
      }
    };
  }

  enterWith(store) {
    // Replace rather than shadow an existing binding so repeated enterWith() calls
    // keep the chain bounded by the number of storages.
    set(push(without(get(), this), this, store));
    $assert(sameValue(this.#peek(), store));
  }

  exit<R>(cb: (...args: any[]) => R, ...args: unknown[]): R {
    return this.run(undefined, cb, ...args);
  }

  run<R>(store_value: T | undefined, callback: (...args: any[]) => R, ...args: unknown[]): R {
    $debug("run " + (this as any).__id__);
    var prior = get();
    var bound = find(prior, this);
    var beforeValue = bound !== undefined && !isMasked(prior, this) ? bound.value : this.#defaultValue;
    // Node short-circuits when the value is unchanged: no enterWith, no
    // finally-restore. Observable when the callback calls enterWith() —
    // the new value survives past run() (verified against Node v22/v26).
    if (sameValue(beforeValue, store_value)) {
      return callback.$apply(undefined, args);
    }
    var mutations = frameMutations;
    // Replace rather than shadow an outer binding of this storage, so a callback
    // captured inside exit() or a nested run() does not retain the outer value.
    // Only frames of other storages pushed since that binding are copied; when
    // it is the innermost frame (or absent) this is just `prior` / `prior.prev`.
    var frame = push(bound === undefined ? prior : copyUntil(prior!, bound, bound.prev), this, store_value);
    set(frame);
    try {
      // $apply, not a spread: spreading goes through Array.prototype[Symbol.iterator],
      // which userland can delete (node uses ReflectApply here for the same reason).
      return args.length === 0 ? callback.$call(undefined) : callback.$apply(undefined, args);
    } finally {
      var head = get();
      if (
        mutations === frameMutations &&
        (head === frame ||
          (head !== undefined && head.prev === frame.prev && head.storage === this && head.masked === frame.masked))
      ) {
        // Node exits through enterWith(prior), a fresh frame object: a later
        // disable() reaches continuations captured after run() returned but not
        // ones captured before it, so `prior` itself must not become current
        // again. An enclosing run() recognises the copy of its frame above.
        set(prior === undefined ? undefined : new Frame(prior.storage, prior.value, prior.prev, prior.masked));
      } else {
        // enterWith()/disable() ran inside the callback. Node's finally is
        // enterWith(prior store): keep whatever else the callback installed and
        // rebind this storage to what getStore() returned on entry. Frames may
        // have been copied since (enterWith() of a storage bound further down
        // copies everything above it), so go by value, not identity: drop the
        // binding of this storage and put the prior one back on top. Enclosing
        // run()s of the same storage restore their own value likewise.
        // No binding reads as the default value too, and does not keep this storage alive.
        var rest = without(head, this);
        set(
          bound !== undefined && !sameValue(beforeValue, this.#defaultValue)
            ? push(rest, this, beforeValue)
            : rest && new Frame(rest.storage, rest.value, rest.prev, unmask(rest.masked, this)),
        );
      }
      $assert(sameValue(this.#peek(), beforeValue), "run: previous value was not restored");
    }
  }

  // getStore() for the asserts: they must not call a `getStore` that a program has replaced.
  #peek(): T | undefined {
    var bound = lookup(get(), this);
    return bound === undefined ? this.#defaultValue : (bound.value as T);
  }

  disable() {
    $debug("disable " + (this as any).__id__);
    // Node deletes the key from the current frame object: continuations holding
    // that exact frame (and frames later pushed onto it) lose the binding, older
    // ones keep it. Mask it on the current frame rather than unlinking shared
    // nodes; see Frame.masked.
    var top = get();
    if (top !== undefined && lookup(top, this) !== undefined) {
      top.masked = mergeMasks(top.masked, [this]);
      frameMutations++;
    }
  }

  get name() {
    return this.#name || "";
  }

  getStore(): T | undefined {
    $debug("getStore " + (this as any).__id__);
    var start = get();
    if (start === undefined || isMasked(start, this)) return this.#defaultValue;
    for (var f: Frame | undefined = start; f !== undefined; f = f.prev) {
      if (f.storage === this) return f.value as T;
    }
    return this.#defaultValue;
  }

  withScope(store) {
    return new RunScope(this, store);
  }
}

if (IS_BUN_DEVELOPMENT) {
  AsyncLocalStorage.prototype[Bun.inspect.custom] = function (depth: number, options) {
    if (depth < 0) return `AsyncLocalStorage { ${Bun.inspect((this as any).__id__, options)} }`;
    return `AsyncLocalStorage { [${options.stylize("debug id", "special")}]: ${Bun.inspect(
      (this as any).__id__,
      options,
    )} }`;
  };
}

class AsyncResource {
  #snapshot;
  #asyncId;
  #triggerAsyncId;
  #destroyed: { destroyed: boolean } | undefined;

  constructor(type, opts?) {
    validateString(type, "type");

    let triggerAsyncId =
      typeof opts === "number"
        ? opts
        : opts?.triggerAsyncId === undefined
          ? (asyncWrap.hooks?.getDefaultTriggerAsyncId() ?? asyncWrap.untrackedResource?.asyncId() ?? 0)
          : opts.triggerAsyncId;
    if (!Number.isSafeInteger(triggerAsyncId) || triggerAsyncId < -1) {
      throw $ERR_INVALID_ASYNC_ID("triggerAsyncId", triggerAsyncId);
    }
    if (!hasConstructorRun) constructorRunsForFirstTime();
    this.#snapshot = get();
    const asyncId = (this.#asyncId = newAsyncId());
    this.#triggerAsyncId = triggerAsyncId;

    const { hooks } = asyncWrap;
    if (hooks !== undefined) {
      if (hooks.initHooksExist()) {
        if (type.length === 0) throw $ERR_ASYNC_TYPE(type);
        hooks.emitInit(asyncId, type, triggerAsyncId, this);
      }
      if ((typeof opts === "number" || !opts?.requireManualDestroy) && hooks.destroyHooksExist()) {
        hooks.registerDestroyHook(this, asyncId, (this.#destroyed = { destroyed: false }));
      }
    }

    const activeDomain = domainHooks.active;
    if (activeDomain !== undefined) {
      const domain = activeDomain();
      if (domain != null) {
        Object.defineProperty(this, "domain", {
          __proto__: null,
          configurable: true,
          enumerable: false,
          value: domain,
          writable: true,
        });
      }
    }
  }

  asyncId() {
    return this.#asyncId;
  }

  triggerAsyncId() {
    return this.#triggerAsyncId;
  }

  emitDestroy() {
    if (this.#destroyed !== undefined) this.#destroyed.destroyed = true;
    asyncWrap.hooks?.emitDestroy(this.#asyncId);
    return this;
  }

  runInAsyncScope<R>(fn: (...args: any[]) => R, thisArg?: unknown, ...args: unknown[]): R {
    const isTracked = asyncWrap.hooks !== undefined;
    const outer = asyncWrap.untrackedResource;
    if (isTracked) asyncWrap.hooks!.emitBefore(this.#asyncId, this.#triggerAsyncId, this);
    else asyncWrap.untrackedResource = this;
    var prev = get();
    set(this.#snapshot);
    try {
      return fn.$apply(thisArg, args);
    } finally {
      set(prev);
      asyncWrap.untrackedResource = outer;
      const { hooks } = asyncWrap;
      if (hooks !== undefined && hooks.hasAsyncIdStack()) {
        hooks.emitAfter(this.#asyncId);
        if (!isTracked && outer !== undefined) hooks.pushAsyncContext(outer.asyncId(), outer.triggerAsyncId(), outer);
      }
    }
  }

  bind(fn, thisArg) {
    validateFunction(fn, "fn");
    // Object lists a member from when it is first read, and a call of this method has always read this one.
    const { defineProperties: _ObjectDefineProperties } = Object;
    if (thisArg !== undefined) {
      const bound = this.runInAsyncScope.bind(this, fn, thisArg);
      return Object.defineProperty(bound, "length", {
        __proto__: null,
        configurable: true,
        enumerable: false,
        value: fn.length,
        writable: false,
      });
    }
    const resource = this;
    const bound = function (this: unknown, ...args) {
      return resource.runInAsyncScope(fn, this, ...args);
    };
    // A function whose only parameter is a rest parameter is created with the length 0 and these attributes.
    const length = fn.length;
    if (sameValue(length, 0)) return bound;
    return Object.defineProperty(bound, "length", {
      __proto__: null,
      configurable: true,
      enumerable: false,
      value: length,
      writable: false,
    });
  }

  static bind(fn, type, thisArg) {
    type = type || fn.name;
    return new AsyncResource(type || "bound-anonymous-fn").bind(fn, thisArg);
  }
}

function trackedHooks() {
  const hooks = require("internal/async_hooks");
  hooks.activate();
  return hooks;
}

interface HookCallbacks {
  init?(asyncId: number, type: string, triggerAsyncId: number, resource: object): void;
  before?(asyncId: number): void;
  after?(asyncId: number): void;
  destroy?(asyncId: number): void;
  promiseResolve?(asyncId: number): void;
  trackPromises?: boolean;
}

function countHook(hook: AsyncHook, hook_fields: number[], sign: number) {
  const { symbols, constants } = asyncWrap.hooks!;
  const { kInit, kBefore, kAfter, kDestroy, kTotals, kPromiseResolve } = constants;
  hook_fields[kTotals] = hook_fields[kInit] += sign * +!!hook[symbols.init_symbol];
  hook_fields[kTotals] += hook_fields[kBefore] += sign * +!!hook[symbols.before_symbol];
  hook_fields[kTotals] += hook_fields[kAfter] += sign * +!!hook[symbols.after_symbol];
  hook_fields[kTotals] += hook_fields[kDestroy] += sign * +!!hook[symbols.destroy_symbol];
  hook_fields[kTotals] += hook_fields[kPromiseResolve] += sign * +!!hook[symbols.promise_resolve_symbol];
}

function indexOfHook(hooks_array: object[], hook: AsyncHook) {
  for (let i = 0; i < hooks_array.length; i++) {
    if (hooks_array[i] === hook) return i;
  }
  return -1;
}

class AsyncHook {
  constructor({ init, before, after, destroy, promiseResolve, trackPromises }: HookCallbacks) {
    if (init !== undefined && typeof init !== "function") throw $ERR_ASYNC_CALLBACK("hook.init");
    if (before !== undefined && typeof before !== "function") throw $ERR_ASYNC_CALLBACK("hook.before");
    if (after !== undefined && typeof after !== "function") throw $ERR_ASYNC_CALLBACK("hook.after");
    if (destroy !== undefined && typeof destroy !== "function") throw $ERR_ASYNC_CALLBACK("hook.destroy");
    if (promiseResolve !== undefined && typeof promiseResolve !== "function")
      throw $ERR_ASYNC_CALLBACK("hook.promiseResolve");
    if (trackPromises !== undefined) validateBoolean(trackPromises, "trackPromises");
    if (trackPromises === false && promiseResolve) {
      throw $ERR_INVALID_ARG_VALUE("trackPromises", trackPromises, "must not be false when promiseResolve is enabled");
    }

    const { symbols, kNoPromiseHook } = trackedHooks();
    this[symbols.init_symbol] = init;
    this[symbols.before_symbol] = before;
    this[symbols.after_symbol] = after;
    this[symbols.destroy_symbol] = destroy;
    this[symbols.promise_resolve_symbol] = promiseResolve;
    this[kNoPromiseHook] = trackPromises === false;
  }

  enable() {
    const { 0: hooks_array, 1: hook_fields } = asyncWrap.hooks!.getHookArrays();
    if (indexOfHook(hooks_array, this) !== -1) return this;
    countHook(this, hook_fields, 1);
    $arrayPush(hooks_array, this);
    if (!this[asyncWrap.hooks!.kNoPromiseHook]) asyncWrap.hooks!.updatePromiseHookMode();
    return this;
  }

  disable() {
    const { 0: hooks_array, 1: hook_fields } = asyncWrap.hooks!.getHookArrays();
    const index = indexOfHook(hooks_array, this);
    if (index === -1) return this;
    const { kTotals } = asyncWrap.hooks!.constants;
    const prev_kTotals = hook_fields[kTotals];
    countHook(this, hook_fields, -1);
    for (let i = index + 1; i < hooks_array.length; i++) hooks_array[i - 1] = hooks_array[i];
    hooks_array.length--;
    if (prev_kTotals > 0 && hook_fields[kTotals] === 0) asyncWrap.hooks!.disableHooks();
    return this;
  }
}

function createHook(fns: HookCallbacks) {
  return new AsyncHook(fns);
}

function executionAsyncId(): number {
  return (asyncWrap.hooks ?? trackedHooks()).executionAsyncId();
}

function triggerAsyncId(): number {
  return (asyncWrap.hooks ?? trackedHooks()).triggerAsyncId();
}

function executionAsyncResource(): object {
  return (asyncWrap.hooks ?? trackedHooks()).executionAsyncResource() as object;
}

const asyncWrapProviders = Object.freeze({
  __proto__: null,
  NONE: 0,
  DIRHANDLE: 1,
  DNSCHANNEL: 2,
  ELDHISTOGRAM: 3,
  FILEHANDLE: 4,
  FILEHANDLECLOSEREQ: 5,
  BLOBREADER: 6,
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
  LOCKS: 19,
  DTLS_ENDPOINT: 20,
  DTLS_SESSION: 21,
  JSSTREAM: 22,
  MESSAGEPORT: 23,
  PIPECONNECTWRAP: 24,
  PIPESERVERWRAP: 25,
  PIPEWRAP: 26,
  PROCESSWRAP: 27,
  PROMISE: 28,
  QUERYWRAP: 29,
  QUIC_ENDPOINT: 30,
  QUIC_LOGSTREAM: 31,
  QUIC_SESSION: 32,
  QUIC_STREAM: 33,
  QUIC_UDP: 34,
  SHUTDOWNWRAP: 35,
  SIGNALWRAP: 36,
  STATWATCHER: 37,
  STREAMPIPE: 38,
  TCPCONNECTWRAP: 39,
  TCPSERVERWRAP: 40,
  TCPWRAP: 41,
  TTYWRAP: 42,
  UDPSENDWRAP: 43,
  UDPWRAP: 44,
  SIGINTWATCHDOG: 45,
  WORKER: 46,
  WORKERCPUPROFILE: 47,
  WORKERCPUUSAGE: 48,
  WORKERHEAPPROFILE: 49,
  WORKERHEAPSNAPSHOT: 50,
  WORKERHEAPSTATISTICS: 51,
  WRITEWRAP: 52,
  ZLIB: 53,
  CHECKPRIMEREQUEST: 54,
  PBKDF2REQUEST: 55,
  KEYPAIRGENREQUEST: 56,
  KEYGENREQUEST: 57,
  KEYEXPORTREQUEST: 58,
  ARGON2REQUEST: 59,
  CIPHERREQUEST: 60,
  DERIVEBITSREQUEST: 61,
  HASHREQUEST: 62,
  RANDOMBYTESREQUEST: 63,
  RANDOMPRIMEREQUEST: 64,
  SCRYPTREQUEST: 65,
  SIGNREQUEST: 66,
  TLSWRAP: 67,
  VERIFYREQUEST: 68,
});

export type { Frame };

export default {
  AsyncLocalStorage,
  createHook,
  executionAsyncId,
  triggerAsyncId,
  executionAsyncResource,
  asyncWrapProviders,
  AsyncResource,
};
