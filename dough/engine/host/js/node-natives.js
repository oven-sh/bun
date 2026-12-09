"use strict";
// What the modules in bun/ find in native code in Bun
const errors = require("internal/errors");
const types = require("internal/types");
const { getPrototypeOf, setPrototypeOf, prototype: { isPrototypeOf } } = Object;
const lazily = (name, get) => Object.defineProperty(natives, name, { __proto__: null, get, enumerable: true });

// -- errors --

const PRIMITIVES = ["string", "function", "number", "object", "Function", "Object", "boolean", "bigint", "symbol"];
const listed = all => (all.length < 3 ? all.join(" or ") : `${all.slice(0, -1).join(", ")}, or ${all.at(-1)}`);

function expected(what) {
  if (!Array.isArray(what)) return / /.test((what = `${what}`)) && !/, | or /.test(what) ? (/[A-Z]/.test(what) ? "an " : "") + what : "of type " + what;
  const types = what.filter(t => PRIMITIVES.includes(t)).map(t => t.toLowerCase());
  const classes = what.filter(t => !PRIMITIVES.includes(t) && /^[A-Z][a-zA-Z0-9]*$/.test(t));
  const others = what.filter(t => !PRIMITIVES.includes(t) && !classes.includes(t));
  if (classes.length > 0 && types.includes("object")) (types.splice(types.indexOf("object"), 1), classes.push("Object"));
  return [
    types.length > 0 && (types.length > 1 ? "one of type " : "of type ") + listed(types),
    classes.length > 0 && "an instance of " + listed(classes),
    others.length > 0 &&
      (others.length > 1 ? "one of " + listed(others) : (others[0].toLowerCase() === others[0] ? "" : "an ") + others[0]),
  ]
    .filter(Boolean)
    .join(" or ");
}

function missing(...names) {
  const quoted = names.flat().map(n => `"${n}"`);
  if (names.length === 1) return `${quoted.join(" or ")} argument`;
  return `${names.length === 2 ? quoted.join(" and ") : quoted.slice(0, -1).join(", ") + ", and " + quoted.at(-1)} arguments`;
}

function fromTable(key) {
  return (...args) => {
    const row = require("internal/bun/error-codes")[key];
    let text = row[2];
    for (let i = 3; i < row.length; i++) text += `${args[i - 3]}${row[i]}`;
    return errors.withCode(key, text);
  };
}
Object.setPrototypeOf(
  exports,
  new Proxy({}, { __proto__: null, get: (_, name) => (/^\$(ERR|HPE|MODULE)_/.test(name) ? (exports[name] = fromTable(name.slice(1))) : undefined) }),
);
const { withCode, shown } = errors;
const badType = (name, type, v) => errors.ERR_INVALID_ARG_TYPE(name, expected(type), v);
Object.assign(exports, {
  $ERR_INVALID_ARG_TYPE: badType,
  $ERR_INVALID_ARG_VALUE: errors.ERR_INVALID_ARG_VALUE,
  $ERR_INVALID_ARG_VALUE_RangeError: (...args) => withCode("ERR_INVALID_ARG_VALUE_RangeError", errors.ERR_INVALID_ARG_VALUE(...args).message),
  $ERR_INVALID_MIME_SYNTAX: errors.ERR_INVALID_MIME_SYNTAX,
  $ERR_OUT_OF_RANGE: errors.ERR_OUT_OF_RANGE,
  $ERR_UNKNOWN_ENCODING: errors.ERR_UNKNOWN_ENCODING,
  $ERR_INVALID_RETURN_VALUE: errors.ERR_INVALID_RETURN_VALUE,
  $ERR_BUFFER_OUT_OF_BOUNDS: errors.ERR_BUFFER_OUT_OF_BOUNDS,
  $ERR_OPERATION_FAILED: what => withCode("ERR_OPERATION_FAILED", `Operation failed: ${shown(what)}`),
  $ERR_UNHANDLED_ERROR: what => withCode("ERR_UNHANDLED_ERROR", what === undefined ? "Unhandled error." : `Unhandled error. (${what})`),
  $ERR_MISSING_ARGS: (...names) => errors.ERR_MISSING_ARGS(missing(...names)),
  $ERR_INVALID_URL: (input, base) => Object.assign(errors.ERR_INVALID_URL(), { input }, base != null && { base }),
  $ERR_INVALID_ADDRESS_FAMILY: (family, host, port) =>
    Object.assign(withCode("ERR_INVALID_ADDRESS_FAMILY", `Invalid address family: ${family} ${host}:${port}`), { host, port }),
  $ERR_INVALID_CHAR: (name, field) =>
    withCode("ERR_INVALID_CHAR", `Invalid character in ${name}${field === undefined ? "" : ` ["${field}"]`}`),
  $ERR_INVALID_IP_ADDRESS: v => withCode("ERR_INVALID_IP_ADDRESS", `Invalid IP address: ${v}`),
  $ERR_TLS_CERT_ALTNAME_INVALID: (reason, host, cert) =>
    Object.assign(withCode("ERR_TLS_CERT_ALTNAME_INVALID", `Hostname/IP does not match certificate's altnames: ${reason}`), { reason, host, cert }),
  $ERR_VM_MODULE_LINK_FAILURE: (message, cause) => Object.assign(withCode("ERR_VM_MODULE_LINK_FAILURE", `${message}`), { cause }),
  $ERR_INSPECTOR_ALREADY_ACTIVATED: (text = "Inspector is already activated. Close it with inspector.close() before activating it again.") =>
    withCode("ERR_INSPECTOR_ALREADY_ACTIVATED", text),
  $ERR_SSL_NO_CIPHER_MATCH: () =>
    Object.assign(withCode("ERR_SSL_NO_CIPHER_MATCH", "No cipher match"), { reason: "no cipher match", library: "SSL routines" }),
});
const nameless = f => (...args) => f(...args);
for (const name of Object.keys(exports)) exports[name] = nameless(exports[name]);

// -- intrinsics --

const webStreams = () => binding.streams().internals;
const LOADERS =
  "jsx js ts tsx css file json jsonc toml wasm napi base64 dataurl text bunsh sqlite sqlite_embedded html yaml json5 md xml c".split(" ");
const IMPORTS =
  "entry-point-run entry-point-build import-statement require-call dynamic-import require-resolve import-rule url-token internal".split(
    " ",
  );
const hidden = value => ({ __proto__: null, value, writable: true, configurable: true, enumerable: false });
Object.assign(exports, {
  $arrayPush: (list, v) => list.push(v),
  $getInternalField: binding.internalField,
  $putInternalField: (of, at, v) => binding.setAsyncContext(v),
  $getAsyncContext: binding.asyncContext,
  $setAsyncContext: binding.setAsyncContext,
  $getByIdDirect: (o, key) => (Object.hasOwn(o, key) ? o[key] : undefined),
  $putByIdDirectPrivate() {},
  $putByValDirect: binding.putDirect,
  $isPromisePending: promise => binding.status(promise) === "pending",
  $inheritsBlob: v => binding.net().isBlob(v),
  $inheritsArrayBuffer: types.isAnyArrayBuffer,
  $inheritsReadableStream: v => webStreams().isReadable(v),
  $inheritsWritableStream: v => webStreams().isWritable(v),
  $inheritsTransformStream: v => webStreams().isTransform(v),
  $webStreamClosedPromise: stream => webStreams().whenEnded(stream),
  $webStreamControllerError: (stream, error) => webStreams().fail(stream, error),
  $Object: Object.fromEntries([
    ["prototype", Object.prototype],
    ...["defineProperty", "getOwnPropertyDescriptor", "getOwnPropertyNames", "getOwnPropertySymbols", "getPrototypeOf", "keys"].map(name => ["$" + name, Object[name]]),
  ]),
  $OwnPromise: binding.Promise,
  $newMap: binding.newMap,
  $promiseThen: binding.promiseThen,
  $isPromise: types.isPromise,
  $isMap: types.isMap,
  $isSet: types.isSet,
  $isProxyObject: types.isProxy,
  $isUndefinedOrNull: v => v == null,
  $getProxyInternalField: (proxy, at) => binding.proxyDetails(proxy)[at],
  $proxyFieldTarget: 0,
  $proxyFieldHandler: 1,
  $peekPromiseStatus: promise => binding.promiseDetails(promise)[0],
  $peekPromiseSettledValue: promise => binding.promiseDetails(promise)[1],
  $private: Object.fromEntries(["bunNativePtr", "data", "detail", "fastPath", "kResistStopPropagation", "napiDlopenHandle"].map(name => [name, binding.privateName(name)])),
  $createFIFO: () => new (require("internal/bun/fifo"))(),
  $isFinite: isFinite,
  $min: Math.min,
  $toLength: v => Math.min(Math.max(Math.trunc(v) || 0, 0), Number.MAX_SAFE_INTEGER),
  $newArrayWithSize: size => new Array(size),
  $makeTypeError: message => new TypeError(message),
  $isRegExpObject: types.isRegExp,
  $isArray: Array.isArray,
  $isJSArray: Array.isArray,
  $isCallable: v => typeof v === "function",
  $isObject: v => (typeof v === "object" && v !== null) || typeof v === "function",
  $isTypedArrayView: types.isTypedArray,
  $makeAbortError(message, options) {
    if (typeof options === "string" || typeof options === "symbol" || typeof options === "bigint") throw badType("options", "object", options);
    return errors.abortError(message, options);
  },
  $newPromise: binding.newPromise,
  $resolvePromise: binding.resolvePromise,
  $rejectPromise: binding.rejectPromise,
  $thenOf: (promise, yes, no) => binding.promiseThen.call(promise, yes, no),
  $pokePromiseAsHandled: binding.markAsHandled,
  $LoaderIdToLabel: LOADERS,
  $LoaderLabelToId: Object.fromEntries(LOADERS.map((name, i) => [name, i + 1])),
  $ImportKindIdToLabel: IMPORTS,
  $resolvePromiseWithFirstResolvingFunctionCallCheck: binding.resolvePromise,
  $rejectPromiseWithFirstResolvingFunctionCallCheck: binding.rejectPromise,
  $toClass(f, name, base) {
    const prototype = Object.create(base ? base.prototype : Object.prototype, { constructor: hidden(f) });
    if (base) Object.setPrototypeOf(f, base);
    Object.defineProperty(f, "prototype", hidden(prototype));
  },
});

// -- validators --

function validateFiniteNumber(v, name) {
  if (v === undefined || Number.isNaN(v)) return false;
  if (Number.isFinite(v)) return true;
  errors.expectNumber(v, name);
  throw errors.ERR_OUT_OF_RANGE(name, "a finite number", v);
}

let sqlite;
const natives = (exports.$natives = {
  arch: binding.arch,
  get createJSSQLStatementConstructor() {
    return (sqlite ??= binding.sqlite());
  },
  validateAbortSignal: errors.expectSignal,
  validateInteger: (v, name, least, most) => void errors.expectInteger(v, name, least, most),
  validateOneOf(v, name, all) {
    if (!Array.isArray(all)) throw badType("values", "Array", all);
    errors.expectOneOf(v, shown(name), all);
  },
  validateFiniteNumber,
  validateNumber: (v, name, least, most) => void errors.expectNumber(v, name, least ?? undefined, most ?? undefined),
  validateInt32: (v, name, least = -2147483648, most = 2147483647) => void errors.expectInteger(v, name, least, most),
  validateUint32: (v, name, isPositive) => void errors.expectInteger(v, name, isPositive ? 1 : 0, 4294967295),
  validateArray(v, name, least = 0) {
    errors.expectArray(v, name);
    if (v.length < least)
      throw withCode("ERR_INVALID_ARG_VALUE", `The argument '${errors.describe(name)}' must be longer than ${least}. Received ${shown(v, true)}`);
  },
  validateBuffer(v, name = "buffer") {
    if (v !== undefined && !ArrayBuffer.isView(v)) throw badType(name, ["Buffer", "TypedArray", "DataView"], v);
  },
  validateEncoding(data, encoding) {
    if (typeof encoding !== "string" || encoding.length !== 3 || encoding.toLowerCase() !== "hex") return;
    const length = types.isAnyArrayBuffer(data) ? data.byteLength : exports.$toLength(data?.length);
    if (length % 2 !== 0) throw errors.ERR_INVALID_ARG_VALUE("encoding", encoding, `is invalid for data of length ${length}`);
  },
  checkRangesOrGetDefault(v, name, least, most, otherwise) {
    if (!validateFiniteNumber(v, name)) return otherwise;
    if (v < least || v > most) throw errors.ERR_OUT_OF_RANGE(name, `>= ${least} and <= ${most}`, v);
    return v;
  },
  validateObject(v, name, options = 0) {
    const isFine =
      v === null ? options & 1 : typeof v === "function" ? options & 4 : Array.isArray(v) ? options & 2 : typeof v === "object";
    if (!isFine) throw badType(name, "object", v);
  },
  validatePort(port, name = "Port", allowsZero = true) {
    const isPort =
      (typeof port === "number" || (typeof port === "string" && port.trim() !== "")) && +port === +port >>> 0 && port <= 0xffff;
    if (isPort && (+port !== 0 || allowsZero)) return port | 0;
    throw withCode("ERR_SOCKET_BAD_PORT", `${shown(name)} should be ${allowsZero ? ">=" : ">"} 0 and < 65536. Received ${shown(port)}`);
  },
});

// -- the process --

Object.assign(natives, {
  jsFunctionReportUncaughtException: binding.reportError,
  jsFunctionTestEnvironmentModuleOfLastingRealm: () => binding.builtinThatLasts("internal/bun/test/environment"),
  isInPreload: () => binding.mocking().isInPreload(),
  jsFunctionIsFrameOfStoppedModuleGraph: binding.isFrameOfStoppedGraph,
  jsFunctionModuleGraphOfFrame: binding.graphOfFrame,
  jsFunctionModuleGraphFrameOfFrame: binding.graphFrameOfFrame,
  jsFunctionIsStandardOutputStream(v) {
    let isUnmade = false;
    for (const name of ["stdout", "stderr"]) {
      if (!("process" in globalThis)) throw new ReferenceError("process is not defined");
      const holder = globalThis.process;
      if (binding.isDeferred(holder, name)) isUnmade = true;
      else if (holder[name] === v) return true;
    }
    return isUnmade ? undefined : false;
  },
  setStdioBlocking: binding.setBlocking,
  makeProcessInheritFrom(proto) {
    try {
      const above = getPrototypeOf(require("process"));
      if (above !== null && above !== Object.prototype && !isPrototypeOf.call(proto, above)) setPrototypeOf(above, proto);
    } catch {}
  },
  jsSetAsyncHooksEnabled() {},
  jsSetDiagnosticsHook: binding.setDiagnosticsHook,
  get createOriginalRequireFunction() {
    return binding.originalRequire();
  },
  evaluateCommonJSModule: binding.evaluateCommonJSModule,
  jsObservePromise: binding.observePromise,
  showTicksToHooks() {
    const { tickInitHooks, newAsyncId } = require("internal/bun/async_hooks_tick");
    const run = ({ callback, args, frame }) => {
      binding.setAsyncContext(frame);
      if (args === undefined) return callback();
      const count = args.length;
      return count === 1 || count === 2 || count === 3 || count === 4 ? callback(...Array.from({ length: count }, (v, i) => args[i])) : callback(...args);
    };
    binding.showTicksTo((callback, args) => {
      if (tickInitHooks.length === 0) return false;
      const [tick, id] = [{ callback, args, frame: binding.asyncContext() }, newAsyncId()];
      for (const hook of tickInitHooks.slice()) {
        try {
          hook(id, "TickObject", 0, tick);
        } catch (e) {
          try {
            console.error(typeof e?.stack === "string" ? e.stack : e);
          } catch {}
          process.exit(1);
        }
      }
      binding.queueTick(run, tick);
      return true;
    });
  },
  uvTranslateSysError: errno => (errno <= 0 ? errno : -errno),
  etimedoutErrorCode: () => -110,
  enobufsErrorCode: () => -105,
  fileGeneration: () => (binding.hasTranslatedTests ? require("internal/bindings").bound("jest.fileGeneration")() : Bun.main),
  nodeTestMarkResult: (todo, done) => void (binding.hasTranslatedTests && require("internal/bindings").bound("jest.nodeTestMarkResult")(todo, done)),
  constructNativeReadable(stream) {
    const source = webStreams().sourceOf(stream);
    let wanted = 0;
    return Object.assign(new (require("internal/bun/webstreams_adapters")._ReadableFromWeb)({}, stream), {
      ref: () => void (wanted++ === 0 && source?.updateRef(true)),
      unref: () => void (wanted-- === 1 && source?.updateRef(false)),
    });
  },
  jsFunctionTransferToNativeReadableStream: stream => webStreams().takeSource(stream),
});
for (const name of ["kWriteStreamFastPath", "writableFromFileSink"]) lazily(name, () => require("internal/bun/fs/streams")[name]);
for (const name of "emitHandleIPCMessage onInternalMessageChild onInternalMessagePrimary sendHelperPrimary setRef channelIgnoreOneDisconnectEventListener".split(" ")) {
  lazily(name, () => require("internal/ipc").natives[name]);
}
lazily("fs", () => binding.fs());
for (const name of ["stringToFlagsForTesting", "rmOptionsForTesting", "assertEncodingValid"]) lazily(name, () => binding.fs()[name]);
for (const name of ["clusterRawBind", "clusterValidateFd", "clusterCloseHandle"]) lazily(name, () => binding[name]);
natives.dgramIsFdAdopted = fd => binding.net().datagrams.dgramIsFdAdopted(fd);
lazily("createNodeFetchInternalBinding", () => [Response, Request, Blob, Headers, FormData, File]);
lazily("createUndiciInternalBinding", () => [
  Response,
  Request,
  Headers,
  FormData,
  File,
  URL,
  AbortSignal,
  URLSearchParams,
  WebSocket,
  CloseEvent,
  ErrorEvent,
  MessageEvent,
]);
lazily("createNodeURLBinding", () => {
  const { domainToASCII, domainToUnicode, idnaToASCII } = require("internal/whatwg-url");
  return [domainToASCII, domainToUnicode, idnaToASCII];
});
lazily("createNodeICUBinding", () => ({
  toASCII(domain, isLenient) {
    const ascii = binding.urls().idnaToASCII((domain = `${domain}`));
    if (ascii !== "" || domain === "") return ascii;
    if (!isLenient) throw withCode("ERR_INVALID_ARG_VALUE", "Cannot convert name to ASCII");
    return require("punycode").toASCII(domain.toLowerCase());
  },
  toUnicode: domain => binding.urls().idnaToUnicode(binding.urls().idnaToASCII(domain) || domain),
}));
for (const name of "cpus freemem getPriority homedir hostCpuCount hostname listLater loadavg networkInterfaces release setPriority totalmem uptime userInfo version".split(
  " ",
)) {
  lazily(name, () => require("internal/os")[name]);
}
lazily("createNodeWorkerThreadsBinding", () => {
  const { thread, Worker } = require("internal/workers");
  const m = require("internal/messages");
  return [
    thread.data,
    thread.id,
    m.receiveMessageOnPort,
    thread.environmentData,
    thread.name,
    m.isActive,
    o => binding.mark(o, true),
    binding.isUntransferable,
    o => binding.mark(o, false),
    todo => thread.whenLoaded.push(todo),
    thread.isNode,
    port => m.held.add((m.parentPort = port)),
    ports => (binding.stdioPorts = ports),
    m.MessagePort,
    m.MessageChannel,
    require("internal/broadcasts").BroadcastChannel,
    Worker,
  ];
});
for (const name of ["crc32", "NativeZlib", "NativeBrotli", "NativeZstd"]) lazily(name, () => binding.zlib()[name]);
for (const name of ["mysql", "postgres"]) {
  const connect = errors.unsupported("Bun.SQL with " + name);
  lazily(name, () =>
    binding.hasTranslated
      ? require("internal/bindings").bound(name + ".binding")
      : { init() {}, createConnection: connect, createQuery: connect },
  );
}
for (const name of ["readIndex", "openIndex", "openIndexSync", "createMember", "createEncoder", "createWriter"]) {
  lazily(name, () => (binding.hasTranslated ? require("internal/bindings").bound("node_zip_binding." + name) : errors.unsupported("zip")));
}
for (const name of ["setConfigPlugins", "isRestart", "restartProcess", "isRestarting", "setPages", "checkFramework"]) {
  lazily(name, () => require("internal/bindings").bound("bake_plugins." + name));
}
let histograms;
function ofHistograms() {
  if (histograms !== undefined) return histograms;
  const { inspectCustom } = require("internal/bun/histogram");
  const { [Symbol.dispose]: dispose } = { [Symbol.dispose]() { this.disable(); } };
  const inspect = Object.defineProperty(inspectCustom, "name", { __proto__: null, value: "[nodejs.util.inspect.custom]" });
  return (histograms = binding.newHistograms(inspect, dispose));
}
exports.ofHistograms = ofHistograms;
natives.createRecordable = (lowest, highest, figures) => ofHistograms().createRecordable(lowest, highest, figures);
natives.createInterval = resolution => ofHistograms().createInterval(resolution);
natives.isHistogram = binding.isHistogram;
natives.monotonicNowMs = () => binding.nanoseconds() / 1e6;
natives.hotReloadGeneration = () => 0;
lazily("jsFunctionPostMessage", () => require("internal/workers").postMessage);
lazily("createJSMIMEBinding", () => require("internal/mime"));
Object.assign(natives, {
  createNodeV8Binding: {
    isStringOneByteRepresentation: text => (errors.expectString(text, "content"), binding.hasOneByteUnits(text)),
    startGCProfiler: binding.startGCProfiler,
    stopGCProfiler: binding.stopGCProfiler,
    discardGCProfiler: binding.discardGCProfiler,
  },
  jsFunctionSetNewContextsHaveGC: yes => void binding.keep("exposesGc", yes),
});
lazily("createBunTTYFunctions", () => require("internal/tty-wrap").functions);
lazily("createNodeVMBinding", () => require("internal/vm-natives"));

// -- assert, util --

for (const name of ["diffNumbers", "iteratorDetails", "myersDiff", "parseArgs", "parseEnv", "printMyersDiff", "printSimpleMyersDiff"]) {
  natives[name] = binding[name];
}
for (const name of ["extractedSplitNewLinesFastPathStringsOnly", "parseQuery", "strEscape", "stringifyQuery"]) natives[name] = binding[name];
if (binding.hasTranslated) {
  natives.diffNumbers = (actual, expected) => {
    const hunks = [];
    let [x, y, isOpen] = [0, 0, false];
    for (const { added, removed, count } of require("internal/bindings").bound("DiffObject.arrays")([...actual], [...expected])) {
      if (!isOpen && (added || removed)) hunks.push(x, x, y, y);
      isOpen = added || removed;
      if (!added) x += count;
      if (!removed) y += count;
      if (isOpen) hunks.splice(-3, 3, x, hunks.at(-2), y);
    }
    return hunks;
  };
}
const errorMap = () => exports.$processBindingConstants.errorMap();
Object.defineProperty(natives, "createStreamIterEnabledFlag", { __proto__: null, get: () => binding.execArgv.includes("--experimental-stream-iter") });
Object.assign(natives, {
  internalErrorEntries: () => [...errorMap()].map(([code, [name]]) => ({ code, name })),
  internalErrorName: n => errorMap().get(n)?.[0] ?? `Unknown system error ${n}`,
  jsEventTargetGetEventListenersCount: (target, type) => require("internal/web").listenersOf(target, type)?.length,
  jsFunctionNodeEventsGetEventListeners(target, type) {
    const all = require("internal/web").listenersOf(target, type);
    if (all === undefined) throw errors.withCode("ERR_INVALID_ARG_TYPE", "ERR_INVALID_ARG_TYPE: first argument must be of type EventEmitter");
    return all;
  },
  jsFunctionBunStringWidth: binding.stringWidth,
  jsFunctionGetOwnNonIndexProperties(o, filter) {
    const keys = binding.namedKeys(o, (filter & 2) === 0);
    return filter < 8 ? keys : keys.filter(key => (filter & (typeof key === "symbol" ? 16 : 8)) === 0);
  },
  jsFunctionIsDeepStrictEqual: binding.jsFunctionIsDeepStrictEqual,
  jsFunctionIsError(v) {
    if (Object(v) !== v) return false;
    if (binding.isErrorInstance(v) || binding.dataOf(v, Symbol.toStringTag) === "Error") return true;
    return binding.isErrorInstance((v = Object.getPrototypeOf(v))) || binding.isErrorPrototype(v);
  },
  jsFunctionIsMapIterator: types.isMapIterator,
  jsFunctionIsSetIterator: types.isSetIterator,
  jsFunctionPartialDeepStrictEqual: binding.partialDeepStrictEqual,
});

// -- inspector --

Object.assign(natives, {
  jsFunction_openNodeInspector: url => require("internal/inspector").open(url),
  jsFunction_waitForNodeInspectorConnection: () => require("internal/inspector").wait(),
  jsFunction_postNodeInspectorControl: message => require("internal/inspector").control(message),
  jsFunction_startPreciseCoverage: () => (binding.mocking().enableCoverage(), binding.coverage().start()),
  jsFunction_stopPreciseCoverage() {},
  jsFunction_isCPUProfilerRunning: binding.isSampling,
  jsFunction_setCPUSamplingInterval: n => require("internal/profiles").setCPUSamplingInterval(n),
  jsFunction_startCPUProfiler: binding.startSampling,
  jsFunction_stopCPUProfiler: () => require("internal/profiles").stopCPUProfiler(),
  jsFunction_collectPreciseCoverage() {
    const named = ([scriptId, url, sourceLength, blocks, functions]) => ({ url, scriptId, sourceLength, blocks, functions });
    return JSON.stringify(binding.coverage().collect()?.map(named)) ?? null;
  },
  jsFunction_closeNodeInspector: () => require("internal/inspector").close(),
});

// -- crypto --

lazily("crypto", () => require("internal/crypto-basics").natives);
lazily("timingSafeEqual", () => natives.crypto.timingSafeEqual);
lazily("createNodeCryptoBinding", () => {
  const parts = ["basics", "keys", "signatures", "agreement"].map(name => require("internal/crypto-" + name).natives);
  return Object.assign({ X509Certificate: require("internal/certificates").X509Certificate }, ...parts);
});
Object.assign(natives, {
  normalizeEncoding: name =>
    name == null || name === ""
      ? "utf8"
      : Buffer.isEncoding(name)
        ? new (require("string_decoder").StringDecoder)(name).encoding
        : undefined,
});
Object.defineProperty(exports, "$processBindingConstants", { __proto__: null, get: () => require("constants")[binding.privateName("groups")], enumerable: true });
