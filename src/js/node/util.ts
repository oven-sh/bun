// Hardcoded module "node:util"
const types = require("node:util/types");
const { promisify } = require("internal/promisify");
const {
  validateString,
  validateOneOf,
  validateBoolean,
  validateObject,
  validateInteger,
} = require("internal/validators");
const {
  resistStopPropagation,
  ErrnoException,
  ExceptionWithHostPort,
  kEmptyObject,
  loaded,
} = require("internal/shared");
const { MIMEType, MIMEParams } = require("internal/util/mime");
const { deprecate: internalDeprecate } = require("internal/util/deprecate");

const internalErrorName: (err: number) => string = $bindgen("node_util_binding.bind.ts", "internalErrorName");
const internalErrorEntries: () => { code: number; name: string }[] = $bindgen(
  "node_util_binding.bind.ts",
  "internalErrorEntries",
);
const parseEnvContent: (content: string) => Record<string, string> = $bindgen("node_util_binding.bind.ts", "parseEnv");

function parseEnv(content: string): Record<string, string> {
  return Object.setPrototypeOf(parseEnvContent(content), null);
}

const NumberIsSafeInteger = Number.isSafeInteger;
const ObjectKeys = Object.keys;
const ObjectGetOwnPropertyNames = Object.getOwnPropertyNames;
const { SafeMap } = require("internal/primordials");
const RegExpPrototypeExec = RegExp.prototype.exec;

type InspectModule = $BunModules["internal/util/inspect"];

interface UtilModule {
  _errnoException: typeof _errnoException;
  _exceptionWithHostPort: typeof _exceptionWithHostPort;
  _extend: typeof _extend;
  callbackify: typeof callbackify;
  convertProcessSignalToExitCode: typeof convertProcessSignalToExitCode;
  debug: typeof debuglog;
  debuglog: typeof debuglog;
  deprecate: typeof deprecate;
  format: InspectModule["format"];
  styleText: typeof styleText;
  formatWithOptions: InspectModule["formatWithOptions"];
  getCallSites: typeof getCallSites;
  getSystemErrorMap: typeof getSystemErrorMap;
  getSystemErrorName: typeof getSystemErrorName;
  getSystemErrorMessage: typeof getSystemErrorMessage;
  inherits: typeof inherits;
  inspect: InspectModule["inspect"];
  isDeepStrictEqual: typeof isDeepStrictEqual;
  isPartialDeepStrictEqual: typeof isPartialDeepStrictEqual;
  markPromiseAsHandled: typeof markPromiseAsHandled;
  promisify: typeof promisify;
  setTraceSigInt: typeof setTraceSigInt;
  stripVTControlCharacters: InspectModule["stripVTControlCharacters"];
  toUSVString: typeof toUSVString;
  transferableAbortSignal: typeof transferableAbortSignal;
  transferableAbortController: typeof transferableAbortController;
  aborted: typeof aborted;
  types: typeof types;
  parseEnv: typeof parseEnv;
  parseArgs: typeof parseArgs;
  TextDecoder: typeof TextDecoder;
  TextEncoder: typeof TextEncoder;
  MIMEType: typeof MIMEType;
  MIMEParams: typeof MIMEParams;
  diff: typeof diff;
  debounce: $BunModules["internal/util/debounce"];
  throttle: $BunModules["internal/util/throttle"];
  isArray: typeof $isArray;
  isBoolean: typeof isBoolean;
  isBuffer: typeof isBuffer;
  isNull: typeof isNull;
  isNullOrUndefined: typeof isNullOrUndefined;
  isNumber: typeof isNumber;
  isString: typeof isString;
  isSymbol: typeof isSymbol;
  isUndefined: typeof isUndefined;
  isRegExp: typeof isRegExp;
  isObject: typeof isObject;
  isDate: typeof isDate;
  isError: typeof isError;
  isFunction: typeof isFunction;
  isPrimitive: typeof isPrimitive;
  log: typeof log;
}

function deprecate(fn, msg: string, code?: string, { modifyPrototype }: { modifyPrototype?: boolean } = kEmptyObject) {
  return internalDeprecate(fn, msg, code, modifyPrototype);
}

function isBuffer(value) {
  return Buffer.isBuffer(value);
}
function isFunction(value) {
  return typeof value === "function";
}

// Node semantics (includes the [[Prototype]] identity check Bun.deepEquals omits) plus the
// skipPrototype third argument, which is public API in node v26.3.0 (fn.length === 3).
// https://github.com/nodejs/node/blob/main/lib/internal/util/comparisons.js
const { isDeepStrictEqual, isPartialStrictEqual: isPartialDeepStrictEqual } = require("internal/util/comparisons");

function markPromiseAsHandled(promise: Promise<unknown>) {
  if (!$isPromise(promise)) {
    throw $ERR_INVALID_ARG_TYPE("promise", ["Promise"], promise);
  }
  $pokePromiseAsHandled(promise);
}

function _exceptionWithHostPort(err: number, syscall: string, address: string, port?: number, additional?: string) {
  const error = new ExceptionWithHostPort(err, syscall, address, port, additional);
  Error.captureStackTrace(error, _exceptionWithHostPort);
  return error;
}

const parseArgs = $bindgen("parse_args.bind.ts", "parseArgs");

loaded.NODE_DEBUG = Bun.env.NODE_DEBUG ?? "";

function debuglog(set: string, cb?: (fn: (...args: unknown[]) => void) => void) {
  return require("internal/util/debuglog").debuglog(set, cb);
}

function isBoolean(arg) {
  return typeof arg === "boolean";
}

function isNull(arg) {
  return arg === null;
}

function isNullOrUndefined(arg) {
  return arg == null;
}

function isNumber(arg) {
  return typeof arg === "number";
}

function isString(arg) {
  return typeof arg === "string";
}

function isSymbol(arg) {
  return typeof arg === "symbol";
}
function isUndefined(arg) {
  return arg === void 0;
}
var isRegExp = types.isRegExp;
function isObject(arg) {
  return typeof arg === "object" && arg !== null;
}
var isDate = types.isDate;
var isError = $newCppFunction("NodeUtilTypesModule.cpp", "jsFunctionIsError", 1);
function isPrimitive(arg) {
  return (
    arg === null ||
    typeof arg === "boolean" ||
    typeof arg === "number" ||
    typeof arg === "string" ||
    typeof arg === "symbol" ||
    typeof arg === "undefined"
  );
}
function pad(n: number) {
  return n < 10 ? "0" + n.toString(10) : n.toString(10);
}
var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function timestamp() {
  var d = new Date();
  var time = [pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join(":");
  return [d.getDate(), months[d.getMonth()], time].join(" ");
}
var log = function log() {
  console.log(
    "%s - %s",
    timestamp(),
    require("internal/util/inspect").format.$apply(undefined, arguments as unknown as unknown[]),
  );
};
var inherits = function inherits(ctor, superCtor) {
  if (ctor === undefined || ctor === null) {
    throw $ERR_INVALID_ARG_TYPE("ctor", "function", ctor);
  }

  if (superCtor === undefined || superCtor === null) {
    throw $ERR_INVALID_ARG_TYPE("superCtor", "function", superCtor);
  }

  const superCtorPrototype = superCtor.prototype;
  if (superCtorPrototype === undefined) {
    throw $ERR_INVALID_ARG_TYPE("superCtor.prototype", "object", superCtorPrototype);
  }
  Object.defineProperty(ctor, "super_", {
    // @ts-ignore
    __proto__: null,
    value: superCtor,
    writable: true,
    configurable: true,
  });
  Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
};
var _extend = function (origin, add) {
  if (!add || !isObject(add)) return origin;
  var keys = Object.keys(add);
  var i = keys.length;
  while (i--) {
    origin[keys[i]] = add[keys[i]];
  }
  return origin;
};

interface FalsyValueRejectionError extends Error {
  reason?: unknown;
}

function callbackifyOnRejected(reason: unknown, cb: (reason: unknown) => void) {
  if (!reason) {
    const newReason: FalsyValueRejectionError = $ERR_FALSY_VALUE_REJECTION("Promise was rejected with falsy value");
    newReason.reason = reason;
    Error.captureStackTrace(newReason, callbackifyOnRejected);
    reason = newReason;
  }
  return cb(reason);
}
function callbackify(original: (this: unknown, ...args: unknown[]) => Promise<unknown>) {
  const { validateFunction } = require("internal/validators");
  validateFunction(original, "original");

  // We DO NOT return the promise as it gives the user a false sense that
  // the promise is actually somehow related to the callback's execution
  // and that the callback throwing will reject the promise.
  function callbackified(...args) {
    const maybeCb = Array.prototype.pop.$call(args);
    validateFunction(maybeCb, "last argument");
    const cb = Function.prototype.bind.$call(maybeCb, this);
    // In true node style we process the callback on `nextTick` with all the
    // implications (stack, `uncaughtException`, `async_hooks`)
    original.$apply(this, args).then(
      ret => process.nextTick(cb, null, ret),
      rej => process.nextTick(callbackifyOnRejected, rej, cb),
    );
  }

  const descriptors = Object.getOwnPropertyDescriptors(original);
  // It is possible to manipulate a functions `length` or `name` property. This
  // guards against the manipulation.
  if (typeof descriptors.length.value === "number") {
    descriptors.length.value++;
  }
  if (typeof descriptors.name.value === "string") {
    descriptors.name.value += "Callbackified";
  }
  const propertiesValues = Object.values(descriptors);
  for (let i = 0; i < propertiesValues.length; i++) {
    // We want to use null-prototype objects to not rely on globally mutable
    // %Object.prototype%.
    Object.setPrototypeOf(propertiesValues[i], null);
  }
  Object.defineProperties(callbackified, descriptors);
  return callbackified;
}
var toUSVString = input => {
  return (input + "").toWellFormed();
};

const kEscape = "\u001b[";
const kEscapeEnd = "m";
const kDimCode = 2;
const kBoldCode = 1;
const kHexCloseSeq = kEscape + "39" + kEscapeEnd;
const kHexStyleCacheMax = 256;

// Matches #RGB or #RRGGBB
const hexColorRegExp = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

interface TextStyle {
  __proto__: null;
  openSeq: string;
  closeSeq: string;
  keepClose?: boolean;
}

let styleCache: Record<string, TextStyle> | undefined;
let hexStyleCache: Map<string, TextStyle> | undefined;

function getHexStyleCache() {
  hexStyleCache ??= new SafeMap() as Map<string, TextStyle>;
  return hexStyleCache;
}

function getStyleCache() {
  if (styleCache === undefined) {
    styleCache = { __proto__: null } as unknown as Record<string, TextStyle>;
    const colors = require("internal/util/inspect").inspect.colors;
    for (const key of ObjectGetOwnPropertyNames(colors)) {
      const codes = colors[key];
      if (codes) {
        const openNum = codes[0];
        const closeNum = codes[1];
        styleCache[key] = {
          __proto__: null,
          openSeq: kEscape + openNum + kEscapeEnd,
          closeSeq: kEscape + closeNum + kEscapeEnd,
          keepClose: openNum === kDimCode || openNum === kBoldCode,
        };
      }
    }
  }
  return styleCache;
}

function hexToRgb(hex: string) {
  let hexStr: string;
  if (hex.length === 4) {
    hexStr = hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
  } else if (hex.length === 7) {
    hexStr = hex.slice(1);
  } else {
    throw $ERR_OUT_OF_RANGE("hex", "#RGB or #RRGGBB", hex);
  }

  return Buffer.from(hexStr, "hex");
}

function getHexStyle(hex: string) {
  const cache = getHexStyleCache();
  const cached = cache.get(hex);
  if (cached !== undefined) return cached;
  const rgb = hexToRgb(hex);
  const style: TextStyle = {
    __proto__: null,
    openSeq: kEscape + `38;2;${rgb[0]};${rgb[1]};${rgb[2]}` + kEscapeEnd,
    closeSeq: kHexCloseSeq,
  };
  if (cache.size >= kHexStyleCacheMax) {
    cache.delete(cache.keys().next().value!);
  }
  cache.set(hex, style);
  return style;
}

function replaceCloseCode(str: string, closeSeq: string, openSeq: string, keepClose: boolean | undefined) {
  const closeLen = closeSeq.length;
  let index = str.indexOf(closeSeq);
  if (index === -1) return str;

  let result = "";
  let lastIndex = 0;
  const replacement = keepClose ? closeSeq + openSeq : openSeq;

  do {
    const afterClose = index + closeLen;
    if (afterClose < str.length) {
      result += str.slice(lastIndex, index) + replacement;
      lastIndex = afterClose;
    } else {
      break;
    }
    index = str.indexOf(closeSeq, lastIndex);
  } while (index !== -1);

  return result + str.slice(lastIndex);
}

function styleText(format, text, options) {
  const validateStream = options?.validateStream ?? true;
  const cache = getStyleCache();

  // Fast path: single format string with validateStream=false
  if (!validateStream && typeof format === "string" && typeof text === "string") {
    if (format === "none") return text;
    const style = cache[format];
    if (style !== undefined) {
      const processed = replaceCloseCode(text, style.closeSeq, style.openSeq, style.keepClose);
      return style.openSeq + processed + style.closeSeq;
    }

    if (format[0] === "#") {
      let hexStyle = getHexStyleCache().get(format);
      if (hexStyle === undefined && RegExpPrototypeExec.$call(hexColorRegExp, format) !== null) {
        hexStyle = getHexStyle(format);
      }
      if (hexStyle !== undefined) {
        const processed = replaceCloseCode(text, hexStyle.closeSeq, hexStyle.openSeq, false);
        return hexStyle.openSeq + processed + hexStyle.closeSeq;
      }
    }
  }

  validateString(text, "text");
  if (options !== undefined) {
    validateObject(options, "options");
  }
  validateBoolean(validateStream, "options.validateStream");

  let skipColorize;
  if (validateStream) {
    const stream = options?.stream ?? process.stdout;
    const { isNodeStream, isReadableStream, isWritableStream } = require("internal/streams/utils");
    if (!isReadableStream(stream) && !isWritableStream(stream) && !isNodeStream(stream)) {
      throw $ERR_INVALID_ARG_TYPE("stream", ["ReadableStream", "WritableStream", "Stream"], stream);
    }
    skipColorize = !require("internal/util/colors").shouldColorize(stream);
  }

  const formatArray = $isJSArray(format) ? format : [format];

  let openCodes = "";
  let closeCodes = "";
  let processedText = text;

  for (const key of formatArray) {
    if (key === "none") continue;

    if (typeof key === "string" && key[0] === "#") {
      let hexStyle = getHexStyleCache().get(key);
      if (hexStyle === undefined) {
        if (RegExpPrototypeExec.$call(hexColorRegExp, key) === null) {
          throw $ERR_INVALID_ARG_VALUE("format", key, "must be a valid hex color (#RGB or #RRGGBB)");
        }
        if (skipColorize) continue;
        hexStyle = getHexStyle(key);
      } else if (skipColorize) {
        continue;
      }
      openCodes += hexStyle.openSeq;
      closeCodes = hexStyle.closeSeq + closeCodes;
      processedText = replaceCloseCode(processedText, hexStyle.closeSeq, hexStyle.openSeq, false);
      continue;
    }

    const style = cache[key];
    if (style === undefined) {
      validateOneOf(key, "format", ObjectGetOwnPropertyNames(require("internal/util/inspect").inspect.colors));
    }
    openCodes += style.openSeq;
    closeCodes = style.closeSeq + closeCodes;
    processedText = replaceCloseCode(processedText, style.closeSeq, style.openSeq, style.keepClose);
  }

  if (skipColorize) return text;

  return `${openCodes}${processedText}${closeCodes}`;
}

function getSystemErrorName(err: any) {
  if (typeof err !== "number") throw $ERR_INVALID_ARG_TYPE("err", "number", err);
  if (err >= 0 || !NumberIsSafeInteger(err)) throw $ERR_OUT_OF_RANGE("err", "a negative integer", err);
  return internalErrorName(err);
}

// libuv's uv_strerror() messages keyed by error name (target-independent).
// The per-target codes come from the native uv_e table (internalErrorEntries).
const uvErrorMessages = {
  __proto__: null,
  E2BIG: "argument list too long",
  EACCES: "permission denied",
  EADDRINUSE: "address already in use",
  EADDRNOTAVAIL: "address not available",
  EAFNOSUPPORT: "address family not supported",
  EAGAIN: "resource temporarily unavailable",
  EAI_ADDRFAMILY: "address family not supported",
  EAI_AGAIN: "temporary failure",
  EAI_BADFLAGS: "bad ai_flags value",
  EAI_BADHINTS: "invalid value for hints",
  EAI_CANCELED: "request canceled",
  EAI_FAIL: "permanent failure",
  EAI_FAMILY: "ai_family not supported",
  EAI_MEMORY: "out of memory",
  EAI_NODATA: "no address",
  EAI_NONAME: "unknown node or service",
  EAI_OVERFLOW: "argument buffer overflow",
  EAI_PROTOCOL: "resolved protocol is unknown",
  EAI_SERVICE: "service not available for socket type",
  EAI_SOCKTYPE: "socket type not supported",
  EALREADY: "connection already in progress",
  EBADF: "bad file descriptor",
  EBUSY: "resource busy or locked",
  ECANCELED: "operation canceled",
  ECHARSET: "invalid Unicode character",
  ECONNABORTED: "software caused connection abort",
  ECONNREFUSED: "connection refused",
  ECONNRESET: "connection reset by peer",
  EDESTADDRREQ: "destination address required",
  EEXIST: "file already exists",
  EFAULT: "bad address in system call argument",
  EFBIG: "file too large",
  EHOSTUNREACH: "host is unreachable",
  EINTR: "interrupted system call",
  EINVAL: "invalid argument",
  EIO: "i/o error",
  EISCONN: "socket is already connected",
  EISDIR: "illegal operation on a directory",
  ELOOP: "too many symbolic links encountered",
  EMFILE: "too many open files",
  EMSGSIZE: "message too long",
  ENAMETOOLONG: "name too long",
  ENETDOWN: "network is down",
  ENETUNREACH: "network is unreachable",
  ENFILE: "file table overflow",
  ENOBUFS: "no buffer space available",
  ENODEV: "no such device",
  ENOENT: "no such file or directory",
  ENOMEM: "not enough memory",
  ENONET: "machine is not on the network",
  ENOPROTOOPT: "protocol not available",
  ENOSPC: "no space left on device",
  ENOSYS: "function not implemented",
  ENOTCONN: "socket is not connected",
  ENOTDIR: "not a directory",
  ENOTEMPTY: "directory not empty",
  ENOTSOCK: "socket operation on non-socket",
  ENOTSUP: "operation not supported on socket",
  EOVERFLOW: "value too large for defined data type",
  EPERM: "operation not permitted",
  EPIPE: "broken pipe",
  EPROTO: "protocol error",
  EPROTONOSUPPORT: "protocol not supported",
  EPROTOTYPE: "protocol wrong type for socket",
  ERANGE: "result too large",
  EROFS: "read-only file system",
  ESHUTDOWN: "cannot send after transport endpoint shutdown",
  ESPIPE: "invalid seek",
  ESRCH: "no such process",
  ETIMEDOUT: "connection timed out",
  ETXTBSY: "text file is busy",
  EXDEV: "cross-device link not permitted",
  UNKNOWN: "unknown error",
  EOF: "end of file",
  ENXIO: "no such device or address",
  EMLINK: "too many links",
  EHOSTDOWN: "host is down",
  EREMOTEIO: "remote I/O error",
  ENOTTY: "inappropriate ioctl for device",
  EFTYPE: "inappropriate file type or format",
  EILSEQ: "illegal byte sequence",
  ESOCKTNOSUPPORT: "socket type not supported",
  ENODATA: "no data available",
  EUNATCH: "protocol driver not attached",
  ENOEXEC: "exec format error",
};

let uvErrmap: Map<number, [string, string]> | undefined;
function getUvErrmap() {
  if (uvErrmap === undefined) {
    uvErrmap = new Map();
    const entries = internalErrorEntries();
    for (let i = 0; i < entries.length; i++) {
      const { code, name } = entries[i];
      if (!uvErrmap.has(code)) uvErrmap.set(code, [name, uvErrorMessages[name] ?? name]);
    }
  }
  return uvErrmap;
}

function getSystemErrorMap() {
  // Fresh Map with fresh entry arrays: node's binding materialises a new map
  // per call, and callers may mutate the [name, message] pairs.
  const copy = new Map();
  for (const [code, entry] of getUvErrmap()) {
    copy.set(code, [entry[0], entry[1]]);
  }
  return copy;
}

function getSystemErrorMessage(err: any) {
  if (typeof err !== "number") throw $ERR_INVALID_ARG_TYPE("err", "number", err);
  if (err >= 0 || !NumberIsSafeInteger(err)) throw $ERR_OUT_OF_RANGE("err", "a negative integer", err);
  const entry = getUvErrmap().get(err);
  return entry !== undefined ? entry[1] : `Unknown system error ${err}`;
}

function _errnoException(err: any, syscall: string, original?: string) {
  // ErrnoException validates err via getSystemErrorName (type + range) and
  // builds node's exact `${syscall} ${code}[ ${original}]` shape.
  return new ErrnoException(err, syscall, original);
}

interface CallSiteObject {
  functionName: string;
  scriptId: string;
  scriptName: string;
  lineNumber: number;
  columnNumber: number;
  column: number;
}

function prepareCallSites(_err: Error, callSites: NodeJS.CallSite[]) {
  const result: CallSiteObject[] = [];
  for (let i = 0; i < callSites.length; i++) {
    const callSite = callSites[i];
    // node exposes the column under both names.
    const columnNumber = callSite.getColumnNumber() ?? 0;
    result.push({
      functionName: callSite.getFunctionName() ?? "",
      scriptId: `${callSite.getScriptId()}`,
      scriptName: callSite.getFileName() ?? "",
      lineNumber: callSite.getLineNumber() ?? 0,
      columnNumber,
      column: columnNumber,
    });
  }
  return result;
}

function reconstructCallSite(callSite: CallSiteObject) {
  const { scriptName, lineNumber, columnNumber } = callSite;
  const sourceMap = require("node:module").findSourceMap(scriptName);
  if (!sourceMap) return;
  const entry = sourceMap.findEntry(lineNumber - 1, columnNumber - 1);
  if (!entry?.originalSource) return;
  return {
    functionName: entry.name || callSite.functionName,
    scriptName: entry.originalSource,
    lineNumber: entry.originalLine + 1,
    column: entry.originalColumn + 1,
    columnNumber: entry.originalColumn + 1,
  } as Omit<CallSiteObject, "scriptId"> as CallSiteObject;
}

function validateSourceMapOption(options) {
  const { sourceMap } = options;
  if (sourceMap !== undefined) {
    validateBoolean(sourceMap, "options.sourceMap");
  }
}

function diff(actual, expected) {
  return require("internal/util/diff").diff(actual, expected);
}

function getCallSites(frameCount = 10, options) {
  // If options is not provided check if frameCount is an object
  if (options === undefined) {
    if (typeof frameCount === "object" && frameCount !== null) {
      // If frameCount is an object, it is the options object
      options = frameCount;
      validateObject(options, "options");
      validateSourceMapOption(options);
      frameCount = 10;
    } else {
      options = {};
    }
  } else {
    validateObject(options, "options");
    validateSourceMapOption(options);
  }

  // Using kDefaultMaxCallStackSizeToCapture as reference
  validateInteger(frameCount, "frameCount", 1, 200);

  // Capture with our own prepareStackTrace so a user-installed
  // Error.prepareStackTrace is never invoked, and so Error.stackTraceLimit
  // does not influence the number of frames returned.
  const target: { stack?: CallSiteObject[] } = {};
  let callSites: CallSiteObject[];
  const savedPrepareStackTrace = Error.prepareStackTrace;
  const savedStackTraceLimit = Error.stackTraceLimit;
  try {
    Error.prepareStackTrace = prepareCallSites;
    // User code may have made stackTraceLimit non-writable; best-effort so the
    // capture still runs and prepareStackTrace is always restored.
    try {
      Error.stackTraceLimit = frameCount;
    } catch {}
    Error.captureStackTrace(target, getCallSites);
    callSites = target.stack!;
  } finally {
    Error.prepareStackTrace = savedPrepareStackTrace;
    try {
      Error.stackTraceLimit = savedStackTraceLimit;
    } catch {}
  }
  if (options.sourceMap === true || (process.sourceMapsEnabled && options.sourceMap !== false)) {
    for (let i = 0; i < callSites.length; i++) {
      callSites[i] = reconstructCallSite(callSites[i]) ?? callSites[i];
    }
  }
  return callSites;
}

let lazySignals;
function getSignals() {
  lazySignals ??= require("node:os").constants.signals;
  return lazySignals;
}

function convertProcessSignalToExitCode(signalCode) {
  const signals = getSignals();
  validateOneOf(signalCode, "signalCode", ObjectKeys(signals));

  // POSIX standard: exit code for signal termination is 128 + signal number.
  return 128 + signals[signalCode];
}

let lazyAbortedRegistry: FinalizationRegistry<{
  ref: WeakRef<AbortSignal>;
  listener: (...args: any[]) => void;
}>;
function onAbortedCallback(promise: Promise<void>) {
  lazyAbortedRegistry.unregister(promise);

  $resolvePromiseWithFirstResolvingFunctionCallCheck(promise, undefined);
}

// Its own function so the listener's scope holds `promise` and not aborted()'s `resource`. Not
// onAbortedCallback.bind(): that looks up `bind` on Function.prototype, which user code can replace.
function createAbortedListener(promise: Promise<void>) {
  return () => onAbortedCallback(promise);
}

async function aborted(signal: AbortSignal, resource: object) {
  if (!$isObject(signal) || !(signal instanceof AbortSignal)) {
    const error: TypeError & { code?: string } = new TypeError("signal is not of type AbortSignal.");
    error.code = "ERR_INVALID_ARG_TYPE";
    throw error;
  }
  if (!$isObject(resource)) throw $ERR_INVALID_ARG_TYPE("resource", "object", resource);
  if (signal.aborted) return;

  const promise = $newPromise<void>();
  const listener = createAbortedListener(promise);
  signal.addEventListener("abort", listener, resistStopPropagation({ __proto__: null, once: true }));

  if (!lazyAbortedRegistry) {
    lazyAbortedRegistry = new FinalizationRegistry(({ ref, listener }) => {
      const signal = ref.deref();
      if (signal) signal.removeEventListener("abort", listener);
    });
  }

  // When the resource is garbage collected, clear the listener from the
  // AbortSignal so we do not cause the AbortSignal itself to leak (AbortSignal
  // keeps alive until it is signaled).
  lazyAbortedRegistry.register(
    resource,
    {
      ref: new WeakRef(signal),
      listener,
    },
    promise,
  );

  return promise;
}

function transferableAbortSignal(signal: AbortSignal) {
  return require("internal/abort_controller").transferableAbortSignal(signal);
}

function transferableAbortController() {
  return require("internal/abort_controller").transferableAbortController();
}

function setTraceSigInt(enable) {
  // Node validates the argument before the worker check (lib/util.js), so a
  // bad type throws ERR_INVALID_ARG_TYPE even inside a worker.
  validateBoolean(enable, "enable");
  if (!Bun.isMainThread) {
    // Matches node's ERR_WORKER_UNSUPPORTED_OPERATION('Calling util.setTraceSigInt').
    throw $ERR_WORKER_UNSUPPORTED_OPERATION("Calling util.setTraceSigInt is not supported in workers");
  }
  // Node starts/stops a SIGINT watchdog that prints a stack trace when the
  // process is interrupted; bun does not implement the watchdog yet, so this
  // is accepted as a no-op on the main thread.
}

var cjs_exports: UtilModule = {
  // This is in order of `node --print 'Object.keys(util)'`
  _errnoException,
  _exceptionWithHostPort,
  _extend,
  callbackify,
  convertProcessSignalToExitCode,
  debug: debuglog,
  debuglog,
  deprecate,
  get format() {
    return require("internal/util/inspect").format;
  },
  set format(value) {
    Object.defineProperty(cjs_exports, "format", {
      __proto__: null,
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  },
  styleText,
  get formatWithOptions() {
    return require("internal/util/inspect").formatWithOptions;
  },
  set formatWithOptions(value) {
    Object.defineProperty(cjs_exports, "formatWithOptions", {
      __proto__: null,
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  },
  getCallSites,
  getSystemErrorMap,
  getSystemErrorName,
  getSystemErrorMessage,
  inherits,
  get inspect() {
    return require("internal/util/inspect").inspect;
  },
  set inspect(value) {
    Object.defineProperty(cjs_exports, "inspect", {
      __proto__: null,
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  },
  isDeepStrictEqual,
  isPartialDeepStrictEqual,
  markPromiseAsHandled,
  promisify,
  setTraceSigInt,
  get stripVTControlCharacters() {
    return require("internal/util/inspect").stripVTControlCharacters;
  },
  set stripVTControlCharacters(value) {
    Object.defineProperty(cjs_exports, "stripVTControlCharacters", {
      __proto__: null,
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  },
  toUSVString,
  transferableAbortSignal,
  transferableAbortController,
  aborted,
  types,
  parseEnv,
  parseArgs,
  TextDecoder,
  TextEncoder,
  MIMEType,
  MIMEParams,
  diff,
  get debounce() {
    return require("internal/util/debounce");
  },
  get throttle() {
    return require("internal/util/throttle");
  },

  // Deprecated in Node.js 22, removed in 23
  isArray: $isArray,
  isBoolean,
  isBuffer,
  isNull,
  isNullOrUndefined,
  isNumber,
  isString,
  isSymbol,
  isUndefined,
  isRegExp,
  isObject,
  isDate,
  isError,
  isFunction,
  isPrimitive,
  log,
};

export default cjs_exports;
