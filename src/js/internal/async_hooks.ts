// Port of node's lib/internal/async_hooks.js, with the parts of src/async_wrap.cc that it stands on.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/async_hooks.js
//
// Resources get ids from activate() on: the first createHook(), executionAsyncId(), triggerAsyncId() or executionAsyncResource().
// Until then `asyncWrap.hooks` is undefined, which is all that the other modules look at.
const asyncHooksTick = require("internal/async_hooks_tick");
const { asyncWrap, reportUncaughtException } = require("internal/shared");

const { newAsyncId, symbols } = asyncHooksTick;
const { async_id_symbol, trigger_async_id_symbol, owner_symbol } = symbols;

const setAsyncHooksSink = $newCppFunction("NodeAsyncHooks.cpp", "jsSetAsyncHooksSink", 1);
const watchCollectedResources = $newCppFunction("NodeAsyncHooks.cpp", "jsWatchCollectedResources", 1);
const enqueueMicrotask = $newCppFunction("NodeAsyncHooks.cpp", "jsEnqueueUntrackedMicrotask", 1);
const abortsOnUncaughtException = $newCppFunction("BunProcess.cpp", "jsFunctionAbortsOnUncaughtException", 0);
const setImmediate = $newCppFunction("node/NodeTimers.cpp", "functionSetImmediate", 1);

const ErrorCaptureStackTrace = Error.captureStackTrace;

const async_local_storage_context_symbol = Symbol("kAsyncLocalStorageContext");

const kInit = 0;
const kBefore = 1;
const kAfter = 2;
const kDestroy = 3;
const kPromiseResolve = 4;
const kTotals = 5;

const init_symbol = Symbol("init");
const before_symbol = Symbol("before");
const after_symbol = Symbol("after");
const destroy_symbol = Symbol("destroy");
const promise_resolve_symbol = Symbol("promiseResolve");
const kNoPromiseHook = Symbol("kNoPromiseHook");

type Hook = Record<symbol, any>;

const async_hook_fields: number[] = [0, 0, 0, 0, 0, 0];
const active_hooks: { array: Hook[]; call_depth: number; tmp_array: Hook[] | null; tmp_fields: number[] | null } = {
  array: [],
  call_depth: 0,
  tmp_array: null,
  tmp_fields: null,
};

let currentExecutionAsyncId = 0;
let currentTriggerAsyncId = 0;
let defaultTriggerAsyncId = -1;
let stackLength = 0;
const async_ids_stack: number[] = [];
const execution_async_resources: unknown[] = [];
const topLevelResource = {};

function executionAsyncId() {
  return currentExecutionAsyncId;
}

function triggerAsyncId() {
  return currentTriggerAsyncId;
}

function executionAsyncResource() {
  return stackLength === 0 ? topLevelResource : execution_async_resources[stackLength - 1];
}

function exitOrAbort() {
  if (abortsOnUncaughtException()) process.abort();
  process.exit(1);
}

function fatalError(e: any) {
  if (typeof e?.stack === "string") {
    (process as any)._rawDebug(e.stack);
  } else {
    const o: { message: string; stack?: string } = { message: require("internal/util/inspect").inspect(e) };
    ErrorCaptureStackTrace(o, fatalError);
    (process as any)._rawDebug(o.stack);
  }
  exitOrAbort();
}

function emitInitNative(
  asyncId: number,
  type: string,
  triggerAsyncId: number,
  resource: unknown,
  isPromiseHook: boolean,
) {
  active_hooks.call_depth += 1;
  try {
    for (var i = 0; i < active_hooks.array.length; i++) {
      const hook = active_hooks.array[i];
      if (isPromiseHook && hook[kNoPromiseHook]) continue;
      if (typeof hook[init_symbol] === "function") hook[init_symbol](asyncId, type, triggerAsyncId, resource);
    }
  } catch (e) {
    fatalError(e);
  } finally {
    active_hooks.call_depth -= 1;
  }

  if (active_hooks.call_depth === 0 && active_hooks.tmp_array !== null) {
    restoreActiveHooks();
  }
}

function emitHook(symbol: symbol, asyncId: number, isPromiseHook = false) {
  active_hooks.call_depth += 1;
  try {
    for (var i = 0; i < active_hooks.array.length; i++) {
      const hook = active_hooks.array[i];
      if (isPromiseHook && hook[kNoPromiseHook]) continue;
      if (typeof hook[symbol] === "function") hook[symbol](asyncId);
    }
  } catch (e) {
    fatalError(e);
  } finally {
    active_hooks.call_depth -= 1;
  }

  if (active_hooks.call_depth === 0 && active_hooks.tmp_array !== null) {
    restoreActiveHooks();
  }
}

// A hook that is enabled or disabled from a hook counts once the outermost emit has ended.
function getHookArrays(): [Hook[], number[]] {
  if (active_hooks.call_depth === 0) return [active_hooks.array, async_hook_fields];
  if (active_hooks.tmp_array === null) storeActiveHooks();
  return [active_hooks.tmp_array!, active_hooks.tmp_fields!];
}

function storeActiveHooks() {
  const { array } = active_hooks;
  const copy: Hook[] = [];
  for (let i = 0; i < array.length; i++) $arrayPush(copy, array[i]);
  active_hooks.tmp_array = copy;
  active_hooks.tmp_fields = [0, 0, 0, 0, 0, 0];
  copyHooks(active_hooks.tmp_fields, async_hook_fields);
}

function copyHooks(destination: number[], source: number[]) {
  destination[kInit] = source[kInit];
  destination[kBefore] = source[kBefore];
  destination[kAfter] = source[kAfter];
  destination[kDestroy] = source[kDestroy];
  destination[kPromiseResolve] = source[kPromiseResolve];
}

function restoreActiveHooks() {
  active_hooks.array = active_hooks.tmp_array!;
  copyHooks(async_hook_fields, active_hooks.tmp_fields!);
  active_hooks.tmp_array = null;
  active_hooks.tmp_fields = null;
}

function getOrSetAsyncId(object: any): number {
  return (object[async_id_symbol] ??= newAsyncId());
}

function getDefaultTriggerAsyncId() {
  return defaultTriggerAsyncId < 0 ? currentExecutionAsyncId : defaultTriggerAsyncId;
}

function clearDefaultTriggerAsyncId() {
  defaultTriggerAsyncId = -1;
}

function defaultTriggerAsyncIdScope(triggerAsyncId: number | undefined, block: Function, ...args: unknown[]) {
  if (triggerAsyncId === undefined) return (block as $AnyCallable).$apply(null, args);
  const oldDefaultTriggerAsyncId = defaultTriggerAsyncId;
  defaultTriggerAsyncId = triggerAsyncId;
  try {
    return (block as $AnyCallable).$apply(null, args);
  } finally {
    defaultTriggerAsyncId = oldDefaultTriggerAsyncId;
  }
}

function enabledHooksExist() {
  return active_hooks.array.length > 0;
}

function initHooksExist() {
  return async_hook_fields[kInit] > 0;
}

function afterHooksExist() {
  return async_hook_fields[kAfter] > 0;
}

function destroyHooksExist() {
  return async_hook_fields[kDestroy] > 0;
}

function emitInit(
  asyncId: number,
  type: string,
  triggerAsyncId: number | null,
  resource: unknown,
  isPromiseHook = false,
) {
  if (async_hook_fields[kInit] === 0) return;
  if (triggerAsyncId === null) triggerAsyncId = getDefaultTriggerAsyncId();
  emitInitNative(asyncId, type, triggerAsyncId, resource, isPromiseHook);
}

function emitBefore(asyncId: number, triggerAsyncId: number, resource?: unknown, isPromiseHook = false) {
  pushAsyncContext(asyncId, triggerAsyncId, resource);
  if (async_hook_fields[kBefore] > 0) emitHook(before_symbol, asyncId, isPromiseHook);
}

function emitAfter(asyncId: number) {
  if (async_hook_fields[kAfter] > 0) emitHook(after_symbol, asyncId);
  popAsyncContext(asyncId);
}

function emitDestroy(asyncId: number) {
  if (async_hook_fields[kDestroy] === 0 || !(asyncId > 0)) return;
  queueDestroyAsyncId(asyncId);
}

function hasAsyncIdStack() {
  return stackLength > 0;
}

function pushAsyncContext(asyncId: number, triggerAsyncId: number, resource?: unknown) {
  const offset = stackLength;
  execution_async_resources[offset] = resource;
  async_ids_stack[offset * 2] = currentExecutionAsyncId;
  async_ids_stack[offset * 2 + 1] = currentTriggerAsyncId;
  stackLength = offset + 1;
  currentExecutionAsyncId = asyncId;
  currentTriggerAsyncId = triggerAsyncId;
}

function popAsyncContext(asyncId: number) {
  if (stackLength === 0) return false;

  if (currentExecutionAsyncId !== asyncId) {
    (process as any)._rawDebug(
      `Error: async hook stack has become corrupted (actual: ${currentExecutionAsyncId}, expected: ${asyncId})`,
    );
    exitOrAbort();
  }

  const offset = stackLength - 1;
  currentExecutionAsyncId = async_ids_stack[2 * offset];
  currentTriggerAsyncId = async_ids_stack[2 * offset + 1];
  execution_async_resources.length = offset;
  stackLength = offset;
  return offset > 0;
}

function clearAsyncIdStack() {
  currentExecutionAsyncId = 0;
  currentTriggerAsyncId = 0;
  stackLength = 0;
  execution_async_resources.length = 0;
}

let destroyAsyncIdList: number[] = [];
let isSchedulingNativeImmediate = false;

/** For what is no Immediate in Node. */
function scheduleUntracked(schedule: Function, ...args: unknown[]) {
  isSchedulingNativeImmediate = true;
  try {
    return (schedule as $AnyCallable).$apply(undefined, args);
  } finally {
    isSchedulingNativeImmediate = false;
  }
}

function queueDestroyAsyncId(asyncId: number) {
  if (async_hook_fields[kDestroy] === 0) return;
  if (destroyAsyncIdList.length === 0) scheduleUntracked(setImmediate, destroyAsyncIds).unref();
  $arrayPush(destroyAsyncIdList, asyncId);
}

function destroyAsyncIds() {
  while (destroyAsyncIdList.length !== 0) {
    const list = destroyAsyncIdList;
    destroyAsyncIdList = [];
    for (let i = 0; i < list.length; i++) emitHook(destroy_symbol, list[i]);
  }
}

interface Destroyable {
  asyncId: number;
  destroyed: { destroyed: boolean } | undefined;
}

let collectedResources: FinalizationRegistry<Destroyable> | undefined;

function onResourceCollected({ asyncId, destroyed }: Destroyable) {
  if (!destroyed?.destroyed) queueDestroyAsyncId(asyncId);
}

function registerDestroyHook(resource: object, asyncId: number, destroyed?: { destroyed: boolean }) {
  if (collectedResources === undefined) {
    watchCollectedResources((collectedResources = new FinalizationRegistry(onResourceCollected)));
  }
  collectedResources.register(resource, { asyncId, destroyed });
}

function trackPromise(promise: object, parent?: object) {
  if (promise[async_id_symbol]) return;

  // The id of a parent is lower than that of its child.
  const triggerAsyncId = parent ? getOrSetAsyncId(parent) : getDefaultTriggerAsyncId();
  promise[async_id_symbol] = newAsyncId();
  promise[trigger_async_id_symbol] = triggerAsyncId;
}

function promiseInitHook(promise: object, parent?: object) {
  trackPromise(promise, parent);
  emitInit(promise[async_id_symbol], "PROMISE", promise[trigger_async_id_symbol], promise, true);
}

function promiseInitHookWithDestroyTracking(promise: object, parent?: object) {
  promiseInitHook(promise, parent);
  destroyTracking(promise, parent);
}

function destroyTracking(promise: object, parent?: object) {
  trackPromise(promise, parent);
  registerDestroyHook(promise, promise[async_id_symbol]);
}

function promiseBeforeHook(promise: object) {
  trackPromise(promise);
  emitBefore(promise[async_id_symbol], promise[trigger_async_id_symbol], promise, true);
}

function promiseAfterHook(promise: object) {
  trackPromise(promise);
  const asyncId = promise[async_id_symbol];
  if (async_hook_fields[kAfter] > 0) emitHook(after_symbol, asyncId, true);
  // It is not if the hooks were enabled by the callback of the promise.
  if (asyncId === currentExecutionAsyncId) popAsyncContext(asyncId);
}

function promiseResolveHook(promise: object) {
  trackPromise(promise);
  if (async_hook_fields[kPromiseResolve] > 0) emitHook(promise_resolve_symbol, promise[async_id_symbol], true);
}

let wantPromiseHook = false;
let stopPromiseHook: (() => void) | undefined;

function updatePromiseHookMode() {
  if (IS_COMPILED_AHEAD_OF_TIME) return;
  wantPromiseHook = true;
  let initHook;
  if (initHooksExist()) {
    initHook = destroyHooksExist() ? promiseInitHookWithDestroyTracking : promiseInitHook;
  } else if (destroyHooksExist()) {
    initHook = destroyTracking;
  }
  if (stopPromiseHook) stopPromiseHook();
  stopPromiseHook = require("internal/promise_hooks").createHook({
    init: initHook,
    before: promiseBeforeHook,
    after: promiseAfterHook,
    settled: async_hook_fields[kPromiseResolve] > 0 ? promiseResolveHook : undefined,
  });
}

function disableHooks() {
  if (IS_COMPILED_AHEAD_OF_TIME) return;
  wantPromiseHook = false;
  // This may be between the `before` and the `after` of a promise.
  enqueueMicrotask(disablePromiseHookIfNecessary);
}

function disablePromiseHookIfNecessary() {
  if (!wantPromiseHook && stopPromiseHook) stopPromiseHook();
}

// What follows stands for the AsyncWrap of a native handle or request.

const resource_symbol = Symbol("resource_symbol");
const kProviderType = Symbol("kProviderType");

function getAsyncId(this: any) {
  return this[async_id_symbol];
}

/** AsyncWrap::AsyncReset(). */
function initResource<T extends object>(
  wrap: T,
  type: string,
  triggerAsyncId: number = getDefaultTriggerAsyncId(),
  resource: object = wrap,
): T {
  const asyncId = newAsyncId();
  wrap[async_id_symbol] = asyncId;
  wrap[trigger_async_id_symbol] = triggerAsyncId;
  if (resource !== wrap) wrap[resource_symbol] = resource;
  emitInit(asyncId, type, triggerAsyncId, resource);
  return wrap;
}

function initHandle<T extends object>(handle: T, type: string, triggerAsyncId?: number): T {
  (handle as any).getAsyncId = getAsyncId;
  handle[kProviderType] = type;
  return initResource(handle, type, triggerAsyncId);
}

/** AsyncWrap::EmitDestroy(). */
function destroyResource(resource: any) {
  emitDestroy(resource[async_id_symbol]);
  resource[async_id_symbol] = -1;
  if (resource[resource_symbol] !== undefined) resource[resource_symbol] = resource;
}

/** AsyncWrap::MakeCallback(). The handler of an uncaught exception runs in the resource, and is followed by its `after`. */
function makeCallback(resource: any, callback: Function, thisArg: unknown, args: ArrayLike<unknown>) {
  const asyncId = resource[async_id_symbol];
  if (!(asyncId > 0)) return (callback as $AnyCallable).$apply(thisArg, args);
  emitBefore(asyncId, resource[trigger_async_id_symbol], resource[resource_symbol] ?? resource);
  let result;
  try {
    result = (callback as $AnyCallable).$apply(thisArg, args);
  } catch (error) {
    reportUncaughtException(error);
    return;
  }
  if (stackLength > 0) emitAfter(asyncId);
  return result;
}

/** An InternalCallbackScope around a call whose exception goes on to the caller. */
function callInResource(resource: any, callback: Function, thisArg: unknown, args: ArrayLike<unknown>) {
  const asyncId = resource[async_id_symbol];
  if (!(asyncId > 0)) return (callback as $AnyCallable).$apply(thisArg, args);
  emitBefore(asyncId, resource[trigger_async_id_symbol], resource[resource_symbol] ?? resource);
  let result;
  try {
    result = (callback as $AnyCallable).$apply(thisArg, args);
  } catch (error) {
    popAsyncContext(asyncId);
    throw error;
  }
  if (stackLength > 0) emitAfter(asyncId);
  return result;
}

function bindCallback<F extends Function>(resource: object, callback: F): F {
  return function (this: unknown) {
    return makeCallback(resource, callback, this, arguments);
  } as unknown as F;
}

/** The pipe behind a stream that is no net.Socket. */
function initPipe(stream: any) {
  const pipe = initHandle({ [owner_symbol]: stream }, "PIPEWRAP");
  stream[async_id_symbol] = pipe[async_id_symbol];
  if (typeof stream.push === "function") stream.push = bindCallback(pipe, stream.push);
  const destroy = stream._destroy;
  stream._destroy = function _destroy(error: unknown, callback: Function) {
    destroy.$call(this, error, function (this: unknown) {
      makeCallback(pipe, callback, this, arguments);
      destroyResource(pipe);
    });
  };
}

function initZlib(handle: any) {
  initHandle(handle, "ZLIB");
  const { init, writeAll, close } = handle;
  handle.init = function (...args: unknown[]) {
    for (let i = 0; i < args.length; i++) {
      if (typeof args[i] === "function") args[i] = bindCallback(this, args[i] as Function);
    }
    return init.$apply(this, args);
  };
  handle.writeAll = function (input: unknown, maxOutputLength: number, callback: Function) {
    return writeAll.$call(this, input, maxOutputLength, bindCallback(this, callback));
  };
  handle.close = function () {
    destroyResource(this);
    return close.$call(this);
  };
}

/** A ReqWrap: `callback` runs once, in a resource of its own. */
class FSReqCallback {
  declare oncomplete: Function;
  constructor(oncomplete: Function) {
    this.oncomplete = oncomplete;
  }
}

function wrapRequest<F extends Function>(
  type: string,
  callback: F,
  request: object = type === "FSREQCALLBACK" ? new FSReqCallback(callback) : { oncomplete: callback },
  triggerAsyncId?: number,
): F {
  initResource(request, type, triggerAsyncId);
  return function oncomplete(this: unknown) {
    const result = makeCallback(request, callback, this, arguments);
    destroyResource(request);
    return result;
  } as unknown as F;
}

class FSReqPromise {}
class FileHandle {}
class FileHandleCloseReq {}

function noop() {}

function completeRequest(this: object) {
  makeCallback(this, noop, undefined, []);
  destroyResource(this);
}

function trackPromiseRequest(promise: Promise<unknown>, isCloseOfFileHandle: boolean) {
  const settle = completeRequest.bind(
    isCloseOfFileHandle
      ? initResource(new FileHandleCloseReq(), "FILEHANDLECLOSEREQ")
      : initResource(new FSReqPromise(), "FSREQPROMISE"),
  );
  promise.$then(settle, settle);
}

function initFileHandle(owner: object): number {
  const asyncId = initResource(new FileHandle(), "FILEHANDLE")[async_id_symbol];
  if (destroyHooksExist()) registerDestroyHook(owner, asyncId);
  return asyncId;
}

/** What `fn` makes is triggered by the resource of `owner`. */
function triggeredBy<F extends Function>(owner: object, fn: F): F {
  return function (...args: unknown[]) {
    return defaultTriggerAsyncIdScope(owner[async_id_symbol], fn, ...args);
  } as unknown as F;
}

// The handle of a TLS socket stands for both the TCPWrap and the TLSWrap of Node.
const kTLSWrap = Symbol("kTLSWrap");
const kIsPipe = Symbol("kIsPipe");

function initSocketHandle(handle: any, isPipe: boolean, isTLS: boolean, triggerAsyncId?: number) {
  handle[kIsPipe] = isPipe;
  initHandle(handle, isPipe ? "PIPEWRAP" : "TCPWRAP", triggerAsyncId);
  if (isTLS) handle[kTLSWrap] = initHandle({ _parent: handle }, "TLSWRAP", triggerAsyncId);
}

function attachSocket(socket: object, handle: any) {
  const asyncId = (handle[kTLSWrap] ?? handle)[async_id_symbol];
  if (asyncId !== undefined) socket[async_id_symbol] = asyncId;
}

function initSocket(socket: object, handle: object, isPipe: boolean, isTLS: boolean) {
  initSocketHandle(handle, isPipe, isTLS);
  attachSocket(socket, handle);
}

function initServer(server: object, handle: any, isPipe: boolean) {
  handle[kIsPipe] = isPipe;
  server[async_id_symbol] = initHandle(handle, isPipe ? "PIPESERVERWRAP" : "TCPSERVERWRAP")[async_id_symbol];
}

function acceptSocket(listener: any, handle: object, isTLS: boolean) {
  // The listener of an http.Server is not its handle.
  const server = listener[owner_symbol]?._handle ?? listener;
  initSocketHandle(handle, !!server[kIsPipe], isTLS, server[async_id_symbol]);
  makeCallback(server, listener.onconnection, listener, [0, handle]);
  startHandshake(handle);
}

function onhandshakestart() {}

function startHandshake(handle: any) {
  const wrap = handle[kTLSWrap];
  if (wrap !== undefined) makeCallback(wrap, onhandshakestart, wrap, []);
}

function inSocket(handler: Function) {
  return function (this: unknown, handle: any) {
    return makeCallback(handle[kTLSWrap] ?? handle, handler, this, arguments);
  };
}

const trackedSocketHandlers = new Map<object, object>();

function trackSocketHandlers(handlers: any) {
  let tracked = trackedSocketHandlers.$get(handlers);
  if (tracked === undefined) {
    tracked = {
      ...handlers,
      data: inSocket(handlers.data),
      end: inSocket(handlers.end),
      handshake: inSocket(handlers.handshake),
      close(handle: any) {
        const socket = handle.data;
        // The read that ends the stream.
        return socket && !socket.destroyed && !socket._readableState?.ended
          ? makeCallback(handle[kTLSWrap] ?? handle, handlers.close, this, arguments)
          : handlers.close.$apply(this, arguments);
      },
    };
    trackedSocketHandlers.$set(handlers, tracked!);
  }
  return tracked;
}

function connectSocket(handle: any, req: any, options: any) {
  options.socket = trackSocketHandlers(options.socket);
  if (options.fd !== undefined) return;
  const type = handle[kIsPipe] ? "PIPECONNECTWRAP" : "TCPCONNECTWRAP";
  const { oncomplete } = req;
  function afterConnect(this: unknown, status: number) {
    oncomplete.$apply(this, arguments);
    if (status === 0 && !handle.data?.destroyed) startHandshake(handle);
  }
  req.oncomplete = wrapRequest(type, afterConnect, req, handle[async_id_symbol]);
}

function writeSocket<F extends Function>(socket: object, callback: F): F {
  return wrapRequest("WRITEWRAP", callback, undefined, socket[async_id_symbol]);
}

/** `callback` runs when it does without hooks. They hear of it in the next turn of the loop, where Node's request completes. */
function shutdownSocket(socket: object, callback: Function) {
  const request = initResource({ oncomplete: callback }, "SHUTDOWNWRAP", socket[async_id_symbol]);
  return () => {
    scheduleUntracked(setImmediate, completeRequest.bind(request));
    const asyncId = request[async_id_symbol];
    pushAsyncContext(asyncId, request[trigger_async_id_symbol], request);
    try {
      callback();
    } finally {
      popAsyncContext(asyncId);
    }
  };
}

function destroySocket(handle: any) {
  if (!handle) return;
  if (handle[kTLSWrap] !== undefined) destroyResource(handle[kTLSWrap]);
  destroyResource(handle);
}

function closeSocket(handle: object, schedule: Function, onclose: Function, socket: object, isException: boolean) {
  scheduleUntracked(
    schedule,
    () => {
      makeCallback(handle, onclose, undefined, [socket, isException, handle]);
      destroySocket(handle);
    },
    socket,
    isException,
  );
}

class ReusedHandle {
  type: number;
  handle: object;
  constructor(type: number, handle: object) {
    this.type = type;
    this.handle = handle;
  }
}

/** An http.Agent has put it in its pool. */
function releaseSocket(socket: object) {
  socket[async_id_symbol] = -1;
}

/** asyncResetHandle() of lib/_http_agent.js. */
function resetSocket(socket: any) {
  const wrap = socket._handle?.[kTLSWrap] ?? socket._handle;
  const type = wrap?.[kProviderType];
  if (type === undefined) return;
  const resource = new ReusedHandle(require("node:async_hooks").asyncWrapProviders[type], wrap);
  if (typeof wrap.asyncReset === "function") wrap.asyncReset(resource);
  else resetHandle(wrap, type, resource);
  socket[async_id_symbol] = wrap[async_id_symbol];
}

/** AsyncWrap::AsyncReset(). */
function resetHandle(handle: object, type: string, resource: object) {
  destroyResource(handle);
  initResource(handle, type, undefined, resource);
}

// The HTTPParser of a connection that native code parses.
const kHTTPParser = Symbol("kHTTPParser");

function initHTTPConnection(socket: object) {
  const type = "HTTPINCOMINGMESSAGE";
  socket[kHTTPParser] = initResource({ type, socket }, type, getOrSetAsyncId(socket));
}

function inHTTPConnection(socket: object, callback: Function, ...args: unknown[]) {
  if (socket[kHTTPParser] === undefined) initHTTPConnection(socket);
  callInResource(socket[kHTTPParser], callback, undefined, args);
}

function destroyHTTPConnection(socket: object) {
  if (socket[kHTTPParser] !== undefined) destroyResource(socket[kHTTPParser]);
}

function initTick(asyncId: number, type: string, _triggerAsyncId: number, tock: object) {
  const triggerAsyncId = getDefaultTriggerAsyncId();
  tock[async_id_symbol] = asyncId;
  tock[trigger_async_id_symbol] = triggerAsyncId;
  emitInit(asyncId, type, triggerAsyncId, tock);
}

function tickToRun(tock: { frame: unknown }) {
  return tock[async_id_symbol] === undefined ? tock : { callback: runTick, args: [tock], frame: tock.frame };
}

function runTick(tock: { callback: Function; args: any[] | undefined }) {
  const asyncId = tock[async_id_symbol];
  emitBefore(asyncId, tock[trigger_async_id_symbol], tock);
  try {
    const { callback, args } = tock;
    if (args === undefined) {
      callback();
    } else {
      switch (args.length) {
        case 1:
          callback(args[0]);
          break;
        case 2:
          callback(args[0], args[1]);
          break;
        case 3:
          callback(args[0], args[1], args[2]);
          break;
        case 4:
          callback(args[0], args[1], args[2], args[3]);
          break;
        default:
          callback(...args);
          break;
      }
    }
  } finally {
    emitDestroy(asyncId);
  }
  if (stackLength > 0) emitAfter(asyncId);
}

function wrapMicrotask(callback: Function) {
  const resource = new (require("node:async_hooks").AsyncResource)("Microtask", { requireManualDestroy: true });
  (resource as any).callback = callback;
  return function runMicrotask() {
    resource.runInAsyncScope(() => {
      try {
        (resource as any).callback.$call(undefined);
      } catch (error) {
        reportUncaughtException(error);
      } finally {
        resource.emitDestroy();
      }
    });
  };
}

// Keep in sync with AsyncHooksEvent in NodeAsyncHooks.h and VirtualMachine.rs.
const enum AsyncHooksEvent {
  TimeoutInit,
  ImmediateInit,
  TimeoutBefore,
  ImmediateBefore,
  TimerAfter,
  TimerDestroy,
  Microtask,
  SignalInit,
  SignalBefore,
  SignalAfter,
  SignalDestroy,
  Argon2Request,
  CheckPrimeRequest,
  DeriveBitsRequest,
  KeyGenRequest,
  KeyPairGenRequest,
  PBKDF2Request,
  RandomBytesRequest,
  RandomPrimeRequest,
  ScryptRequest,
  SignRequest,
  HTTPIncomingMessageInit,
  HTTPClientRequestInit,
  WrapCallback,
  WrapDestroy,
  EntryPointStart,
  EntryPointEnd,
  UncaughtException,
  UncaughtExceptionHandled,
  UncaughtExceptionUnhandled,
  BeforeExit,
  MessagePortInit,
  MessagePortBefore,
  MessagePortDestroy,
  RejectionBefore,
  RejectionAfter,
  ManyResourcesCollected,
  ScriptStart,
  ScriptCutShort,
}

// The immediates up to this id are those of the turn of the loop that runs now.
let lastAsyncIdBeforeImmediates = 0;

function emitBeforeTimer(timer: object) {
  const asyncId = timer[async_id_symbol];
  if (asyncId === undefined) return false;
  emitBefore(asyncId, timer[trigger_async_id_symbol], timer);
  return true;
}

/** Its callback has called activate(). */
function emitAfterUntrackedTimer(timer: object) {
  if (async_hook_fields[kAfter] > 0) emitHook(after_symbol, getOrSetAsyncId(timer));
}

/** A timer that is cleared by its own callback keeps them until that returns. */
function removeStores(timer: object) {
  if (executionAsyncResource() !== timer) timer[async_local_storage_context_symbol] = undefined;
}

const signalWraps = new Map<number, object>();

const portWraps = new (require("internal/primordials").SafeWeakMap)() as WeakMap<object, { destroyed: boolean }>;

function onNativeEvent(event: AsyncHooksEvent, value: any, second: any) {
  switch (event) {
    case AsyncHooksEvent.TimeoutInit:
      initResource(value, "Timeout");
      break;
    case AsyncHooksEvent.ImmediateInit:
      if (!isSchedulingNativeImmediate) initResource(value, "Immediate");
      break;
    case AsyncHooksEvent.ImmediateBefore:
      // Node's native immediates, which deliver `destroy`, run ahead of those of the program.
      if (value[async_id_symbol] > lastAsyncIdBeforeImmediates) {
        destroyAsyncIds();
        lastAsyncIdBeforeImmediates = asyncHooksTick.running.lastAsyncId;
      }
      return emitBeforeTimer(value);
    case AsyncHooksEvent.TimeoutBefore:
      return emitBeforeTimer(value);
    case AsyncHooksEvent.TimerAfter:
      if (second) emitAfterUntrackedTimer(value);
      else if (stackLength > 0) emitAfter(value[async_id_symbol]);
      if (value[async_local_storage_context_symbol] !== undefined && value._destroyed) removeStores(value);
      break;
    case AsyncHooksEvent.TimerDestroy:
      if (value[async_local_storage_context_symbol] !== undefined) removeStores(value);
      emitDestroy(value[async_id_symbol]);
      break;
    case AsyncHooksEvent.Microtask:
      return wrapMicrotask(value);
    case AsyncHooksEvent.SignalInit:
      signalWraps.$set(value, initHandle({}, "SIGNALWRAP"));
      break;
    case AsyncHooksEvent.SignalBefore: {
      const wrap = signalWraps.$get(value);
      if (wrap === undefined) return;
      emitBefore(wrap[async_id_symbol], wrap[trigger_async_id_symbol], wrap);
      return wrap[async_id_symbol];
    }
    case AsyncHooksEvent.SignalAfter:
      if (stackLength > 0) emitAfter(value);
      break;
    case AsyncHooksEvent.SignalDestroy: {
      const wrap = signalWraps.$get(value);
      if (wrap === undefined) return;
      signalWraps.$delete(value);
      destroyResource(wrap);
      break;
    }
    case AsyncHooksEvent.Argon2Request:
      return wrapRequest("ARGON2REQUEST", value);
    case AsyncHooksEvent.CheckPrimeRequest:
      return wrapRequest("CHECKPRIMEREQUEST", value);
    case AsyncHooksEvent.DeriveBitsRequest:
      return wrapRequest("DERIVEBITSREQUEST", value);
    case AsyncHooksEvent.KeyGenRequest:
      return wrapRequest("KEYGENREQUEST", value);
    case AsyncHooksEvent.KeyPairGenRequest:
      return wrapRequest("KEYPAIRGENREQUEST", value);
    case AsyncHooksEvent.PBKDF2Request:
      return wrapRequest("PBKDF2REQUEST", value);
    case AsyncHooksEvent.RandomBytesRequest:
      return wrapRequest("RANDOMBYTESREQUEST", value);
    case AsyncHooksEvent.RandomPrimeRequest:
      return wrapRequest("RANDOMPRIMEREQUEST", value);
    case AsyncHooksEvent.ScryptRequest:
      return wrapRequest("SCRYPTREQUEST", value);
    case AsyncHooksEvent.SignRequest:
      return wrapRequest("SIGNREQUEST", value);
    case AsyncHooksEvent.HTTPIncomingMessageInit:
    case AsyncHooksEvent.HTTPClientRequestInit:
      destroyResource(value);
      value.getAsyncId = getAsyncId;
      initResource(
        value,
        event === AsyncHooksEvent.HTTPIncomingMessageInit ? "HTTPINCOMINGMESSAGE" : "HTTPCLIENTREQUEST",
        undefined,
        $isObject(second) ? second : value,
      );
      break;
    case AsyncHooksEvent.WrapCallback:
      return function (this: unknown) {
        return callInResource(value, second, this, arguments);
      };
    case AsyncHooksEvent.WrapDestroy:
      destroyResource(value);
      break;
    case AsyncHooksEvent.EntryPointStart:
      pushAsyncContext(1, 0, topLevelResource);
      break;
    case AsyncHooksEvent.EntryPointEnd:
      // `value`: whether it threw.
      if (value) clearAsyncIdStack();
      else popAsyncContext(1);
      break;
    case AsyncHooksEvent.UncaughtException:
      clearDefaultTriggerAsyncId();
      break;
    case AsyncHooksEvent.UncaughtExceptionHandled:
      if (afterHooksExist()) {
        do {
          emitAfter(currentExecutionAsyncId);
        } while (stackLength > 0);
      }
      clearAsyncIdStack();
      break;
    case AsyncHooksEvent.UncaughtExceptionUnhandled:
      clearAsyncIdStack();
      break;
    case AsyncHooksEvent.BeforeExit:
    case AsyncHooksEvent.ManyResourcesCollected:
      destroyAsyncIds();
      break;
    case AsyncHooksEvent.MessagePortInit: {
      const wrap = { destroyed: false };
      portWraps.set(value, wrap);
      initResource(wrap, "MESSAGEPORT", undefined, value);
      // The registry holds `wrap`.
      wrap[resource_symbol] = undefined;
      registerDestroyHook(value, wrap[async_id_symbol], wrap);
      break;
    }
    case AsyncHooksEvent.MessagePortBefore: {
      const wrap = portWraps.get(value);
      if (wrap === undefined) return;
      emitBefore(wrap[async_id_symbol], wrap[trigger_async_id_symbol], value);
      return wrap[async_id_symbol];
    }
    case AsyncHooksEvent.MessagePortDestroy: {
      const wrap = portWraps.get(value);
      if (wrap === undefined) return;
      portWraps.delete(value);
      wrap.destroyed = true;
      destroyResource(wrap);
      break;
    }
    case AsyncHooksEvent.RejectionBefore:
      if (value[async_id_symbol] === undefined) return false;
      pushAsyncContext(value[async_id_symbol], value[trigger_async_id_symbol], value);
      return true;
    case AsyncHooksEvent.RejectionAfter:
      popAsyncContext(value[async_id_symbol]);
      break;
    case AsyncHooksEvent.ScriptStart:
      return stackLength;
    case AsyncHooksEvent.ScriptCutShort:
      // No `finally` block of the script has run.
      while (stackLength > (value ?? stackLengthAtActivation)) popAsyncContext(currentExecutionAsyncId);
      // `value` is missing if the script has activated this.
      if (value === undefined) enterUntrackedResource();
      break;
  }
}

let stackLengthAtActivation = 0;
function enterUntrackedResource() {
  const running = asyncWrap.untrackedResource;
  if (running !== undefined) pushAsyncContext(running.asyncId(), running.triggerAsyncId(), running);
}

function activate() {
  if (asyncWrap.hooks !== undefined) return;
  asyncWrap.hooks = hooks;

  const isEntryPointRunning = setAsyncHooksSink(onNativeEvent);
  if (stackLength === 0) {
    if (isEntryPointRunning) pushAsyncContext(1, 0, topLevelResource);
    stackLengthAtActivation = stackLength;
    enterUntrackedResource();
  }

  const queue = require("internal/process/next_tick_queue");
  const tickRing = require("internal/process/tick_ring");
  queue.ring.pushWithInitHooks = tickRing.pushWithInitHooks;
  if (IS_COMPILED_AHEAD_OF_TIME) queue.whileHooked.push = tickRing.pushInsideNextTick;
  asyncHooksTick.running.tickToRun = tickToRun;
  $arrayPush(asyncHooksTick.tickInitHooks, initTick);
}

const hooks = {
  activate,
  executionAsyncId,
  triggerAsyncId,
  getHookArrays,
  symbols: {
    async_id_symbol,
    trigger_async_id_symbol,
    init_symbol,
    before_symbol,
    after_symbol,
    destroy_symbol,
    promise_resolve_symbol,
    owner_symbol,
    async_local_storage_context_symbol,
  },
  async_hook_fields,
  constants: { kInit, kBefore, kAfter, kDestroy, kTotals, kPromiseResolve },
  clearDefaultTriggerAsyncId,
  clearAsyncIdStack,
  hasAsyncIdStack,
  executionAsyncResource,
  newAsyncId,
  getOrSetAsyncId,
  getDefaultTriggerAsyncId,
  defaultTriggerAsyncIdScope,
  enabledHooksExist,
  initHooksExist,
  afterHooksExist,
  destroyHooksExist,
  emitInit,
  emitBefore,
  emitAfter,
  emitDestroy,
  pushAsyncContext,
  popAsyncContext,
  registerDestroyHook,
  queueDestroyAsyncId,
  initResource,
  initHandle,
  destroyResource,
  makeCallback,
  bindCallback,
  initPipe,
  initZlib,
  FSReqCallback,
  wrapRequest,
  trackPromiseRequest,
  initFileHandle,
  triggeredBy,
  initSocket,
  attachSocket,
  initServer,
  acceptSocket,
  trackSocketHandlers,
  connectSocket,
  writeSocket,
  shutdownSocket,
  destroySocket,
  closeSocket,
  releaseSocket,
  resetSocket,
  resetHandle,
  initHTTPConnection,
  inHTTPConnection,
  destroyHTTPConnection,
  kNoPromiseHook,
  updatePromiseHookMode,
  disableHooks,
};

export default hooks;
