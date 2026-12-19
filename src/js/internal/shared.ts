const ObjectFreeze = Object.freeze;

class NotImplementedError extends Error {
  code: string;
  constructor(feature: string, issue?: number, extra?: string) {
    super(
      feature +
        " is not yet implemented in Bun." +
        (issue ? " Track the status & thumbs up the issue: https://github.com/oven-sh/bun/issues/" + issue : "") +
        (extra ? ". " + extra : ""),
    );
    this.name = "NotImplementedError";
    this.code = "ERR_NOT_IMPLEMENTED";

    // in the definition so that it isn't bundled unless used
    hideFromStack(NotImplementedError);
  }
  get ["constructor"]() {
    return Error;
  }
}

function throwNotImplemented(feature: string, issue?: number, extra?: string): never {
  // in the definition so that it isn't bundled unless used
  hideFromStack(throwNotImplemented);

  throw new NotImplementedError(feature, issue, extra);
}

function hideFromStack(...fns: Function[]) {
  for (const fn of fns) {
    Object.defineProperty(fn, "name", {
      __proto__: null,
      value: "::bunternal::",
    });
  }
}

class ExceptionWithHostPort extends Error {
  errno: number;
  syscall: string;
  port?: number;
  address: string;

  constructor(err: number, syscall: string, address: string, port?: number, additional?: string) {
    // TODO(joyeecheung): We have to use the type-checked
    // getSystemErrorName(err) to guard against invalid arguments from users.
    // This can be replaced with [ code ] = errmap.get(err) when this method
    // is no longer exposed to user land.
    let code;
    let details = "";
    if (!IS_COMPILED_AHEAD_OF_TIME && (err as any)?.code === "ERR_ACCESS_DENIED") {
      code = "ERR_ACCESS_DENIED";
      details = ` ${(err as any).message}`;
    } else {
      code = require("node:util").getSystemErrorName(err);
      if (port && port > 0) {
        details = ` ${address}:${port}`;
      } else if (address) {
        details = ` ${address}`;
      }
      if (additional) {
        details += ` - Local (${additional})`;
      }
    }

    super(`${syscall} ${code}${details}`);

    this.errno = err;
    this.code = code;
    this.syscall = syscall;
    this.address = address;
    if (port) {
      this.port = port;
    }
  }
  get ["constructor"]() {
    return Error;
  }
}

class NodeAggregateError extends AggregateError {
  constructor(errors: Error[], message?: string) {
    super(new (require("internal/primordials").SafeArrayIterator)(errors), message);
    this.code = errors[0]?.code;
  }
  get ["constructor"]() {
    return AggregateError;
  }
}

class ConnResetException extends Error {
  constructor(msg: string, options?: ErrorOptions) {
    super(msg, options);
    this.code = "ECONNRESET";
  }
  get ["constructor"]() {
    return Error;
  }
}

class ErrnoException extends Error {
  errno: number;
  syscall: string;

  // `util._errnoException` hands a program's arguments straight to this constructor.
  constructor(err: number, syscall: string, original?: unknown) {
    const code = require("node:util").getSystemErrorName(err);
    const message = original ? `${syscall} ${code} ${original}` : `${syscall} ${code}`;

    super(message);

    this.errno = err;
    this.code = code;
    this.syscall = syscall;
  }
  get ["constructor"]() {
    return Error;
  }
}

function once<This, Arguments extends any[], Result>(
  callback: ((this: This, ...args: Arguments) => Result) | undefined,
  { preserveReturnValue = false }: { preserveReturnValue?: boolean } = kEmptyObject,
) {
  let called = false;
  let returnValue: Result | undefined;
  return function (this: This, ...args: Arguments): Result | undefined {
    if (called) return returnValue;
    called = true;
    const fn = callback!;
    // Drop the reference so the wrapper cannot keep the callback's
    // closure (and everything it captured) alive once it has run.
    callback = undefined;
    const result = fn.$apply(this, args);
    returnValue = preserveReturnValue ? result : undefined;
    return result;
  };
}

const kEmptyObject = ObjectFreeze({ __proto__: null } as any);

/** Set in every descriptor of node:vfs. Those of the system are small numbers. */
const VFS_FD_MASK = 0x40000000;

const ObjectPrototype = Object.prototype;
const ObjectHasOwn = Object.hasOwn;
/** `options[name]` as native code reads it. */
function readOption(options: any, name: string): any {
  const value = options?.[name];
  return value !== undefined && value === ObjectPrototype[name] && !ObjectHasOwn(options, name) ? undefined : value;
}

// process.send() options marking cluster-internal traffic; the flag is a private name so user code cannot set it.
const kInternalSendOptions: any = { __proto__: null };
$putByIdDirectPrivate(kInternalSendOptions, "internal", true);
ObjectFreeze(kInternalSendOptions);

// Node invokes fs callbacks via InternalMakeCallback, so a throw becomes uncaughtException
// (not unhandledRejection); Bun runs them from a promise reaction so we reroute the throw.
// https://github.com/nodejs/node/blob/main/src/api/callback.cc
const reportUncaughtException: (error: unknown) => void = $newCppFunction(
  "BunProcess.cpp",
  "jsFunctionReportUncaughtException",
  1,
);

// Wrap a node-style callback so a throw inside it takes the uncaught path. The
// callback keeps its place in the event loop; only the throw is rerouted. The
// arity switch avoids materializing `arguments` for the shapes fs uses.
function guardCallback(callback: (...args: any[]) => unknown) {
  return function guarded(a?: unknown, b?: unknown, c?: unknown) {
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
          return callback.$apply(undefined, arguments);
      }
    } catch (e) {
      reportUncaughtException(e);
    }
  };
}

const nodeModulesRE = /[\\/]node_modules[\\/]/;
const ErrorCaptureStackTrace = Error.captureStackTrace;
function returnStackFrames(_err: unknown, frames: unknown[]) {
  return frames;
}

// Port of node's IsInsideNodeModules: first real user frame inside node_modules?
// Guarded so a tampered Error.* never escapes to callers like url.parse.
// https://github.com/nodejs/node/blob/main/src/node_util.cc
function isInsideNodeModules(frameLimit: number = 10): boolean {
  let prevLimit: unknown, prevPrepare: unknown;
  let frames: { getFileName(): string | null; isNative(): boolean }[] | undefined;
  try {
    prevLimit = Error.stackTraceLimit;
    prevPrepare = Error.prepareStackTrace;
    Error.stackTraceLimit = frameLimit;
    Error.prepareStackTrace = returnStackFrames;
    const target: { stack?: unknown } = {};
    ErrorCaptureStackTrace(target, isInsideNodeModules);
    frames = target.stack as typeof frames;
  } catch {
  } finally {
    try {
      Error.stackTraceLimit = prevLimit as typeof Error.stackTraceLimit;
      Error.prepareStackTrace = prevPrepare as typeof Error.prepareStackTrace;
    } catch {}
  }
  if (!$isJSArray(frames)) return false;
  try {
    for (const frame of frames) {
      const filename = frame.getFileName();
      if (
        !filename ||
        frame.isNative() ||
        filename.startsWith("node:") ||
        filename.startsWith("internal:") ||
        filename === "native"
      ) {
        continue;
      }
      return nodeModulesRE.test(filename);
    }
  } catch {}
  return false;
}

// Marks an addEventListener() options object so that dispatch still invokes the
// listener after an unrelated listener called event.stopImmediatePropagation().
// `$kResistStopPropagation` is a private symbol the native EventTarget reads, so
// only these internal modules can reach it.
function resistStopPropagation<T extends object>(options: T): T & AddEventListenerOptions {
  (options as AddEventListenerOptions).$kResistStopPropagation = true;
  return options;
}

// `options` with some members replaced. A spread would drop its inherited and non-enumerable members.
function withMembers<T extends object, M extends object>(options: T, members: M): Omit<T, keyof M> & M {
  const result = { __proto__: options, ...members };
  // The getters of a Request, or of a class with private fields, throw for any receiver but `options`.
  for (let object = options; object && object !== $Object.prototype; object = $Object.$getPrototypeOf(object)) {
    const keys = $Object.$getOwnPropertyNames(object);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if ($Object.$getOwnPropertyDescriptor(result, key)) continue;
      const descriptor = $Object.$getOwnPropertyDescriptor(object, key);
      if (descriptor && $getByIdDirect(descriptor, "get")) {
        $Object.$defineProperty(result, key, { __proto__: null, get: () => options[key] } as PropertyDescriptor);
      }
    }
  }
  return result as unknown as Omit<T, keyof M> & M;
}

function getLazy<T>(initializer: () => T) {
  let value: T;
  let initialized = false;
  return function () {
    if (initialized) return value;
    value = initializer();
    initialized = true;
    return value;
  };
}

// ─── Node-style performance-entry observation ────────────────────────────────
// For entry types the native (WebCore) PerformanceObserver does not implement
// ('net', 'dns', ...). Mirrors lib/internal/perf/observe.js: producers check
// hasObserver() before doing any work, startPerf() stashes a context on the
// producing object, and stopPerf() builds a plain entry and dispatches it to
// the registered observers on a fresh tick.
// https://github.com/nodejs/node/blob/v25.2.1/lib/internal/perf/observe.js

// The first five are at their NODE_PERFORMANCE_ENTRY_TYPE_* index.
const kObserverCountIndex = { __proto__: null, gc: 0, http: 1, http2: 2, net: 3, dns: 4, quic: 5, function: 6 };
const observerCounts = new Uint32Array(7);
const kObservers = new Set<NodeEntryObserver>();

/** Entry types routed through this JS-side registry instead of the native observer. */
const kNodeEntryTypes = new Set(["net", "dns", "http", "http2", "function", "quic", "gc"]);

function hasObserver(type: string) {
  return observerCounts[kObserverCountIndex[type]] > 0;
}

/**
 * Hand a finished entry to every registered observer. Used by callers that
 * construct the entry themselves (e.g. perf_hooks timerify) instead of the
 * startPerf/stopPerf pair.
 */
function enqueueNodeEntry(entry: PerformanceNodeEntry) {
  for (const observer of kObservers) {
    observer.bufferEntry(entry);
  }
}

// Node's PerformanceNodeEntry — the shape used by every JS-side entry type
// ('function', 'net', 'dns', 'http'). Lives here (not in perf_hooks.ts) so
// stopPerf can construct it without a circular require. The prototype chain
// is linked to PerformanceEntry by perf_hooks.ts at load time using its
// captured global (every construction is gated behind hasObserver(), which
// is only true after perf_hooks has loaded).
class PerformanceNodeEntry {
  name: string;
  entryType: string;
  startTime: number;
  duration: number;
  detail: unknown;

  constructor(name: string, entryType: string, startTime: number, duration: number, detail: unknown) {
    this.name = name;
    this.entryType = entryType;
    this.startTime = startTime;
    this.duration = duration;
    this.detail = detail;
  }

  toJSON() {
    return {
      name: this.name,
      entryType: this.entryType,
      startTime: this.startTime,
      duration: this.duration,
      detail: this.detail,
    };
  }
}

interface PerformanceContext {
  type: string;
  name: string;
  detail?: object;
  startTime?: number;
}

function startPerf(target: object, key: symbol, context: PerformanceContext) {
  context.startTime = performance.now();
  target[key] = context;
}

function stopPerf(target: object, key: symbol, context?: { detail?: object }) {
  const ctx: (PerformanceContext & { startTime: number }) | undefined = target[key];
  if (!ctx) {
    return;
  }
  target[key] = undefined;
  const startTime = ctx.startTime;
  // Node.js merges the detail recorded at startPerf() with the detail
  // passed to stopPerf() (e.g. http entries carry both req and res).
  const detail =
    ctx.detail !== undefined || context?.detail !== undefined ? { ...ctx.detail, ...context?.detail } : undefined;
  enqueueNodeEntry(new PerformanceNodeEntry(ctx.name, ctx.type, startTime, performance.now() - startTime, detail));
}

/**
 * One registered observer of node-only entry types. The PerformanceObserver
 * wrapper in node:perf_hooks owns one of these when it observes such a type.
 */
const isFrameOfStoppedModuleGraph: (frame: unknown) => boolean = $newCppFunction(
  "ModuleGraph.cpp",
  "jsFunctionIsFrameOfStoppedModuleGraph",
  1,
);
/** Whether the script that is running is a disposed `Bun.ModuleGraph`'s (what it had queued still runs). */
function isStoppedModuleGraphRunning() {
  return isFrameOfStoppedModuleGraph(require("internal/async_context_frame").current());
}

class NodeEntryObserver {
  callback: (list: ReturnType<typeof makeNodeEntryList>, owner: unknown) => void;
  owner: unknown;
  types = new Set<string>();
  buffer: PerformanceNodeEntry[] = [];
  scheduled = false;
  // The frame of the Bun.ModuleGraph the observer was made in, if any. Entries are delivered in
  // that graph's context (or the host's), not the one of whatever produced the entry: set from a
  // graph that is then disposed, the immediate would be cancelled with `scheduled` left true, and
  // this observer would never be called again. An observer made in a graph goes with it: see
  // bufferEntry.
  frame: unknown;

  constructor(callback: NodeEntryObserver["callback"], owner: unknown) {
    this.callback = callback;
    this.owner = owner;
    this.frame = require("internal/async_context_frame").currentGraphFrame();
  }

  observe(types: Iterable<string>) {
    for (const type of this.types) {
      observerCounts[kObserverCountIndex[type]]--;
    }
    this.types = new Set(types);
    for (const type of this.types) {
      observerCounts[kObserverCountIndex[type]]++;
    }
    kObservers.add(this);
  }

  disconnect() {
    for (const type of this.types) {
      observerCounts[kObserverCountIndex[type]]--;
    }
    this.types.clear();
    this.buffer = [];
    kObservers.delete(this);
  }

  bufferEntry(entry: PerformanceNodeEntry) {
    if (!this.types.has(entry.entryType)) {
      return;
    }
    // Its graph was disposed: nothing of it runs again, so it would buffer for ever (and keep
    // the entry type produced for nobody).
    if (isFrameOfStoppedModuleGraph(this.frame)) {
      this.disconnect();
      return;
    }
    this.buffer.push(entry);
    if (!this.scheduled) {
      this.scheduled = true;
      const deliver = () => {
        this.scheduled = false;
        const entries = this.buffer;
        if (entries.length === 0) {
          return;
        }
        this.buffer = [];
        this.callback.$call(undefined, makeNodeEntryList(entries), this.owner);
      };
      const AsyncContextFrame = require("internal/async_context_frame");
      if (this.frame === undefined && AsyncContextFrame.currentGraph() === undefined) setImmediate(deliver);
      else AsyncContextFrame.run(this.frame, setImmediate, undefined, deliver);
    }
  }
}

function makeNodeEntryList(entries: PerformanceNodeEntry[]) {
  // Node's PerformanceObserverEntryList hands entries out in chronological
  // (startTime) order and getEntriesByName takes an optional type filter.
  const sorted = entries.slice().sort((a, b) => a.startTime - b.startTime);
  return {
    getEntries() {
      return sorted.slice();
    },
    getEntriesByType(type: unknown) {
      return sorted.filter(entry => entry.entryType === type);
    },
    getEntriesByName(name: unknown, type?: unknown) {
      return sorted.filter(entry => entry.name === name && (type === undefined || entry.entryType === type));
    },
  };
}

/** What a built-in module publishes to. node:diagnostics_channel keeps it up to date, so the module does not have to load it. */
class BuiltinChannel {
  hasSubscribers = false;
  channel: { publish(message: unknown): void; withStoreScope(message: unknown): Disposable } | undefined = undefined;

  publish(message: unknown) {
    this.channel?.publish(message);
  }
}

const builtinChannels: {
  byName: Map<string | symbol, BuiltinChannel>;
  link: ((name: string) => void) | undefined;
} = { byName: new $Map(), link: undefined };

function builtinChannel(name: string) {
  let channel = builtinChannels.byName.$get(name);
  if (channel === undefined) {
    builtinChannels.byName.$set(name, (channel = new BuiltinChannel()));
    builtinChannels.link?.(name);
  }
  return channel;
}

// Node's ERR_INTERNAL_ASSERTION constructor appends this automatically; bun's
// $ERR_INTERNAL_ASSERTION takes the full message, so call sites share it here.
const kInternalAssertionSuffix =
  "\nThis is caused by either a bug in Node.js or incorrect usage of Node.js internals.\n" +
  "Please open an issue with this stack trace at https://github.com/nodejs/node/issues\n";

const kHandle = Symbol("kHandle");
const kClusterOwner = Symbol("kClusterOwner");
const kCapture = Symbol("kCapture");
const kShapeMode = Symbol("shapeMode");
const kCustomPromisifyArgsSymbol = Symbol("customPromisifyArgs");

// Filled by the module that writes the functions. What lies in a public prototype object when another module loads may be a program's patch.
const originals: {
  eventEmitter:
    | (Pick<
        $Node.EventEmitter,
        "emit" | "addListener" | "once" | "removeListener" | "removeAllListeners" | "listenerCount"
      > & { storeEmitWithRejectionCapture(emitter: $Node.EventEmitter): void })
    | undefined;
} = { eventEmitter: undefined };

// `hooks` is internal/async_hooks from when it tracks resources. Until then `untrackedResource` is the AsyncResource whose scope runs.
const asyncWrap: {
  hooks: $BunModules["internal/async_hooks"] | undefined;
  untrackedResource: { asyncId(): number; triggerAsyncId(): number } | undefined;
} = { hooks: undefined, untrackedResource: undefined };

// node:domain fills these: `bindEmitter` takes each emitter before its construction, `emit` the events of an emitter
// whose own `emit` hides the one of the prototype, `active` answers an AsyncResource, and `makeCallback` takes what
// Node calls with MakeCallback() and no async context.
const domainHooks: {
  bindEmitter: ((emitter: object) => void) | undefined;
  emit: ((emit: Function, emitter: object, args: ArrayLike<unknown>) => boolean) | undefined;
  active: (() => $Node.Domain | null | undefined) | undefined;
  makeCallback: ((target: object, method: Function, ...args: unknown[]) => unknown) | undefined;
} = { bindEmitter: undefined, emit: undefined, active: undefined, makeCallback: undefined };

let emittedExperimentalWarnings: Set<string> | undefined;
function emitExperimentalWarning(feature: string) {
  emittedExperimentalWarnings ??= new Set();
  if (emittedExperimentalWarnings.$has(feature)) return;
  emittedExperimentalWarnings.$add(feature);
  process.emitWarning(`${feature} is an experimental feature and might change at any time`, "ExperimentalWarning");
}

/** What node:child_process looks up on each call, as Node does in `internal/child_process`. */
const childProcessInternals: { releaseHTTPParser?: (socket: object) => void; spawnSync?: (options: object) => any } =
  {};

// Filled by internal/v8/coverage, which only a run that collects coverage loads.
const v8Coverage: { take?(): void; stop?(): void } = { __proto__: null } as {};

// For what a compiled program holds without node:util, and calls only where it has it.
const loaded = { __proto__: null } as unknown as {
  inspect: (value: unknown, options?: object) => string;
  Script?: { prototype: object };
  onScript?: (Script: { prototype: object }) => void;
  /** As it was when node:util loaded. */
  NODE_DEBUG?: string;
  /** The original. Set by the first read of `fs.WriteStream`, so that other compiled programs leave it out. */
  fsWrite?: unknown;
  /** Set by the file streams. Not a property of the stream, which can be a Proxy. */
  refusesBatch?(stream: object): boolean;
  /** Set by node:http2, whose streams can be `closed` with all of their data still to be read. */
  isReadAfterClose?(stream: object): boolean;
};

/** A thread has one CPU profiler. */
const cpuProfiler = { __proto__: null, isUsedByNodeV8: false };

/** A worker has something to do to node:fs, and many a worker never loads it. */
const fsModule = { __proto__: null } as { isLoaded?: boolean; onLoad?(fs: $BunModules["node:fs"]): void };

export default {
  cpuProfiler,
  fsModule,
  v8Coverage,
  loaded,
  emitExperimentalWarning,
  childProcessInternals,
  isStoppedModuleGraphRunning,
  kInternalAssertionSuffix,
  throwNotImplemented,
  hideFromStack,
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
  observerCounts,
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
  kCustomPromisifyArgsSymbol,
  kEmptyObject,
  VFS_FD_MASK,
  readOption,
  kInternalSendOptions,

  originals,
  domainHooks,
  asyncWrap,
} as const;
