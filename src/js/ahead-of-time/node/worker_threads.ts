// What the compiler reads in place of src/js/node/worker_threads.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 17abf5bba51aebbd94904cb97903e9c271c43c88cbfa26ac42b3a0f13203e5e3.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

declare const self: EventTarget & {
  onmessage: ((this: typeof globalThis, ev: MessageEvent) => unknown) | null;
  onmessageerror: ((this: typeof globalThis, ev: MessageEvent) => unknown) | null;
};
type WebWorker = globalThis.Worker;

const EventEmitter = require("node:events");
const { SafeMap } = require("internal/primordials");
const { throwNotImplemented, warnNotImplementedOnce, builtinChannel } = require("internal/shared");
const {
  validateString,
  validateObject,
  validateInteger,
  validateNumber,
  validateBoolean,
} = require("internal/validators");

// node's name handling (lib/internal/worker.js): truthy → validateString + trim,
// falsy (undefined/null/0/"") → default "". So {name: 0|null} is silently ignored.
function normalizeWorkerName(rawName: string | null | undefined) {
  if (rawName) {
    validateString(rawName, "options.name");
    return rawName.trim();
  }
  return "";
}

const { isAbsolute: pathIsAbsolute } = require("node:path");

// node's filename validation for non-eval workers: absolute or "./"/"../"-relative
// paths and file: URL objects; bare specifiers and string URLs are rejected.
function validateWorkerFilename(filename) {
  if (typeof filename !== "string") {
    const { isURL, toPathIfFileURL } = require("internal/url");
    if (isURL(filename)) {
      if (filename.protocol === "data:") return `${filename}`;
      // throws ERR_INVALID_URL_SCHEME (TypeError) for non-file: URLs
      return toPathIfFileURL(filename);
    }
    // Not a string or URL: defer to the native Worker constructor, which
    // throws the canonical ERR_INVALID_ARG_TYPE with the exact node message.
    return filename;
  }
  if (pathIsAbsolute(filename) || /^\.\.?[\\/]/.test(filename)) {
    return filename;
  }
  let message =
    "The worker script or module filename must be an absolute path or a relative path starting with './' or '../'.";
  if (filename.startsWith("file://")) {
    message += " Wrap file:// URLs with `new URL`.";
  }
  if (filename.startsWith("data:text/javascript")) {
    message += " Wrap data: URLs with `new URL`.";
  }
  message += ` Received "${filename}"`;
  throw $ERR_WORKER_PATH(message);
}

const SHARE_ENV = Symbol.for("nodejs.worker_threads.SHARE_ENV");

const isMainThread = Bun.isMainThread;
const {
  0: _workerData,
  1: _threadId,
  2: _receiveMessageOnPort,
  3: environmentData,
  4: _threadName,
  5: _isMessagePortActive,
  6: _markAsUntransferable,
  7: _isMarkedAsUntransferable,
  8: _markAsUncloneable,
  9: _setEntryEvaluatedHook,
  10: _isNodeWorker,
  11: _setParentPort,
  12: _setStdioPorts,
  // The intrinsic web constructors, captured natively so user code replacing the
  // globals (e.g. happy-dom's registrator) before this module loads cannot break
  // worker_threads (#40268).
  13: _MessagePort,
  14: MessageChannel,
  15: BroadcastChannel,
} = $bindgen("Worker.bind.ts", "binding") as [
  unknown,
  number,
  (port: unknown) => unknown,
  Map<unknown, unknown>,
  string,
  (port: unknown) => boolean,
  (value: unknown) => void,
  (value: unknown) => boolean,
  (value: unknown) => void,
  (hook: () => void) => void,
  boolean,
  (port: MessagePort) => void,
  (ports: object) => void,
  typeof globalThis.MessagePort,
  typeof globalThis.MessageChannel,
  typeof globalThis.BroadcastChannel,
];

// The Worker constructor secretly takes an extra parameter to provide the node:worker_threads instance.
type WebWorkerConstructor = new (filename: string | URL, options: object, nodeWorker: Worker) => WebWorker;

interface NodeWorkerOptions {
  argv?: unknown[];
  env?: Record<string, string | undefined> | typeof SHARE_ENV;
  eval?: boolean;
  execArgv?: string[];
  name?: string | null;
  resourceLimits?: Record<string, number>;
  stdin?: boolean;
  stdout?: boolean;
  stderr?: boolean;
  trackUnmanagedFds?: boolean;
  transferList?: unknown[];
  workerData?: unknown;
  /** For the native constructor: what `env: SHARE_ENV` becomes. */
  shareEnv?: boolean;
  // What `packJSTransferables` leaves on the options it answers.
  [kRestoreJSTransferables]?: () => void;
  [kFinalizeJSTransferables]?: () => void;
}

// Used to ensure that Blobs created to hold the source code for `eval: true` Workers get cleaned up
// after their Worker exits
let urlRevokeRegistry: FinalizationRegistry<string> | undefined = undefined;

type Listener = (...args: any[]) => unknown;
type EventListener = (event: any) => unknown;

function injectFakeEmitter(Class: { prototype: EventTarget }) {
  // Per-instance registry mapping each event to (user listener -> wrapper), so
  // listenerCount/eventNames/removeAllListeners work over EventTarget's opaque
  // internal map and off() can find the wrapper a given listener registered.
  // SafeMap: its prototype is a frozen, null-proto snapshot of Map.prototype, so
  // .get/.set/.size/.values()/iteration all bypass a user-replaced Map.prototype.
  // (It has no @get/@set private names, so the $-intrinsics don't apply to it.)
  // Keyed by a module-local symbol, not a WeakMap — WeakMap has neither defence.
  const kListenerRegistry = Symbol("listenerRegistry");
  type Registry = Map<string, Map<Listener, EventListener>>;
  type Target = EventTarget & {
    [kListenerRegistry]?: Registry;
    [kMaxListeners]?: number;
    /** Throws: the native function requires a listener. */
    removeEventListener(type: string): void;
  };
  function registryFor(target: Target, create: boolean): Registry | undefined {
    let map = target[kListenerRegistry];
    if (!map && create) target[kListenerRegistry] = map = new SafeMap();
    return map;
  }

  function messageEventHandler(event: MessageEvent) {
    return event.data;
  }

  function errorEventHandler(event: ErrorEvent) {
    return event.error;
  }

  function customEventHandler(event: { detail: unknown }) {
    return event.detail;
  }

  function wrapped<E>(run: (event: E) => unknown, listener: Listener): EventListener {
    return function (event: E) {
      return listener(run(event));
    };
  }

  function functionForEventType(event: string, listener: Listener) {
    switch (event) {
      case "error":
      case "messageerror": {
        return wrapped(errorEventHandler, listener);
      }

      case "message": {
        return wrapped(messageEventHandler, listener);
      }

      default: {
        return wrapped(customEventHandler, listener);
      }
    }
  }

  function EventClass(eventName: string) {
    if (eventName === "error" || eventName === "messageerror") {
      return ErrorEvent;
    }

    return MessageEvent;
  }

  // EventTarget dedupes on (type, callback), so in node the FIRST registration of
  // a listener wins outright -- including its once-ness -- and later adds of the
  // same function are no-ops. Keying wrappers per listener reproduces that.
  function register(
    target: Target,
    event: string,
    listener: Listener,
    wrapper: EventListener,
    options: AddEventListenerOptions | undefined,
  ) {
    const map = registryFor(target, true)!;
    let byListener = map.get(event);
    if (!byListener) map.set(event, (byListener = new SafeMap()));
    if (byListener.has(listener)) return false;
    target.addEventListener(event, wrapper, options);
    byListener.set(listener, wrapper);
    return true;
  }

  function on(this: Target, event: string, listener: Listener) {
    register(this, event, listener, functionForEventType(event, listener), undefined);
    return this;
  }

  function off(this: Target, event: string, listener?: Listener) {
    if (listener) {
      const byListener = registryFor(this, false)?.get(event);
      const wrapper = byListener?.get(listener) ?? listener;
      this.removeEventListener(event, wrapper);
      byListener?.delete(listener);
    } else {
      this.removeEventListener(event);
    }
    return this;
  }

  function once(this: Target, event: string, listener: Listener) {
    const wrapper = functionForEventType(event, listener);
    const target = this;
    // EventTarget drops a {once:true} listener natively, without telling the
    // registry — so purge it here or listenerCount()/eventNames() keep counting
    // a listener that already fired.
    function onceWrapper(ev: unknown) {
      registryFor(target, false)?.get(event)?.delete(listener);
      return wrapper(ev);
    }
    register(this, event, listener, onceWrapper, { once: true });
    return this;
  }

  function emit(this: Target, event: string, ...args: any[]) {
    switch (event) {
      case "error":
      case "messageerror":
      case "message":
        this.dispatchEvent(new (EventClass(event))(event, ...args));
        break;
      default:
        // Non-standard events surface as CustomEvent (detail = first arg) to
        // addEventListener and as the raw argument to .on(), matching node.
        this.dispatchEvent(new CustomEvent(event, { detail: args[0] }));
        break;
    }
    return this;
  }

  const kMaxListeners = Symbol("kMaxListeners");
  function setMaxListeners(this: Target, n: number) {
    this[kMaxListeners] = n;
    return this;
  }
  function getMaxListeners(this: Target) {
    return this[kMaxListeners] ?? 10;
  }
  function listenerCount(this: Target, type: string) {
    return registryFor(this, false)?.get(type)?.size ?? 0;
  }
  function eventNames(this: Target) {
    const map = registryFor(this, false);
    if (!map) return [];
    const out: string[] = [];
    for (const [k, v] of map) if (v.size > 0) out.push(k);
    return out;
  }
  function removeAllListeners(this: Target, type?: string) {
    const map = registryFor(this, false);
    if (!map) return this;
    const removeType = (t: string) => {
      const byListener = map.get(t);
      if (byListener) {
        for (const w of byListener.values()) this.removeEventListener(t, w);
        map.delete(t);
      }
    };
    if (arguments.length === 0) {
      // removeType only deletes `t`, and a Map iterator tolerates deleting the
      // entry it just yielded — so no snapshot copy is needed here.
      for (const t of map.keys()) removeType(t);
    } else {
      removeType(type!);
    }
    return this;
  }

  // node inherits these from NodeEventTarget.prototype (a curated subset of
  // EventEmitter, not EventEmitter itself); use an intermediate prototype so
  // Object.getOwnPropertyNames(MessagePort.prototype) matches node.
  const proto = Class.prototype;
  const inherited = Object.create(Object.getPrototypeOf(proto));
  const emitterMethods: [string, Function][] = [
    ["on", on],
    ["off", off],
    ["once", once],
    ["emit", emit],
    ["addListener", on],
    ["removeListener", off],
    ["listenerCount", listenerCount],
    ["eventNames", eventNames],
    ["removeAllListeners", removeAllListeners],
    ["setMaxListeners", setMaxListeners],
    ["getMaxListeners", getMaxListeners],
  ];
  for (const [methodName, value] of emitterMethods) {
    Object.defineProperty(inherited, methodName, { value, writable: true, enumerable: false, configurable: true });
  }
  Object.setPrototypeOf(proto, inherited);
}

injectFakeEmitter(_MessagePort);

const MessagePort = _MessagePort;

// node's close(cb) registers cb as a one-time "close" listener before the native close.
// closedMessagePorts lets moveMessagePortToContext report ERR_CLOSED_MESSAGE_PORT.
const closedMessagePorts = new WeakSet();
const nativeMessagePortClose = MessagePort.prototype.close;
Object.defineProperty(MessagePort.prototype, "close", {
  value: function close(this: MessagePort, cb?: () => void) {
    if (USES_THREADS) require("internal/threads").refuseOtherThreads(this, "A MessagePort", "Call close() there");
    closedMessagePorts.add(this);
    // node's mechanism is literally `this.once('close', cb)`, so cb interleaves
    // with other close listeners in registration order. The close event fires at
    // task-queue timing (before setImmediate) rather than node's close-callbacks
    // phase (after) — a known Bun divergence that would need a native fix.
    if (typeof cb === "function") this.once("close", cb);
    return nativeMessagePortClose.$call(this);
  },
  writable: true,
  enumerable: true,
  configurable: true,
});

// node-style util.inspect output for MessagePort (shows whether the channel is
// still active). Symbol-keyed so it does not appear in getOwnPropertyNames.
const kInspectCustom = Symbol.for("nodejs.util.inspect.custom");
Object.defineProperty(MessagePort.prototype, kInspectCustom, {
  value: function (this: MessagePort, _depth: unknown, _options: unknown) {
    return `MessagePort [EventTarget] { active: ${_isMessagePortActive(this)}, refed: ${this.hasRef()} }`;
  },
  writable: true,
  enumerable: false,
  configurable: true,
});

let resourceLimits = {};

const BUN_WORKER_STDIO_KEY = "@@bunWorkerThreadsStdio";
const BUN_WORKER_MESSAGING_KEY = "@@bunWorkerThreadsMessaging";
// The worker's `parentPort`: port2 of a channel whose port1 is the parent
// Worker's public port (node's kPublicPort). Rides inside workerData like the
// stdio and control ports.
const BUN_WORKER_PARENT_PORT_KEY = "@@bunWorkerThreadsParentPort";

const { makePortReadable, makePortWritable } = require("internal/worker/stdio");

// The parent always sends stdout and stderr ports; stdin only for { stdin: true }.
// With the ports registered on the global, process.stdin/stdout/stderr's native
// lazy getters build the port-backed streams (never the fd-backed ones a plain
// thread would get); read them here so they exist before user code, as in node.
function setupWorkerStdio(stdio) {
  _setStdioPorts(stdio);
  const stdoutStream = process.stdout;
  const stderrStream = process.stderr;
  // node always replaces a worker's process.stdin: port-backed when { stdin: true },
  // otherwise an immediately-EOF'd stream — never the process-wide fd 0, which
  // would race the main thread (and hang on a TTY).
  void process.stdin;
  // node routes console.log through process.stdout/stderr; Bun's global console
  // writes the fd directly, so rebind it to the port-backed streams.
  const { Console } = require("node:console");
  (globalThis as unknown as { console: unknown }).console = new Console(stdoutStream, stderrStream);
}

// Emulation of Node's JSTransferable protocol (kTransfer/kTransferList/kDeserialize) for
// objects like FileHandle that are not natively transferable in Bun. On send, each such
// object in the transferList is replaced inside workerData by a serializable marker object;
// on receive, markers are swapped back for reconstructed instances.
// A plain string key on purpose: Symbols don't survive structured clone, and
// Bun has no native HostObject hook, so the marker must ride along inside the
// cloned graph (including Map/Set entries). This is in-band signaling: a user
// object that fabricates the key in workerData will deserialize on the worker
// side where node would deliver it unchanged. That's accepted - it is not a
// privilege boundary (worker threads share the parent's fd table anyway).
const kJSTransferableMarker = "__bunNodeWorkerJSTransferable";

function isJSTransferableMarker(value: object): boolean {
  return (
    typeof (value as Record<string, unknown>)[kJSTransferableMarker] === "string" &&
    Object.prototype.hasOwnProperty.$call(value, kJSTransferableMarker)
  );
}

function deserializeJSTransferable(marker: Record<string, any>): unknown {
  const deserializeInfo = marker[kJSTransferableMarker];
  switch (deserializeInfo) {
    case "internal/fs/promises:FileHandle": {
      const { FileHandle, kDeserialize } = require("node:fs").promises.$data;
      const handle = new FileHandle(-1);
      handle[kDeserialize](marker.data);
      return handle;
    }
    default:
      return marker;
  }
}

function unpackJSTransferables(value: unknown, memo?: Map<object, unknown>): unknown {
  if (value === null || typeof value !== "object") return value;
  memo ??= new Map();
  // The memo both breaks cycles (containers map to themselves) and preserves
  // reference identity for markers: structured clone keeps a marker shared
  // between graph positions as one object, so the same marker must
  // deserialize to the same instance (one FileHandle per transferred fd,
  // like node's host-object back-references).
  const cached = memo.get(value);
  if (cached !== undefined) return cached;
  if (isJSTransferableMarker(value)) {
    const instance = deserializeJSTransferable(value as Record<string, any>);
    memo.set(value, instance);
    return instance;
  }
  memo.set(value, value);
  if ($isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      // skip holes so sparse arrays stay sparse, like structured clone
      if (i in value) value[i] = unpackJSTransferables(value[i], memo);
    }
    return value;
  }
  // Structured clone walks Map/Set entries (keys included), so markers can
  // arrive inside them; rebuild the entries with deserialized instances.
  if (value instanceof Map) {
    const entries: Array<[unknown, unknown]> = [];
    for (const { 0: k, 1: v } of value) {
      entries.push([unpackJSTransferables(k, memo), unpackJSTransferables(v, memo)]);
    }
    value.clear();
    for (const { 0: k, 1: v } of entries) value.set(k, v);
    return value;
  }
  if (value instanceof Set) {
    const items: unknown[] = [];
    for (const v of value) items.push(unpackJSTransferables(v, memo));
    value.clear();
    for (const v of items) value.add(v);
    return value;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) {
    for (const key of Object.keys(value)) {
      (value as Record<string, unknown>)[key] = unpackJSTransferables((value as Record<string, unknown>)[key], memo);
    }
  }
  return value;
}

const kRestoreJSTransferables = Symbol("kRestoreJSTransferables");
const kFinalizeJSTransferables = Symbol("kFinalizeJSTransferables");

function packJSTransferables(options: NodeWorkerOptions): NodeWorkerOptions {
  const transferList = options?.transferList;
  if (!transferList || !$isArray(transferList) || transferList.length === 0) return options;
  // Avoid loading node:fs for transfer lists that only contain native transferables.
  let hasCandidate = false;
  for (const item of transferList) {
    if (
      item !== null &&
      typeof item === "object" &&
      !(item instanceof ArrayBuffer) &&
      !(item instanceof _MessagePort) &&
      !$isTypedArrayView(item)
    ) {
      hasCandidate = true;
      break;
    }
  }
  if (!hasCandidate) return options;

  const { kTransfer, kTransferList, kDeserialize } = require("node:fs").promises.$data;
  let replacements: Map<object, object> | undefined;
  const nativeTransferList: unknown[] = [];
  // kTransfer() neuters the handle (extracts the bare fd); if anything later
  // in the pack/construct sequence throws, restore the already-neutered
  // handles so their fds aren't orphaned.
  const neutered: Array<[item: any, data: unknown]> = [];
  function restoreNeutered() {
    for (const { 0: item, 1: data } of neutered) {
      try {
        item[kDeserialize](data);
      } catch {
        // best effort - the handle may have been closed concurrently
      }
    }
  }
  try {
    for (const item of transferList) {
      if (item !== null && typeof item === "object" && typeof item[kTransfer] === "function") {
        if (replacements?.has(item)) {
          // node (and the HTML spec) reject duplicate transferList entries;
          // without this the second kTransfer() would read the already
          // neutered fd (-1) and clobber the real marker.
          throw new DOMException(
            `Transfer list contains duplicate ${item.constructor?.name ?? "entry"}`,
            "DataCloneError",
          );
        }
        const extraTransfers = item[kTransferList]?.();
        // May throw DataCloneError (e.g. FileHandle in use); propagate synchronously like Node.
        const { data, deserializeInfo } = item[kTransfer]();
        neutered.push([item, data]);
        (replacements ??= new Map()).set(item, {
          [kJSTransferableMarker]: deserializeInfo,
          data,
        });
        if ($isArray(extraTransfers)) nativeTransferList.push(...extraTransfers);
      } else {
        nativeTransferList.push(item);
      }
    }
  } catch (e) {
    restoreNeutered();
    throw e;
  }
  if (!replacements) return options;

  const seen = new Map<object, unknown>();
  const usedMarkers = new Set<object>();
  function replace(value: unknown): unknown {
    if (value === null || typeof value !== "object") return value;
    const replacement = replacements!.get(value);
    if (replacement !== undefined) {
      usedMarkers.add(value);
      return replacement;
    }
    const cached = seen.get(value);
    if (cached !== undefined) return cached;
    if ($isArray(value)) {
      const out = new Array(value.length);
      seen.set(value, out);
      // skip holes so sparse arrays stay sparse, like structured clone
      for (let i = 0; i < value.length; i++) {
        if (i in value) out[i] = replace(value[i]);
      }
      return out;
    }
    // Mirror structured clone: Map/Set entries (keys included) participate
    // in the graph, so a transferred handle inside them must become its
    // marker rather than being orphaned.
    if (value instanceof Map) {
      const out = new Map();
      seen.set(value, out);
      for (const { 0: k, 1: v } of value) out.set(replace(k), replace(v));
      return out;
    }
    if (value instanceof Set) {
      const out = new Set();
      seen.set(value, out);
      for (const v of value) out.add(replace(v));
      return out;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {};
      seen.set(value, out);
      for (const key of Object.keys(value)) out[key] = replace((value as Record<string, unknown>)[key]);
      return out;
    }
    return value;
  }
  // replace() reads property getters and Proxy traps (Object.keys,
  // Object.getPrototypeOf, value[key]), and the options spread reads
  // getters on the user's options object — any of which can throw after
  // handles are already neutered. Roll back here too so a throwing
  // workerData graph doesn't orphan the fds it transferred.
  let packed;
  try {
    packed = {
      ...options,
      workerData: replace(options.workerData),
      transferList: nativeTransferList,
    };
  } catch (e) {
    restoreNeutered();
    throw e;
  }
  packed[kRestoreJSTransferables] = restoreNeutered;
  // A handle in transferList but never referenced from workerData is still
  // detached from this thread (fd === -1, like node), but no marker will
  // deserialize it on the worker side - close the orphaned fd instead of
  // leaking it (node's worker-side instance is reclaimed by GC). This runs
  // only after WebWorker construction succeeds: if construction throws, the
  // rollback above must still find the fd open to restore the handle (node
  // leaves the handle fully usable in that case).
  packed[kFinalizeJSTransferables] = function finalizeJSTransferables() {
    for (const { 0: item, 1: data } of neutered) {
      if (!usedMarkers.has(item) && typeof (data as any)?.fd === "number" && (data as any).fd >= 0) {
        try {
          require("node:fs").closeSync((data as any).fd);
        } catch {
          // already closed
        }
      }
    }
  };
  return packed;
}

let workerData: any = unpackJSTransferables(_workerData);
let threadId = _threadId;
// node: main-thread and unspecified-worker name are both "" (trimmed).
const threadName = isMainThread ? "" : (_threadName ?? "");
// Set below from the transferred port for node workers; a raw `new Worker()`
// (web) that loads this module has no parent port pair, so it keeps the
// global-scope facade.
let parentPort: MessagePort | null = null;
// postMessageToThread (Node 22+): the Worker ctor always smuggles a control
// MessagePort to the worker by wrapping workerData; unwrap it here.
const messaging = require("internal/worker/messaging");
messaging.initThreadInfo(threadId, isMainThread, MessageChannel);
// Captured stdio + the messaging control port ride inside workerData (wrapped;
// ports transferred). Unwrap and bind the worker's stdio / messaging hub.
// Gate on _isNodeWorker so a raw `new globalThis.Worker` that loads this module
// does NOT have process.stdio rebound / workerData unwrapped by a fabricated key.
if (
  !isMainThread &&
  _isNodeWorker &&
  workerData &&
  typeof workerData === "object" &&
  (BUN_WORKER_STDIO_KEY in workerData ||
    BUN_WORKER_MESSAGING_KEY in workerData ||
    BUN_WORKER_PARENT_PORT_KEY in workerData)
) {
  const stdioPorts = workerData[BUN_WORKER_STDIO_KEY];
  const controlPort = workerData[BUN_WORKER_MESSAGING_KEY];
  const transferredParentPort: MessagePort | undefined = workerData[BUN_WORKER_PARENT_PORT_KEY];
  workerData = workerData.data;
  if (stdioPorts) setupWorkerStdio(stdioPorts);
  if (controlPort) messaging.setupMainThreadPort(controlPort, _setEntryEvaluatedHook);
  // A real MessagePort entangled with the parent Worker's public port: adding a
  // 'message' listener starts it and keeps this thread alive; close()/unref()/
  // removing the listeners let the thread exit — node's parentPort lifecycle.
  if (transferredParentPort) {
    parentPort = transferredParentPort;
    // node auto-starts parentPort, but delivery waits until the entry module has
    // evaluated (registering it natively is how start() knows to defer). What the
    // parent posts goes to the listeners of parentPort. Only without one does it go
    // to `self.onmessage` and the listeners of the global scope, which node lacks:
    // libraries take that for a web worker's. The port arrives without a loop ref,
    // so an unlistened parentPort does not by itself keep the thread alive (a
    // 'message' listener refs it, as in node).
    _setParentPort(parentPort);
    parentPort.start();
  }
}
if (!isMainThread && parentPort === null) parentPort = fakeParentPort();
function receiveMessageOnPort(port: MessagePort) {
  // Native returns node's shape directly: `undefined` when empty, else `{ message }`.
  return _receiveMessageOnPort(port);
}

// TODO: parent port emulation is not complete
function fakeParentPort() {
  const fake = Object.create(MessagePort.prototype);
  Object.defineProperty(fake, "onmessage", {
    get() {
      return self.onmessage;
    },
    set(value) {
      self.onmessage = value;
    },
  });

  Object.defineProperty(fake, "onmessageerror", {
    get() {
      return self.onmessageerror;
    },
    set(value) {
      self.onmessageerror = value;
    },
  });

  const postMessage = $bindgen("Worker.bind.ts", "postMessageToParent");
  Object.defineProperty(fake, "postMessage", {
    value(...args: [any, any]) {
      return postMessage.$apply(null, args);
    },
  });

  Object.defineProperty(fake, "close", {
    value() {},
  });

  Object.defineProperty(fake, "start", {
    value() {},
  });

  Object.defineProperty(fake, "unref", {
    value() {},
  });

  Object.defineProperty(fake, "ref", {
    value() {},
  });

  Object.defineProperty(fake, "hasRef", {
    value() {
      return false;
    },
  });

  Object.defineProperty(fake, "setEncoding", {
    value() {},
  });

  Object.defineProperty(fake, "addEventListener", {
    value: self.addEventListener.bind(self),
  });

  Object.defineProperty(fake, "removeEventListener", {
    value: self.removeEventListener.bind(self),
  });

  Object.defineProperty(fake, "removeListener", {
    value: self.removeEventListener.bind(self),
    enumerable: false,
  });

  Object.defineProperty(fake, "addListener", {
    value: self.addEventListener.bind(self),
    enumerable: false,
  });

  return fake;
}

// In a node:worker_threads worker, several process operations are unsupported.
// Gate on _isNodeWorker so a raw `new globalThis.Worker` that transitively loads
// this module does NOT have process.abort/chdir/setuid replaced.
if (!isMainThread && _isNodeWorker) {
  applyWorkerProcessOverrides();
}
function applyWorkerProcessOverrides() {
  const proc: any = process;
  // node defaults debugPort to 9229 in workers (still settable). Per-object property:
  // the static accessor's setter writes a process-global shared across threads.
  try {
    Object.defineProperty(proc, "debugPort", { value: 9229, writable: true, configurable: true, enumerable: true });
  } catch {}
  // process.umask(setMask) is unsupported in workers; the getter still works.
  const realUmask: (this: unknown, mask?: number) => number = proc.umask;
  function umask(mask?: unknown) {
    if (mask === undefined) return realUmask.$call(proc);
    throw $ERR_WORKER_UNSUPPORTED_OPERATION("Setting process.umask() is not supported in workers");
  }
  proc.umask = umask;
  // Disabled, throwing stubs (each carries `.disabled === true`, like node).
  // Each name is spelled where it is defined: the ahead-of-time compiler locks the members of `process` that no code is seen to write, and under a name out of a list it sees a write to all of them.
  function disabled(name: string) {
    const stub: any = function () {
      throw $ERR_WORKER_UNSUPPORTED_OPERATION(`process.${name}() is not supported in workers`);
    };
    stub.disabled = true;
    return { configurable: true, writable: true, enumerable: true, value: stub };
  }
  Object.defineProperty(proc, "abort", disabled("abort"));
  Object.defineProperty(proc, "chdir", disabled("chdir"));
  if (process.platform !== "win32") {
    Object.defineProperty(proc, "setuid", disabled("setuid"));
    Object.defineProperty(proc, "seteuid", disabled("seteuid"));
    Object.defineProperty(proc, "setgid", disabled("setgid"));
    Object.defineProperty(proc, "setegid", disabled("setegid"));
    Object.defineProperty(proc, "setgroups", disabled("setgroups"));
    Object.defineProperty(proc, "initgroups", disabled("initgroups"));
  }
  // node only disables send/disconnect/channel/connected in workers that inherited an
  // IPC channel (NODE_CHANNEL_FD); otherwise they stay absent so `if (process.send)` works.
  if (process.env.NODE_CHANNEL_FD) {
    Object.defineProperty(proc, "send", disabled("send"));
    Object.defineProperty(proc, "disconnect", disabled("disconnect"));
    // IPC accessors throw on access only in a worker that inherited an IPC channel.
    function throwing(name: string) {
      return {
        configurable: true,
        enumerable: false,
        get() {
          throw $ERR_WORKER_UNSUPPORTED_OPERATION(`process.${name} is not supported in workers`);
        },
      };
    }
    Object.defineProperty(proc, "channel", throwing("channel"));
    Object.defineProperty(proc, "connected", throwing("connected"));
  }
}

function getEnvironmentData(key: unknown): unknown {
  return environmentData.get(key);
}

function setEnvironmentData(key: unknown, value: unknown): void {
  if (value === undefined) {
    environmentData.delete(key);
  } else {
    environmentData.set(key, value);
  }
}

// The markers are DontEnum JSC private names set natively (node uses v8 Privates), so
// they are invisible to and unforgeable from user code, and marking cannot be undone.
// Primitives (including null) are a documented no-op, handled on the native side.
function markAsUntransferable(obj) {
  _markAsUntransferable(obj);
}

function isMarkedAsUntransferable(obj) {
  return _isMarkedAsUntransferable(obj);
}

function markAsUncloneable(obj) {
  _markAsUncloneable(obj);
}

function moveMessagePortToContext(port, _context) {
  if (port instanceof MessagePort) {
    if (closedMessagePorts.has(port)) {
      throw $ERR_CLOSED_MESSAGE_PORT("Cannot send data on closed MessagePort");
    }
  } else {
    throw $ERR_INVALID_ARG_TYPE("port", "MessagePort", port);
  }
  throwNotImplemented("worker_threads.moveMessagePortToContext");
}

const workerThreadsChannel = builtinChannel("worker_threads");

const checkWorker = USES_THREADS
  ? (it: object, instead = "Make the call there") =>
      require("internal/threads").refuseOtherThreads(it, "A Worker", instead)
  : (undefined as never);

// The first listener for "message" refs the port, and the last one unrefs it when it has been removed already.
const WorkerEmitter: typeof EventEmitter = USES_THREADS
  ? (class WorkerEmitter extends EventEmitter {
      on(name: any, listener: any) {
        if (name === "message") checkWorker(this);
        return super.on(name, listener);
      }
      addListener(name: any, listener: any) {
        if (name === "message") checkWorker(this);
        return super.addListener(name, listener);
      }
      prependListener(name: any, listener: any) {
        if (name === "message") checkWorker(this);
        return super.prependListener(name, listener);
      }
      off(name: any, listener: any) {
        if (name === "message") checkWorker(this);
        return super.off(name, listener);
      }
      removeListener(name: any, listener: any) {
        if (name === "message") checkWorker(this);
        return super.removeListener(name, listener);
      }
      removeAllListeners(name?: any) {
        if (name === "message" || arguments.length === 0) checkWorker(this);
        return arguments.length === 0 ? super.removeAllListeners() : super.removeAllListeners(name);
      }
    } as typeof EventEmitter)
  : (undefined as never);

class Worker extends (USES_THREADS ? WorkerEmitter : EventEmitter) {
  #worker: WebWorker;
  #performance;
  #name: string;
  #exited = false;
  #stdinPort: MessagePort | undefined;
  #stdoutPort: MessagePort | undefined;
  // node's kPublicPort: parent end of the parentPort channel.
  #publicPort!: MessagePort;
  #stderrPort: MessagePort | undefined;
  #stdin: ReturnType<typeof makePortWritable> | undefined;
  #stdout: ReturnType<typeof makePortReadable> | undefined;
  #stderr: ReturnType<typeof makePortReadable> | undefined;

  // this is used by terminate();
  // either is the exit code if exited, a promise resolving to the exit code, or undefined if we haven't sent .terminate() yet
  #onExitPromise: Promise<number> | number | undefined = undefined;
  // Resolves that promise. #onClose calls it, so a terminate() from a listener that #onClose itself calls is answered too.
  #resolveOnExit: ((exitCode: number) => void) | undefined = undefined;
  #urlToRevoke = "";
  // threadId captured for cleaning up the messaging control port on close.
  #messagingThreadId: number | undefined = undefined;

  constructor(filename: string, options: NodeWorkerOptions = {}) {
    super();
    if (USES_THREADS) (this as any).$owningThread = require("internal/threads").becomeOwner();

    // The `= {}` default only covers undefined; normalize null too so the
    // option accesses below don't throw on `new Worker(file, null)`.
    options ??= {};

    this.#name = normalizeWorkerName(options.name);

    const builtinsGeneratorHatesEval = "ev" + "a" + "l"[0];
    if (options[builtinsGeneratorHatesEval]) {
      // node requires the source to be a string when eval is set, rather than
      // letting Blob coerce a URL/object to a confusing SyntaxError later.
      if (typeof filename !== "string")
        throw $ERR_INVALID_ARG_VALUE(
          "options.eval",
          options[builtinsGeneratorHatesEval],
          "must be false when 'filename' is not a string",
        );
      // eval: the source becomes a blob: URL the worker imports as its entry point.
      // The URL must outlive the worker: revoked on constructor failure (catch below),
      // on exit (#onClose), and via urlRevokeRegistry as a GC safety net.
      const blob = new Blob([filename], { type: "" });
      this.#urlToRevoke = filename = URL.createObjectURL(blob);
    } else {
      // node validates the worker path when not running eval'd code (eval:false
      // is equivalent to omitting eval).
      filename = validateWorkerFilename(filename);
    }

    let portToMain;
    try {
      // Neuter transferred FileHandles only AFTER name/filename validation so a
      // validation throw above leaves them intact (matching node, which validates
      // before processing the transferList). Past this point every throw goes
      // through the catch below, which calls kRestoreJSTransferables — and revokes
      // the eval blob URL when packJSTransferables itself throws (duplicate
      // transferList entry or a busy FileHandle's kTransfer()).
      options = packJSTransferables(options);

      // Captured stdio: one control MessageChannel per requested stream; the parent keeps
      // one end, the other rides in workerData and the worker rebinds its stdio to it.
      const stdioForWorker: any = {};
      const stdioTransfer: any[] = [];
      if (options.stdin) {
        const channel = new MessageChannel();
        this.#stdinPort = channel.port1;
        stdioForWorker.stdin = channel.port2;
        stdioTransfer.push(channel.port2);
      }
      // worker.stdout/stderr are always Readables fed by the worker; without capture
      // they auto-pipe to the parent's stdio so output still surfaces.
      const stdoutAutoPipe = !options.stdout;
      const stderrAutoPipe = !options.stderr;
      {
        const channel = new MessageChannel();
        this.#stdoutPort = channel.port1;
        stdioForWorker.stdout = channel.port2;
        stdioTransfer.push(channel.port2);
      }
      {
        const channel = new MessageChannel();
        this.#stderrPort = channel.port1;
        stdioForWorker.stderr = channel.port2;
        stdioTransfer.push(channel.port2);
      }
      // Control channel for postMessageToThread; wrap workerData so the control and
      // stdio ports ride along transferred.
      const channel = messaging.createMessagingChannel();
      portToMain = channel.portToMain;
      const portToWorker = channel.portToWorker;
      // Public port pair (node's kPublicPort / parentPort): worker.postMessage()
      // and 'message'/'messageerror' travel over it, so parentPort inside the
      // worker is a real MessagePort with node's close/ref/unref semantics.
      const publicChannel = new MessageChannel();
      this.#publicPort = publicChannel.port1;
      const parentPortForWorker = publicChannel.port2;
      const workerDataWrapper: any = {
        // The hub's ports are the main thread's: postMessageToThread() does not reach the Worker of a Thread.
        [BUN_WORKER_MESSAGING_KEY]:
          USES_THREADS && require("internal/threads").onSpawnedThread() ? undefined : portToWorker,
        [BUN_WORKER_PARENT_PORT_KEY]: parentPortForWorker,
        data: options.workerData,
      };
      // stdout/stderr always create channels (stdin only when requested), so the
      // worker always receives a stdio control object.
      workerDataWrapper[BUN_WORKER_STDIO_KEY] = stdioForWorker;
      options = {
        ...options,
        // Pass the parent's already-normalized/validated name so the worker can
        // use it verbatim (native cannot distinguish omitted from explicit "").
        name: this.#name,
        workerData: workerDataWrapper,
        transferList: options.transferList
          ? [...options.transferList, portToWorker, parentPortForWorker, ...stdioTransfer]
          : [portToWorker, parentPortForWorker, ...stdioTransfer],
      };

      // env: SHARE_ENV becomes a native boolean flag so it passes native option
      // validation and the native side skips the env snapshot and shares the store.
      if ((options as any).env === SHARE_ENV) {
        options = { ...options, env: undefined, shareEnv: true } as NodeWorkerOptions;
      } else if ((options as any).shareEnv !== undefined) {
        // shareEnv is internal — only `env: SHARE_ENV` may enable it. Strip a
        // user-supplied value so it can't trigger env sharing on its own.
        options = { ...options, shareEnv: undefined } as NodeWorkerOptions;
      }
      // Also the intrinsic constructor. Read here, so that importing this module is not starting a worker.
      const WebWorker = $bindgen("Worker.bind.ts", "nodeWorkerConstructor") as WebWorkerConstructor;
      this.#worker = new WebWorker(filename, options as Bun.WorkerOptions, this);
      // Create the readables eagerly so the worker's writev is ack'd even when
      // worker.stdout/stderr is never touched; only captured streams ref their
      // port on first read (node's kIncrementsPortRef).
      this.#stdout = makePortReadable(this.#stdoutPort, !stdoutAutoPipe, _receiveMessageOnPort);
      this.#stderr = makePortReadable(this.#stderrPort, !stderrAutoPipe, _receiveMessageOnPort);
      // 'data' instead of pipe(): pipe() adds an error listener on the shared
      // process.stdout per worker, tripping MaxListenersExceededWarning.
      if (stdoutAutoPipe) this.#stdout.on("data", chunk => process.stdout.write(chunk));
      if (stderrAutoPipe) this.#stderr.on("data", chunk => process.stderr.write(chunk));
    } catch (e) {
      // Restore any transferList handles that were already neutered by
      // packJSTransferables, so their fds aren't orphaned.
      options[kRestoreJSTransferables]?.();
      if (this.#urlToRevoke) {
        URL.revokeObjectURL(this.#urlToRevoke);
      }
      throw e;
    }
    // threadId is only assigned once the WebWorker exists; register the hub-side
    // control port with the messaging hub now.
    if (!(USES_THREADS && require("internal/threads").onSpawnedThread())) {
      this.#messagingThreadId = this.#worker.threadId;
      messaging.registerMainThreadPort(this.#messagingThreadId, portToMain);
    }
    // The transfer is committed - release fds that were transferred but are
    // not referenced from workerData (nothing will deserialize them).
    options[kFinalizeJSTransferables]?.();
    // Tracing active (CLI flag or dynamic enable): record the Node-style
    // `[worker N] <name>` thread-name metadata event. No-op when tracing is
    // off — the agent module is a tiny one-time load.
    require("internal/trace_events").emitWorkerThreadName(options.name, this.#worker.threadId);
    this.#worker.addEventListener("close", this.#onClose.bind(this), { once: true });
    this.#worker.addEventListener("error", this.#onError.bind(this));
    this.#worker.addEventListener("open", this.#onOpen.bind(this), {
      once: true,
    });
    // Messages from parentPort.postMessage() arrive on the public port. Listening
    // starts the port. Node's setupPortReferencing: the port counts toward the
    // parent's liveness only while this Worker has 'message' listeners (and
    // ref()/unref() also touch it, together with the handle).
    this.#publicPort.addEventListener("message", this.#onMessage.bind(this));
    this.#publicPort.addEventListener("messageerror", this.#onMessageError.bind(this));
    this.#publicPort.unref();
    const publicPort = this.#publicPort;
    this.on("newListener", function (this: Worker, name) {
      if (name === "message" && this.listenerCount("message") === 0) publicPort.ref();
    });
    this.on("removeListener", function (this: Worker, name) {
      if (name === "message" && this.listenerCount("message") === 0) publicPort.unref();
    });
    // A worker may also use the Web Worker global `postMessage()` / `self.onmessage`
    // pair, which travels through the Worker object itself; surface those too.
    this.#worker.addEventListener("message", this.#onMessage.bind(this));
    this.#worker.addEventListener("messageerror", this.#onMessageError.bind(this));

    if (this.#urlToRevoke) {
      if (USES_THREADS && !urlRevokeRegistry) {
        const made = new FinalizationRegistry<string>(url => URL.revokeObjectURL(url));
        require("internal/threads").exclusively(() => (urlRevokeRegistry ??= made));
      }
      if (!urlRevokeRegistry) {
        urlRevokeRegistry = new FinalizationRegistry<string>(url => {
          URL.revokeObjectURL(url);
        });
      }
      urlRevokeRegistry.register(this.#worker, this.#urlToRevoke);
    }

    if (workerThreadsChannel.hasSubscribers) {
      workerThreadsChannel.publish({ worker: this });
    }
  }

  get threadId() {
    return this.#worker.threadId;
  }

  get threadName() {
    return this.#exited ? null : this.#name;
  }

  ref() {
    // node's ref()/unref() touch the handle and the public port; stdio ports'
    // ref state tracks in-flight I/O.
    this.#worker.ref();
    this.#publicPort.ref();
  }

  unref() {
    this.#worker.unref();
    this.#publicPort.unref();
  }

  get stdin() {
    if (this.#stdinPort === undefined) return null;
    if (this.#stdin === undefined) {
      this.#stdin = makePortWritable(this.#stdinPort);
      // If the worker already exited, destroy immediately so writes fail with
      // ERR_STREAM_DESTROYED instead of silently no-oping into a closed peer.
      if (this.#exited) this.#stdin.destroy();
    }
    return this.#stdin;
  }

  get stdout() {
    return this.#stdout ?? null;
  }

  get stderr() {
    return this.#stderr ?? null;
  }

  get performance() {
    if (USES_THREADS && !this.#performance) {
      const made = {
        eventLoopUtilization() {
          warnNotImplementedOnce("worker_threads.Worker.performance");
          return { idle: 0, active: 0, utilization: 0 };
        },
      };
      require("internal/threads").storeUnderLock(this, made, it => (this.#performance ??= it));
    }
    return (this.#performance ??= {
      eventLoopUtilization() {
        warnNotImplementedOnce("worker_threads.Worker.performance");
        return {
          idle: 0,
          active: 0,
          utilization: 0,
        };
      },
    });
  }

  terminate(callback?: (error: null, exitCode: number) => unknown) {
    if (USES_THREADS) checkWorker(this);
    const onExitPromise = this.#onExitPromise;
    if (typeof callback === "function") {
      process.emitWarning(
        "Passing a callback to worker.terminate() is deprecated. It returns a Promise instead.",
        "DeprecationWarning",
        "DEP0132",
      );
      // node: a one-time 'exit' listener, and nothing once the worker has exited.
      if (typeof onExitPromise !== "number") this.once("exit", (exitCode: number) => callback(null, exitCode));
    }

    // Not a truthy test: after exit #onExitPromise is the exit code, which can be 0;
    // falling through would wait on a 'close' event that never fires again.
    if (onExitPromise !== undefined) {
      // node: terminate() on an already-exited worker resolves with undefined;
      // an in-progress terminate (a promise) resolves with the exit code below.
      return $isPromise(onExitPromise) ? onExitPromise : Promise.$resolve(undefined);
    }

    const { resolve, promise } = Promise.withResolvers<number>();
    this.#worker.addEventListener(
      "close",
      (event: any) => {
        resolve(event.code);
      },
      { once: true },
    );
    this.#resolveOnExit = resolve;
    // Keep the event loop alive until termination completes so the returned
    // promise still resolves even if the worker was unref()'ed.
    this.#worker.ref();
    this.#worker.terminate();

    return (this.#onExitPromise = promise);
  }

  postMessage(...args: [any, any]) {
    if (USES_THREADS) checkWorker(this, "To reach it from other threads, use a BroadcastChannel");
    if (this.#exited) return;
    return this.#publicPort.postMessage.$apply(this.#publicPort, args);
  }

  getHeapSnapshot(options: unknown) {
    const stringPromise = this.#worker.getHeapSnapshot(options);
    return stringPromise.then(makeHeapSnapshotStream);
  }

  getHeapStatistics() {
    return this.#worker.getHeapStatistics();
  }

  startCpuProfile(options?: { sampleInterval?: number; maxBufferSize?: number }) {
    if (USES_THREADS) checkWorker(this);
    // node validates synchronously before starting; the underlying JSC sampler
    // ignores these knobs but the range checks must still match.
    if (options !== undefined && options !== null) {
      validateObject(options, "options");
      const { maxBufferSize, sampleInterval } = options;
      if (maxBufferSize !== undefined) validateInteger(maxBufferSize, "options.maxBufferSize", 1);
      if (sampleInterval !== undefined) validateNumber(sampleInterval, "options.sampleInterval");
    }
    // JSC has one thread-local sampler; cache stop() on the WORKER so overlapping
    // handles resolve to the same profile instead of empty JSON. Cleared on start
    // so a fresh non-overlapping run gets a fresh profile.
    this.#pendingCpuProfileStop = undefined;
    return this.#worker.startCpuProfileInternal().then(() => {
      return { stop: () => (this.#pendingCpuProfileStop ??= this.#worker.stopCpuProfileInternal()) };
    });
  }
  #pendingCpuProfileStop: Promise<string> | undefined;

  cpuUsage(prevValue?: { user: number; system: number }) {
    let prevUser = 0;
    let prevSystem = 0;
    if (prevValue) {
      validateObject(prevValue, "prevValue");
      ({ user: prevUser, system: prevSystem } = prevValue);
      validateNumber(prevUser, "prevValue.user");
      if (prevUser < 0 || !Number.isFinite(prevUser))
        throw $ERR_OUT_OF_RANGE("prevValue.user", ">= 0 and a finite number", prevUser);
      validateNumber(prevSystem, "prevValue.system");
      if (prevSystem < 0 || !Number.isFinite(prevSystem))
        throw $ERR_OUT_OF_RANGE("prevValue.system", ">= 0 and a finite number", prevSystem);
    }
    return this.#worker
      .cpuUsageInternal()
      .then((abs: { user: number; system: number }) =>
        prevValue ? { user: abs.user - prevUser, system: abs.system - prevSystem } : abs,
      );
  }

  startHeapProfile(options?: object) {
    if (options !== undefined && options !== null) {
      validateObject(options, "options");
      const {
        sampleInterval,
        stackDepth,
        forceGC,
        includeObjectsCollectedByMajorGC,
        includeObjectsCollectedByMinorGC,
      } = options as any;
      if (sampleInterval !== undefined) validateInteger(sampleInterval, "options.sampleInterval", 1);
      if (stackDepth !== undefined) validateInteger(stackDepth, "options.stackDepth", 0);
      if (forceGC !== undefined) validateBoolean(forceGC, "options.forceGC");
      if (includeObjectsCollectedByMajorGC !== undefined)
        validateBoolean(includeObjectsCollectedByMajorGC, "options.includeObjectsCollectedByMajorGC");
      if (includeObjectsCollectedByMinorGC !== undefined)
        validateBoolean(includeObjectsCollectedByMinorGC, "options.includeObjectsCollectedByMinorGC");
    }
    if (this.#exited) {
      return Promise.$reject($ERR_WORKER_NOT_RUNNING("Worker instance not running"));
    }
    // Bun has no allocation-sampling heap profiler; yield a valid but empty
    // v8 sampling-heap-profile so the handle/stop() shape matches node.
    const empty =
      '{"head":{"callFrame":{"functionName":"(root)","scriptId":"0","url":"","lineNumber":-1,"columnNumber":-1},"selfSize":0,"id":1,"children":[]},"samples":[]}';
    return Promise.$resolve({ stop: () => Promise.$resolve(empty) });
  }

  #onClose(e) {
    this.#exited = true;
    // Revoke the eval blob: URL now that the worker has exited; the
    // FinalizationRegistry remains only as a GC safety net.
    if (this.#urlToRevoke) {
      URL.revokeObjectURL(this.#urlToRevoke);
      this.#urlToRevoke = "";
    }
    if (this.#messagingThreadId !== undefined) {
      messaging.destroyMainThreadPort(this.#messagingThreadId);
      this.#messagingThreadId = undefined;
    }
    // The listeners of 'data' and 'message' are called from here. Whatever they do, the
    // rest follows, 'exit' is emitted and the promise of terminate() resolves.
    try {
      // End captured stdio readables when the worker exits, even if it was
      // terminated before its own streams finished.
      if (this.#stdout) {
        this.#stdout.endFromOwner!();
      }
      if (this.#stderr) {
        this.#stderr.endFromOwner!();
      }
    } finally {
      // Close the captured stdout/stderr control ports so worker.ref() can't pin the
      // parent loop after exit (mirrors #stdinPort below).
      this.#stdoutPort?.close();
      this.#stderrPort?.close();
      // Tear down the parent-side stdin Writable + port so post-exit writes fail
      // (ERR_STREAM_DESTROYED) instead of silently no-oping into a closed peer.
      if (this.#stdin) {
        this.#stdin.destroy();
      }
      this.#stdinPort?.close();
      // node delivers everything the worker posted before it exited ahead of
      // 'exit' (kOnExit drains the public port), then closes the port.
      try {
        let entry;
        while ((entry = _receiveMessageOnPort(this.#publicPort)) !== undefined) {
          this.emit("message", entry.message);
        }
      } finally {
        this.#publicPort.close();
        this.#onExitPromise = e.code;
        try {
          this.emit("exit", e.code);
        } finally {
          this.#resolveOnExit?.(e.code);
        }
      }
    }
  }

  #onError(event: ErrorEvent) {
    let error = event?.error;
    // if the thrown value serialized successfully, the message will be empty
    // if not the message is the actual error
    const message = event.message;
    if (message !== "") {
      error = new Error(message, { cause: event });
    }
    // Reshape the native 'Could not find the entry point "..."' error into node's
    // "Cannot find module '<path>'" (MODULE_NOT_FOUND).
    const errorMessage = error?.message;
    if (typeof errorMessage === "string") {
      const m = /Could not find the entry point "(.+?)"/.exec(errorMessage);
      if (m) {
        error = new Error(`Cannot find module '${m[1]}'`, { cause: error });
        (error as any).code = "MODULE_NOT_FOUND";
      }
    }
    this.emit("error", error);
  }

  #onMessage(event: Pick<MessageEvent, "data">) {
    // TODO: is this right?
    this.emit("message", event.data);
  }

  #onMessageError(event: Pick<MessageEvent, "data">) {
    // TODO: is this right?
    this.emit("messageerror", (event as any).error ?? event.data ?? event);
  }

  #onOpen() {
    this.emit("online");
  }

  async [Symbol.asyncDispose]() {
    await this.terminate();
  }
}

let _HeapSnapshotStream: (new (json: string) => $Node.Readable) | undefined;
function makeHeapSnapshotStream(json: string) {
  _HeapSnapshotStream ??= class HeapSnapshotStream extends require("internal/streams/readable") {
    #json: string | undefined;

    constructor(json: string) {
      super();
      this.#json = json;
    }

    _read() {
      if (this.#json !== undefined) {
        this.push(this.#json);
        this.push(null);
        this.#json = undefined;
      }
    }
  };
  return new _HeapSnapshotStream(json);
}

export default {
  Worker,
  workerData,
  parentPort,
  resourceLimits,
  isMainThread,
  // No bun thread is a node-internal (loader-hook) thread.
  isInternalThread: false,
  MessageChannel,
  BroadcastChannel,
  MessagePort,
  getEnvironmentData,
  setEnvironmentData,
  markAsUntransferable,
  markAsUncloneable,
  isMarkedAsUntransferable,
  moveMessagePortToContext,
  postMessageToThread: messaging.postMessageToThread,
  receiveMessageOnPort,
  SHARE_ENV,
  threadId,
  threadName,
};
