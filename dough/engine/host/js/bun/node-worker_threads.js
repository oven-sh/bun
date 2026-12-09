// From Bun's src/js/node/worker_threads by tools/port-node.ts
"use strict";
const { $ERR_CLOSED_MESSAGE_PORT, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_OUT_OF_RANGE, $ERR_WORKER_NOT_RUNNING, $ERR_WORKER_PATH, $ERR_WORKER_UNSUPPORTED_OPERATION, $isArray, $isPromise, $isTypedArrayView, $natives, $private } = require("internal/node-natives");
var EventEmitter = require("events"), { SafeMap } = require("internal/bun/primordials"), { throwNotImplemented, warnNotImplementedOnce, builtinChannel } = require("internal/bun/shared"), {
  validateString,
  validateObject,
  validateInteger,
  validateNumber,
  validateBoolean
} = require("internal/bun/validators");
function normalizeWorkerName(rawName) {
  if (rawName)
    return validateString(rawName, "options.name"), rawName.trim();
  return "";
}
var { isAbsolute: pathIsAbsolute } = require("path");
function validateWorkerFilename(filename) {
  if (typeof filename !== "string") {
    let { isURL, toPathIfFileURL } = require("internal/bun/url");
    if (isURL(filename)) {
      if (filename.protocol === "data:")
        return `${filename}`;
      return toPathIfFileURL(filename);
    }
    return filename;
  }
  if (pathIsAbsolute(filename) || /^\.\.?[\\/]/.test(filename))
    return filename;
  let message = "The worker script or module filename must be an absolute path or a relative path starting with './' or '../'.";
  if (filename.startsWith("file://"))
    message += " Wrap file:// URLs with `new URL`.";
  if (filename.startsWith("data:text/javascript"))
    message += " Wrap data: URLs with `new URL`.";
  throw message += ` Received "${filename}"`, $ERR_WORKER_PATH(message);
}
var SHARE_ENV = Symbol.for("nodejs.worker_threads.SHARE_ENV"), isMainThread = Bun.isMainThread, {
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
  13: _MessagePort,
  14: MessageChannel,
  15: BroadcastChannel,
  16: WebWorker
} = $natives.createNodeWorkerThreadsBinding, urlRevokeRegistry = void 0;
function injectFakeEmitter(Class) {
  let kListenerRegistry = Symbol("listenerRegistry");
  function registryFor(target, create) {
    let map = target[kListenerRegistry];
    if (!map && create)
      target[kListenerRegistry] = map = new SafeMap;
    return map;
  }
  function messageEventHandler(event) {
    return event.data;
  }
  function errorEventHandler(event) {
    return event.error;
  }
  function customEventHandler(event) {
    return event.detail;
  }
  function wrapped(run, listener) {
    return function(event) {
      return listener(run(event));
    };
  }
  function functionForEventType(event, listener) {
    switch (event) {
      case "error":
      case "messageerror":
        return wrapped(errorEventHandler, listener);
      case "message":
        return wrapped(messageEventHandler, listener);
      default:
        return wrapped(customEventHandler, listener);
    }
  }
  function EventClass(eventName) {
    if (eventName === "error" || eventName === "messageerror")
      return ErrorEvent;
    return MessageEvent;
  }
  function register(target, event, listener, wrapper, options) {
    let map = registryFor(target, !0), byListener = map.get(event);
    if (!byListener)
      map.set(event, byListener = new SafeMap);
    if (byListener.has(listener))
      return !1;
    return target.addEventListener(event, wrapper, options), byListener.set(listener, wrapper), !0;
  }
  function on(event, listener) {
    return register(this, event, listener, functionForEventType(event, listener), void 0), this;
  }
  function off(event, listener) {
    if (listener) {
      let byListener = registryFor(this, !1)?.get(event), wrapper = byListener?.get(listener) ?? listener;
      this.removeEventListener(event, wrapper), byListener?.delete(listener);
    } else
      this.removeEventListener(event);
    return this;
  }
  function once(event, listener) {
    let wrapper = functionForEventType(event, listener), target = this;
    function onceWrapper(ev) {
      return registryFor(target, !1)?.get(event)?.delete(listener), wrapper(ev);
    }
    return register(this, event, listener, onceWrapper, { once: !0 }), this;
  }
  function emit(event, ...args) {
    switch (event) {
      case "error":
      case "messageerror":
      case "message":
        this.dispatchEvent(new (EventClass(event))(event, ...args));
        break;
      default:
        this.dispatchEvent(new CustomEvent(event, { detail: args[0] }));
        break;
    }
    return this;
  }
  let kMaxListeners = Symbol("kMaxListeners");
  function setMaxListeners(n) {
    return this[kMaxListeners] = n, this;
  }
  function getMaxListeners() {
    return this[kMaxListeners] ?? 10;
  }
  function listenerCount(type) {
    return registryFor(this, !1)?.get(type)?.size ?? 0;
  }
  function eventNames() {
    let map = registryFor(this, !1);
    if (!map)
      return [];
    let out = [];
    for (let [k, v] of map)
      if (v.size > 0)
        out.push(k);
    return out;
  }
  function removeAllListeners(type) {
    let map = registryFor(this, !1);
    if (!map)
      return this;
    let removeType = (t) => {
      let byListener = map.get(t);
      if (byListener) {
        for (let w of byListener.values())
          this.removeEventListener(t, w);
        map.delete(t);
      }
    };
    if (arguments.length === 0)
      for (let t of map.keys())
        removeType(t);
    else
      removeType(type);
    return this;
  }
  let proto = Class.prototype, inherited = Object.create(Object.getPrototypeOf(proto)), emitterMethods = [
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
    ["getMaxListeners", getMaxListeners]
  ];
  for (let [methodName, value] of emitterMethods)
    Object.defineProperty(inherited, methodName, { value, writable: !0, enumerable: !1, configurable: !0 });
  Object.setPrototypeOf(proto, inherited);
}
var MessagePort = _MessagePort, closedMessagePorts = /* @__PURE__ */ new WeakSet;
binding.whenAskedFor(() => {
  injectFakeEmitter(_MessagePort);
  let nativeMessagePortClose = MessagePort.prototype.close;
  Object.defineProperty(MessagePort.prototype, "close", {
    value: function close(cb) {
      if (closedMessagePorts.add(this), typeof cb === "function")
        this.once("close", cb);
      return nativeMessagePortClose.call(this);
    },
    writable: !0,
    enumerable: !0,
    configurable: !0
  });
  let kInspectCustom = Symbol.for("nodejs.util.inspect.custom");
  Object.defineProperty(MessagePort.prototype, kInspectCustom, {
    value: function(_depth, _options) {
      return `MessagePort [EventTarget] { active: ${_isMessagePortActive(this)}, refed: ${this.hasRef()} }`;
    },
    writable: !0,
    enumerable: !1,
    configurable: !0
  });
});
var resourceLimits = {}, BUN_WORKER_STDIO_KEY = "@@bunWorkerThreadsStdio", BUN_WORKER_MESSAGING_KEY = "@@bunWorkerThreadsMessaging", BUN_WORKER_PARENT_PORT_KEY = "@@bunWorkerThreadsParentPort", { makePortReadable, makePortWritable } = require("internal/bun/worker/stdio");
function setupWorkerStdio(stdio) {
  _setStdioPorts(stdio), require("internal/stdio").usePorts(process);
}
var kJSTransferableMarker = "__bunNodeWorkerJSTransferable";
function isJSTransferableMarker(value) {
  return typeof value[kJSTransferableMarker] === "string" && Object.prototype.hasOwnProperty.call(value, kJSTransferableMarker);
}
function deserializeJSTransferable(marker) {
  switch (marker[kJSTransferableMarker]) {
    case "internal/fs/promises:FileHandle": {
      let { FileHandle, kDeserialize } = require("fs").promises[$private.data], handle = new FileHandle(-1);
      return handle[kDeserialize](marker.data), handle;
    }
    default:
      return marker;
  }
}
function unpackJSTransferables(value, memo) {
  if (value === null || typeof value !== "object")
    return value;
  memo ??= /* @__PURE__ */ new Map;
  let cached = memo.get(value);
  if (cached !== void 0)
    return cached;
  if (isJSTransferableMarker(value)) {
    let instance = deserializeJSTransferable(value);
    return memo.set(value, instance), instance;
  }
  if (memo.set(value, value), $isArray(value)) {
    for (let i = 0;i < value.length; i++)
      if (i in value)
        value[i] = unpackJSTransferables(value[i], memo);
    return value;
  }
  if (value instanceof Map) {
    let entries = [];
    for (let { 0: k, 1: v } of value)
      entries.push([unpackJSTransferables(k, memo), unpackJSTransferables(v, memo)]);
    value.clear();
    for (let { 0: k, 1: v } of entries)
      value.set(k, v);
    return value;
  }
  if (value instanceof Set) {
    let items = [];
    for (let v of value)
      items.push(unpackJSTransferables(v, memo));
    value.clear();
    for (let v of items)
      value.add(v);
    return value;
  }
  let proto = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null)
    for (let key of Object.keys(value))
      value[key] = unpackJSTransferables(value[key], memo);
  return value;
}
var kRestoreJSTransferables = Symbol("kRestoreJSTransferables"), kFinalizeJSTransferables = Symbol("kFinalizeJSTransferables");
function packJSTransferables(options) {
  let transferList = options?.transferList;
  if (!transferList || !$isArray(transferList) || transferList.length === 0)
    return options;
  let hasCandidate = !1;
  for (let item of transferList)
    if (item !== null && typeof item === "object" && !(item instanceof ArrayBuffer) && !(item instanceof _MessagePort) && !$isTypedArrayView(item)) {
      hasCandidate = !0;
      break;
    }
  if (!hasCandidate)
    return options;
  let { kTransfer, kTransferList, kDeserialize } = require("fs").promises[$private.data], replacements, nativeTransferList = [], neutered = [];
  function restoreNeutered() {
    for (let { 0: item, 1: data } of neutered)
      try {
        item[kDeserialize](data);
      } catch {}
  }
  try {
    for (let item of transferList)
      if (item !== null && typeof item === "object" && typeof item[kTransfer] === "function") {
        if (replacements?.has(item))
          throw new DOMException(`Transfer list contains duplicate ${item.constructor?.name ?? "entry"}`, "DataCloneError");
        let extraTransfers = item[kTransferList]?.(), { data, deserializeInfo } = item[kTransfer]();
        if (neutered.push([item, data]), (replacements ??= /* @__PURE__ */ new Map).set(item, {
          [kJSTransferableMarker]: deserializeInfo,
          data
        }), $isArray(extraTransfers))
          nativeTransferList.push(...extraTransfers);
      } else
        nativeTransferList.push(item);
  } catch (e) {
    throw restoreNeutered(), e;
  }
  if (!replacements)
    return options;
  let seen = /* @__PURE__ */ new Map, usedMarkers = /* @__PURE__ */ new Set;
  function replace(value) {
    if (value === null || typeof value !== "object")
      return value;
    let replacement = replacements.get(value);
    if (replacement !== void 0)
      return usedMarkers.add(value), replacement;
    let cached = seen.get(value);
    if (cached !== void 0)
      return cached;
    if ($isArray(value)) {
      let out = Array(value.length);
      seen.set(value, out);
      for (let i = 0;i < value.length; i++)
        if (i in value)
          out[i] = replace(value[i]);
      return out;
    }
    if (value instanceof Map) {
      let out = /* @__PURE__ */ new Map;
      seen.set(value, out);
      for (let { 0: k, 1: v } of value)
        out.set(replace(k), replace(v));
      return out;
    }
    if (value instanceof Set) {
      let out = /* @__PURE__ */ new Set;
      seen.set(value, out);
      for (let v of value)
        out.add(replace(v));
      return out;
    }
    let proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      let out = {};
      seen.set(value, out);
      for (let key of Object.keys(value))
        out[key] = replace(value[key]);
      return out;
    }
    return value;
  }
  let packed;
  try {
    packed = {
      ...options,
      workerData: replace(options.workerData),
      transferList: nativeTransferList
    };
  } catch (e) {
    throw restoreNeutered(), e;
  }
  return packed[kRestoreJSTransferables] = restoreNeutered, packed[kFinalizeJSTransferables] = function finalizeJSTransferables() {
    for (let { 0: item, 1: data } of neutered)
      if (!usedMarkers.has(item) && typeof data?.fd === "number" && data.fd >= 0)
        try {
          require("fs").closeSync(data.fd);
        } catch {}
  }, packed;
}
var workerData = unpackJSTransferables(_workerData), threadId = _threadId, threadName = isMainThread ? "" : _threadName ?? "", parentPort = null, messaging = require("internal/bun/worker/messaging");
messaging.initThreadInfo(threadId, isMainThread, MessageChannel);
if (!isMainThread && _isNodeWorker && workerData && typeof workerData === "object" && ((BUN_WORKER_STDIO_KEY in workerData) || (BUN_WORKER_MESSAGING_KEY in workerData) || (BUN_WORKER_PARENT_PORT_KEY in workerData))) {
  let stdioPorts = workerData[BUN_WORKER_STDIO_KEY], controlPort = workerData[BUN_WORKER_MESSAGING_KEY], transferredParentPort = workerData[BUN_WORKER_PARENT_PORT_KEY];
  if (workerData = workerData.data, stdioPorts)
    setupWorkerStdio(stdioPorts);
  if (controlPort)
    messaging.setupMainThreadPort(controlPort, _setEntryEvaluatedHook);
  if (transferredParentPort)
    parentPort = transferredParentPort, _setParentPort(parentPort), parentPort.start();
}
if (!isMainThread && parentPort === null)
  parentPort = fakeParentPort();
function receiveMessageOnPort(port) {
  return _receiveMessageOnPort(port);
}
function fakeParentPort() {
  let fake = Object.create(MessagePort.prototype);
  Object.defineProperty(fake, "onmessage", {
    get() {
      return self.onmessage;
    },
    set(value) {
      self.onmessage = value;
    }
  }), Object.defineProperty(fake, "onmessageerror", {
    get() {
      return self.onmessageerror;
    },
    set(value) {
      self.onmessageerror = value;
    }
  });
  let postMessage = $natives.jsFunctionPostMessage;
  return Object.defineProperty(fake, "postMessage", {
    value(...args) {
      return postMessage.apply(null, args);
    }
  }), Object.defineProperty(fake, "close", {
    value() {}
  }), Object.defineProperty(fake, "start", {
    value() {}
  }), Object.defineProperty(fake, "unref", {
    value() {}
  }), Object.defineProperty(fake, "ref", {
    value() {}
  }), Object.defineProperty(fake, "hasRef", {
    value() {
      return !1;
    }
  }), Object.defineProperty(fake, "setEncoding", {
    value() {}
  }), Object.defineProperty(fake, "addEventListener", {
    value: self.addEventListener.bind(self)
  }), Object.defineProperty(fake, "removeEventListener", {
    value: self.removeEventListener.bind(self)
  }), Object.defineProperty(fake, "removeListener", {
    value: self.removeEventListener.bind(self),
    enumerable: !1
  }), Object.defineProperty(fake, "addListener", {
    value: self.addEventListener.bind(self),
    enumerable: !1
  }), fake;
}
if (!isMainThread && _isNodeWorker)
  applyWorkerProcessOverrides();
function applyWorkerProcessOverrides() {
  let proc = process;
  try {
    Object.defineProperty(proc, "debugPort", { value: 9229, writable: !0, configurable: !0, enumerable: !0 });
  } catch {}
  let realUmask = proc.umask;
  function umask(mask) {
    if (mask === void 0)
      return realUmask.call(proc);
    throw $ERR_WORKER_UNSUPPORTED_OPERATION("Setting process.umask() is not supported in workers");
  }
  proc.umask = umask;
  let disabled = ["abort", "chdir"];
  disabled.push("setuid", "seteuid", "setgid", "setegid", "setgroups", "initgroups");
  let hasIpc = !!process.env.NODE_CHANNEL_FD;
  if (hasIpc)
    disabled.push("send", "disconnect");
  for (let name of disabled) {
    let stub = function() {
      throw $ERR_WORKER_UNSUPPORTED_OPERATION(`process.${name}() is not supported in workers`);
    };
    stub.disabled = !0, Object.defineProperty(proc, name, { configurable: !0, writable: !0, enumerable: !0, value: stub });
  }
  if (hasIpc)
    for (let name of ["channel", "connected"])
      Object.defineProperty(proc, name, {
        configurable: !0,
        enumerable: !1,
        get() {
          throw $ERR_WORKER_UNSUPPORTED_OPERATION(`process.${name} is not supported in workers`);
        }
      });
}
function getEnvironmentData(key) {
  return environmentData.get(key);
}
function setEnvironmentData(key, value) {
  if (value === void 0)
    environmentData.delete(key);
  else
    environmentData.set(key, value);
}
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
    if (closedMessagePorts.has(port))
      throw $ERR_CLOSED_MESSAGE_PORT("Cannot send data on closed MessagePort");
  } else
    throw $ERR_INVALID_ARG_TYPE("port", "MessagePort", port);
  throwNotImplemented("worker_threads.moveMessagePortToContext");
}
var workerThreadsChannel = builtinChannel("worker_threads");

class Worker extends EventEmitter {
  #worker;
  #performance;
  #name;
  #exited = !1;
  #stdinPort;
  #stdoutPort;
  #publicPort;
  #stderrPort;
  #stdin;
  #stdout;
  #stderr;
  #onExitPromise = void 0;
  #resolveOnExit = void 0;
  #urlToRevoke = "";
  #messagingThreadId = void 0;
  constructor(filename, options = {}) {
    super();
    options ??= {}, this.#name = normalizeWorkerName(options.name), binding.expectWorker();
    let builtinsGeneratorHatesEval = "eval";
    if (options[builtinsGeneratorHatesEval]) {
      if (typeof filename !== "string")
        throw $ERR_INVALID_ARG_VALUE("options.eval", options[builtinsGeneratorHatesEval], "must be false when 'filename' is not a string");
      let blob = new Blob([filename], { type: "" });
      this.#urlToRevoke = filename = URL.createObjectURL(blob);
    } else
      filename = validateWorkerFilename(filename);
    let portToMain;
    try {
      options = packJSTransferables(options);
      let stdioForWorker = {}, stdioTransfer = [];
      if (options.stdin) {
        let channel = new MessageChannel;
        this.#stdinPort = channel.port1, stdioForWorker.stdin = channel.port2, stdioTransfer.push(channel.port2);
      }
      let stdoutAutoPipe = !options.stdout, stderrAutoPipe = !options.stderr;
      {
        let channel = new MessageChannel;
        this.#stdoutPort = channel.port1, stdioForWorker.stdout = channel.port2, stdioTransfer.push(channel.port2);
      }
      {
        let channel = new MessageChannel;
        this.#stderrPort = channel.port1, stdioForWorker.stderr = channel.port2, stdioTransfer.push(channel.port2);
      }
      let channel = messaging.createMessagingChannel();
      portToMain = channel.portToMain;
      let portToWorker = channel.portToWorker, publicChannel = new MessageChannel;
      this.#publicPort = publicChannel.port1;
      let parentPortForWorker = publicChannel.port2, workerDataWrapper = {
        [BUN_WORKER_MESSAGING_KEY]: portToWorker,
        [BUN_WORKER_PARENT_PORT_KEY]: parentPortForWorker,
        data: options.workerData
      };
      if (workerDataWrapper[BUN_WORKER_STDIO_KEY] = stdioForWorker, options = {
        ...options,
        name: this.#name,
        workerData: workerDataWrapper,
        transferList: options.transferList ? [...options.transferList, portToWorker, parentPortForWorker, ...stdioTransfer] : [portToWorker, parentPortForWorker, ...stdioTransfer]
      }, options.env === SHARE_ENV)
        options = { ...options, env: void 0, shareEnv: !0 };
      else if (options.shareEnv !== void 0)
        options = { ...options, shareEnv: void 0 };
      if (this.#worker = new WebWorker(filename, options, this), this.#stdout = makePortReadable(this.#stdoutPort, !stdoutAutoPipe, _receiveMessageOnPort), this.#stderr = makePortReadable(this.#stderrPort, !stderrAutoPipe, _receiveMessageOnPort), stdoutAutoPipe)
        this.#stdout.on("data", (chunk) => process.stdout.write(chunk));
      if (stderrAutoPipe)
        this.#stderr.on("data", (chunk) => process.stderr.write(chunk));
    } catch (e) {
      if (options[kRestoreJSTransferables]?.(), this.#urlToRevoke)
        URL.revokeObjectURL(this.#urlToRevoke);
      throw e;
    }
    this.#messagingThreadId = this.#worker.threadId, messaging.registerMainThreadPort(this.#messagingThreadId, portToMain), options[kFinalizeJSTransferables]?.(), require("internal/bun/trace_events").emitWorkerThreadName(options.name, this.#worker.threadId), this.#worker.addEventListener("close", this.#onClose.bind(this), { once: !0 }), this.#worker.addEventListener("error", this.#onError.bind(this)), this.#worker.addEventListener("open", this.#onOpen.bind(this), {
      once: !0
    }), this.#publicPort.addEventListener("message", this.#onMessage.bind(this)), this.#publicPort.addEventListener("messageerror", this.#onMessageError.bind(this)), this.#publicPort.unref();
    let publicPort = this.#publicPort;
    if (this.on("newListener", function(name) {
      if (name === "message" && this.listenerCount("message") === 0)
        publicPort.ref();
    }), this.on("removeListener", function(name) {
      if (name === "message" && this.listenerCount("message") === 0)
        publicPort.unref();
    }), this.#worker.addEventListener("message", this.#onMessage.bind(this)), this.#worker.addEventListener("messageerror", this.#onMessageError.bind(this)), this.#urlToRevoke) {
      if (!urlRevokeRegistry)
        urlRevokeRegistry = new FinalizationRegistry((url) => {
          URL.revokeObjectURL(url);
        });
      urlRevokeRegistry.register(this.#worker, this.#urlToRevoke);
    }
    if (workerThreadsChannel.hasSubscribers)
      workerThreadsChannel.publish({ worker: this });
  }
  get threadId() {
    return this.#worker.threadId;
  }
  get threadName() {
    return this.#exited ? null : this.#name;
  }
  ref() {
    this.#worker.ref(), this.#publicPort.ref();
  }
  unref() {
    this.#worker.unref(), this.#publicPort.unref();
  }
  get stdin() {
    if (this.#stdinPort === void 0)
      return null;
    if (this.#stdin === void 0) {
      if (this.#stdin = makePortWritable(this.#stdinPort), this.#exited)
        this.#stdin.destroy();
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
    return this.#performance ??= {
      eventLoopUtilization() {
        return warnNotImplementedOnce("worker_threads.Worker.performance"), {
          idle: 0,
          active: 0,
          utilization: 0
        };
      }
    };
  }
  terminate(callback) {
    let onExitPromise = this.#onExitPromise;
    if (typeof callback === "function") {
      if (process.emitWarning("Passing a callback to worker.terminate() is deprecated. It returns a Promise instead.", "DeprecationWarning", "DEP0132"), typeof onExitPromise !== "number")
        this.once("exit", (exitCode) => callback(null, exitCode));
    }
    if (onExitPromise !== void 0)
      return $isPromise(onExitPromise) ? onExitPromise : Promise.resolve(void 0);
    let { resolve, promise } = Promise.withResolvers();
    return this.#worker.addEventListener("close", (event) => {
      resolve(event.code);
    }, { once: !0 }), this.#resolveOnExit = resolve, this.#worker.ref(), this.#worker.terminate(), this.#onExitPromise = promise;
  }
  postMessage(...args) {
    if (this.#exited)
      return;
    return this.#publicPort.postMessage.apply(this.#publicPort, args);
  }
  getHeapSnapshot(options) {
    return this.#worker.getHeapSnapshot(options).then(makeHeapSnapshotStream);
  }
  getHeapStatistics() {
    return this.#worker.getHeapStatistics();
  }
  startCpuProfile(options) {
    if (options !== void 0 && options !== null) {
      validateObject(options, "options");
      let { maxBufferSize, sampleInterval } = options;
      if (maxBufferSize !== void 0)
        validateInteger(maxBufferSize, "options.maxBufferSize", 1);
      if (sampleInterval !== void 0)
        validateNumber(sampleInterval, "options.sampleInterval");
    }
    return this.#pendingCpuProfileStop = void 0, this.#worker.startCpuProfileInternal().then(() => ({ stop: () => this.#pendingCpuProfileStop ??= this.#worker.stopCpuProfileInternal() }));
  }
  #pendingCpuProfileStop;
  cpuUsage(prevValue) {
    let prevUser = 0, prevSystem = 0;
    if (prevValue) {
      if (validateObject(prevValue, "prevValue"), { user: prevUser, system: prevSystem } = prevValue, validateNumber(prevUser, "prevValue.user"), prevUser < 0 || !Number.isFinite(prevUser))
        throw $ERR_OUT_OF_RANGE("prevValue.user", ">= 0 and a finite number", prevUser);
      if (validateNumber(prevSystem, "prevValue.system"), prevSystem < 0 || !Number.isFinite(prevSystem))
        throw $ERR_OUT_OF_RANGE("prevValue.system", ">= 0 and a finite number", prevSystem);
    }
    return this.#worker.cpuUsageInternal().then((abs) => prevValue ? { user: abs.user - prevUser, system: abs.system - prevSystem } : abs);
  }
  startHeapProfile(options) {
    if (options !== void 0 && options !== null) {
      validateObject(options, "options");
      let {
        sampleInterval,
        stackDepth,
        forceGC,
        includeObjectsCollectedByMajorGC,
        includeObjectsCollectedByMinorGC
      } = options;
      if (sampleInterval !== void 0)
        validateInteger(sampleInterval, "options.sampleInterval", 1);
      if (stackDepth !== void 0)
        validateInteger(stackDepth, "options.stackDepth", 0);
      if (forceGC !== void 0)
        validateBoolean(forceGC, "options.forceGC");
      if (includeObjectsCollectedByMajorGC !== void 0)
        validateBoolean(includeObjectsCollectedByMajorGC, "options.includeObjectsCollectedByMajorGC");
      if (includeObjectsCollectedByMinorGC !== void 0)
        validateBoolean(includeObjectsCollectedByMinorGC, "options.includeObjectsCollectedByMinorGC");
    }
    if (this.#exited)
      return Promise.reject($ERR_WORKER_NOT_RUNNING("Worker instance not running"));
    let empty = '{"head":{"callFrame":{"functionName":"(root)","scriptId":"0","url":"","lineNumber":-1,"columnNumber":-1},"selfSize":0,"id":1,"children":[]},"samples":[]}';
    return Promise.resolve({ stop: () => Promise.resolve(empty) });
  }
  #onClose(e) {
    if (this.#exited = !0, this.#urlToRevoke)
      URL.revokeObjectURL(this.#urlToRevoke), this.#urlToRevoke = "";
    if (this.#messagingThreadId !== void 0)
      messaging.destroyMainThreadPort(this.#messagingThreadId), this.#messagingThreadId = void 0;
    try {
      if (this.#stdout)
        this.#stdout.endFromOwner();
      if (this.#stderr)
        this.#stderr.endFromOwner();
    } finally {
      if (this.#stdoutPort?.close(), this.#stderrPort?.close(), this.#stdin)
        this.#stdin.destroy();
      this.#stdinPort?.close();
      try {
        let entry;
        while ((entry = _receiveMessageOnPort(this.#publicPort)) !== void 0)
          this.emit("message", entry.message);
      } finally {
        this.#publicPort.close(), this.#onExitPromise = e.code;
        try {
          this.emit("exit", e.code);
        } finally {
          this.#resolveOnExit?.(e.code);
        }
      }
    }
  }
  #onError(event) {
    let error = event?.error, message = event.message;
    if (message !== "")
      error = Error(message, { cause: event });
    let errorMessage = error?.message;
    if (typeof errorMessage === "string") {
      let m = /Could not find the entry point "(.+?)"/.exec(errorMessage);
      if (m)
        error = Error(`Cannot find module '${m[1]}'`, { cause: error }), error.code = "MODULE_NOT_FOUND";
    }
    this.emit("error", error);
  }
  #onMessage(event) {
    this.emit("message", event.data);
  }
  #onMessageError(event) {
    this.emit("messageerror", event.error ?? event.data ?? event);
  }
  #onOpen() {
    this.emit("online");
  }
  async[Symbol.asyncDispose]() {
    await this.terminate();
  }
}
var _HeapSnapshotStream;
function makeHeapSnapshotStream(json) {
  return _HeapSnapshotStream ??= class HeapSnapshotStream extends require("internal/bun/streams/readable") {
    #json;
    constructor(json) {
      super();
      this.#json = json;
    }
    _read() {
      if (this.#json !== void 0)
        this.push(this.#json), this.push(null), this.#json = void 0;
    }
  }, new _HeapSnapshotStream(json);
}
var in_default = {
  Worker,
  workerData,
  parentPort,
  resourceLimits,
  isMainThread,
  isInternalThread: !1,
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
  threadName
};
module.exports = in_default;
