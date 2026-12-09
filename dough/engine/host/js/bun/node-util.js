// From Bun's src/js/node/util by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_OUT_OF_RANGE, $ERR_WORKER_UNSUPPORTED_OPERATION, $isArray, $isJSArray, $isObject, $natives, $newPromise, $resolvePromiseWithFirstResolvingFunctionCallCheck } = require("internal/node-natives");
var kept_internal_bun_util_inspect, kept_internal_bun_validators, kept_internal_bun_streams_utils, kept_internal_bun_util_colors, kept_internal_bun_util_diff, kept_os;
var types = require("util/types"), { promisify } = require("internal/bun/promisify"), {
  validateString,
  validateOneOf,
  validateBoolean,
  validateObject,
  validateInteger
} = require("internal/bun/validators"), { resistStopPropagation, ErrnoException } = require("internal/bun/shared"), { MIMEType, MIMEParams } = require("internal/bun/util/mime"), { deprecate } = require("internal/bun/util/deprecate"), internalErrorName = $natives.internalErrorName, internalErrorEntries = $natives.internalErrorEntries, parseEnv = $natives.parseEnv, NumberIsSafeInteger = Number.isSafeInteger, { keys: ObjectKeys, getOwnPropertyNames: ObjectGetOwnPropertyNames } = Object, { SafeMap } = require("internal/bun/primordials"), RegExpPrototypeExec = RegExp.prototype.exec;
function isBuffer(value) {
  return Buffer.isBuffer(value);
}
function isFunction(value) {
  return typeof value === "function";
}
var { isDeepStrictEqual } = require("internal/bun/util/comparisons"), parseArgs = $natives.parseArgs, debugs = {}, debugEnvRegex = /^$/, NODE_DEBUG = Bun.env.NODE_DEBUG;
if (NODE_DEBUG)
  debugEnv = NODE_DEBUG, debugEnv = debugEnv.replace(/[|\\{}()[\]^$+?.]/g, "\\$&").replace(/\*/g, ".*").replace(/,/g, "$|^").toUpperCase(), debugEnvRegex = new RegExp("^" + debugEnv + "$", "i");
var debugEnv;
function emitWarningIfNeeded(set) {
  if (set === "HTTP" || set === "HTTP2")
    process.emitWarning("Setting the NODE_DEBUG environment variable to '" + set.toLowerCase() + "' can expose sensitive data (such as passwords, tokens and authentication headers) in the resulting log.");
}
function debuglog(set) {
  if (set = set.toUpperCase(), !debugs[set])
    if (debugEnvRegex.test(set)) {
      var pid = process.pid;
      emitWarningIfNeeded(set), debugs[set] = function() {
        var msg = ((kept_internal_bun_util_inspect ??= require.toKeep("internal/bun/util/inspect")) ?? require("internal/bun/util/inspect")).format.apply(void 0, arguments);
        console.error("%s %d: %s", set, pid, msg);
      };
    } else
      debugs[set] = function() {};
  return debugs[set];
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
var isDate = types.isDate, isError = $natives.jsFunctionIsError;
function isPrimitive(arg) {
  return arg === null || typeof arg === "boolean" || typeof arg === "number" || typeof arg === "string" || typeof arg === "symbol" || typeof arg > "u";
}
function pad(n) {
  return n < 10 ? "0" + n.toString(10) : n.toString(10);
}
var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function timestamp() {
  var d = /* @__PURE__ */ new Date, time = [pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join(":");
  return [d.getDate(), months[d.getMonth()], time].join(" ");
}
var log = function log() {
  console.log("%s - %s", timestamp(), ((kept_internal_bun_util_inspect ??= require.toKeep("internal/bun/util/inspect")) ?? require("internal/bun/util/inspect")).format.apply(void 0, arguments));
}, inherits = function inherits(ctor, superCtor) {
  if (ctor === void 0 || ctor === null)
    throw $ERR_INVALID_ARG_TYPE("ctor", "function", ctor);
  if (superCtor === void 0 || superCtor === null)
    throw $ERR_INVALID_ARG_TYPE("superCtor", "function", superCtor);
  let superCtorPrototype = superCtor.prototype;
  if (superCtorPrototype === void 0)
    throw $ERR_INVALID_ARG_TYPE("superCtor.prototype", "object", superCtorPrototype);
  Object.defineProperty(ctor, "super_", {
    __proto__: null,
    value: superCtor,
    writable: !0,
    configurable: !0
  }), Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
}, _extend = function(origin, add) {
  if (!add || !isObject(add))
    return origin;
  var keys = Object.keys(add), i = keys.length;
  while (i--)
    origin[keys[i]] = add[keys[i]];
  return origin;
};
function callbackifyOnRejected(reason, cb) {
  if (!reason) {
    var newReason = Error("Promise was rejected with a falsy value");
    newReason.reason = reason, newReason.code = "ERR_FALSY_VALUE_REJECTION", reason = newReason;
  }
  return cb(reason);
}
function callbackify(original) {
  let { validateFunction } = ((kept_internal_bun_validators ??= require.toKeep("internal/bun/validators")) ?? require("internal/bun/validators"));
  validateFunction(original, "original");
  function callbackified(...args) {
    let maybeCb = Array.prototype.pop.call(args);
    validateFunction(maybeCb, "last argument");
    let cb = Function.prototype.bind.call(maybeCb, this);
    original.apply(this, args).then((ret) => process.nextTick(cb, null, ret), (rej) => process.nextTick(callbackifyOnRejected, rej, cb));
  }
  let descriptors = Object.getOwnPropertyDescriptors(original);
  if (typeof descriptors.length.value === "number")
    descriptors.length.value++;
  if (typeof descriptors.name.value === "string")
    descriptors.name.value += "Callbackified";
  let propertiesValues = Object.values(descriptors);
  for (let i = 0;i < propertiesValues.length; i++)
    Object.setPrototypeOf(propertiesValues[i], null);
  return Object.defineProperties(callbackified, descriptors), callbackified;
}
var toUSVString = (input) => (input + "").toWellFormed(), kEscape = "\x1B[", kEscapeEnd = "m", kDimCode = 2, kBoldCode = 1, kHexCloseSeq = kEscape + "39" + kEscapeEnd, kHexStyleCacheMax = 256, hexColorRegExp = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, styleCache, hexStyleCache;
function getHexStyleCache() {
  return hexStyleCache ??= new SafeMap, hexStyleCache;
}
function getStyleCache() {
  if (styleCache === void 0) {
    styleCache = { __proto__: null };
    let colors = ((kept_internal_bun_util_inspect ??= require.toKeep("internal/bun/util/inspect")) ?? require("internal/bun/util/inspect")).inspect.colors;
    for (let key of ObjectGetOwnPropertyNames(colors)) {
      let codes = colors[key];
      if (codes) {
        let openNum = codes[0], closeNum = codes[1];
        styleCache[key] = {
          __proto__: null,
          openSeq: kEscape + openNum + kEscapeEnd,
          closeSeq: kEscape + closeNum + kEscapeEnd,
          keepClose: openNum === kDimCode || openNum === kBoldCode
        };
      }
    }
  }
  return styleCache;
}
function hexToRgb(hex) {
  let hexStr;
  if (hex.length === 4)
    hexStr = hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
  else if (hex.length === 7)
    hexStr = hex.slice(1);
  else
    throw $ERR_OUT_OF_RANGE("hex", "#RGB or #RRGGBB", hex);
  return Buffer.from(hexStr, "hex");
}
function getHexStyle(hex) {
  let cache = getHexStyleCache(), cached = cache.get(hex);
  if (cached !== void 0)
    return cached;
  let rgb = hexToRgb(hex), style = {
    __proto__: null,
    openSeq: kEscape + `38;2;${rgb[0]};${rgb[1]};${rgb[2]}` + kEscapeEnd,
    closeSeq: kHexCloseSeq
  };
  if (cache.size >= kHexStyleCacheMax)
    cache.delete(cache.keys().next().value);
  return cache.set(hex, style), style;
}
function replaceCloseCode(str, closeSeq, openSeq, keepClose) {
  let closeLen = closeSeq.length, index = str.indexOf(closeSeq);
  if (index === -1)
    return str;
  let result = "", lastIndex = 0, replacement = keepClose ? closeSeq + openSeq : openSeq;
  do {
    let afterClose = index + closeLen;
    if (afterClose < str.length)
      result += str.slice(lastIndex, index) + replacement, lastIndex = afterClose;
    else
      break;
    index = str.indexOf(closeSeq, lastIndex);
  } while (index !== -1);
  return result + str.slice(lastIndex);
}
function styleText(format, text, options) {
  let validateStream = options?.validateStream ?? !0, cache = getStyleCache();
  if (!validateStream && typeof format === "string" && typeof text === "string") {
    if (format === "none")
      return text;
    let style = cache[format];
    if (style !== void 0) {
      let processed = replaceCloseCode(text, style.closeSeq, style.openSeq, style.keepClose);
      return style.openSeq + processed + style.closeSeq;
    }
    if (format[0] === "#") {
      let hexStyle = getHexStyleCache().get(format);
      if (hexStyle === void 0 && RegExpPrototypeExec.call(hexColorRegExp, format) !== null)
        hexStyle = getHexStyle(format);
      if (hexStyle !== void 0) {
        let processed = replaceCloseCode(text, hexStyle.closeSeq, hexStyle.openSeq, !1);
        return hexStyle.openSeq + processed + hexStyle.closeSeq;
      }
    }
  }
  if (validateString(text, "text"), options !== void 0)
    validateObject(options, "options");
  validateBoolean(validateStream, "options.validateStream");
  let skipColorize;
  if (validateStream) {
    let stream = options?.stream ?? process.stdout, { isNodeStream, isReadableStream, isWritableStream } = ((kept_internal_bun_streams_utils ??= require.toKeep("internal/bun/streams/utils")) ?? require("internal/bun/streams/utils"));
    if (!isReadableStream(stream) && !isWritableStream(stream) && !isNodeStream(stream))
      throw $ERR_INVALID_ARG_TYPE("stream", ["ReadableStream", "WritableStream", "Stream"], stream);
    skipColorize = !((kept_internal_bun_util_colors ??= require.toKeep("internal/bun/util/colors")) ?? require("internal/bun/util/colors")).shouldColorize(stream);
  }
  let formatArray = $isJSArray(format) ? format : [format], openCodes = "", closeCodes = "", processedText = text;
  for (let key of formatArray) {
    if (key === "none")
      continue;
    if (typeof key === "string" && key[0] === "#") {
      let hexStyle = getHexStyleCache().get(key);
      if (hexStyle === void 0) {
        if (RegExpPrototypeExec.call(hexColorRegExp, key) === null)
          throw $ERR_INVALID_ARG_VALUE("format", key, "must be a valid hex color (#RGB or #RRGGBB)");
        if (skipColorize)
          continue;
        hexStyle = getHexStyle(key);
      } else if (skipColorize)
        continue;
      openCodes += hexStyle.openSeq, closeCodes = hexStyle.closeSeq + closeCodes, processedText = replaceCloseCode(processedText, hexStyle.closeSeq, hexStyle.openSeq, !1);
      continue;
    }
    let style = cache[key];
    if (style === void 0)
      validateOneOf(key, "format", ObjectGetOwnPropertyNames(((kept_internal_bun_util_inspect ??= require.toKeep("internal/bun/util/inspect")) ?? require("internal/bun/util/inspect")).inspect.colors));
    openCodes += style.openSeq, closeCodes = style.closeSeq + closeCodes, processedText = replaceCloseCode(processedText, style.closeSeq, style.openSeq, style.keepClose);
  }
  if (skipColorize)
    return text;
  return `${openCodes}${processedText}${closeCodes}`;
}
function getSystemErrorName(err) {
  if (typeof err !== "number")
    throw $ERR_INVALID_ARG_TYPE("err", "number", err);
  if (err >= 0 || !NumberIsSafeInteger(err))
    throw $ERR_OUT_OF_RANGE("err", "a negative integer", err);
  return internalErrorName(err);
}
var uvErrorMessages = {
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
  ENOEXEC: "exec format error"
}, uvErrmap;
function getUvErrmap() {
  if (uvErrmap === void 0) {
    uvErrmap = /* @__PURE__ */ new Map;
    let entries = internalErrorEntries();
    for (let i = 0;i < entries.length; i++) {
      let { code, name } = entries[i];
      if (!uvErrmap.has(code))
        uvErrmap.set(code, [name, uvErrorMessages[name] ?? name]);
    }
  }
  return uvErrmap;
}
function getSystemErrorMap() {
  let copy = /* @__PURE__ */ new Map;
  for (let [code, entry] of getUvErrmap())
    copy.set(code, [entry[0], entry[1]]);
  return copy;
}
function getSystemErrorMessage(err) {
  if (typeof err !== "number")
    throw $ERR_INVALID_ARG_TYPE("err", "number", err);
  if (err >= 0 || !NumberIsSafeInteger(err))
    throw $ERR_OUT_OF_RANGE("err", "a negative integer", err);
  let entry = getUvErrmap().get(err);
  return entry !== void 0 ? entry[1] : `Unknown system error ${err}`;
}
function _errnoException(err, syscall, original) {
  return new ErrnoException(err, syscall, original);
}
function prepareCallSites(_err, callSites) {
  let result = [];
  for (let i = 0;i < callSites.length; i++) {
    let callSite = callSites[i], columnNumber = callSite.getColumnNumber() ?? 0;
    result.push({
      functionName: callSite.getFunctionName() ?? "",
      scriptId: `${callSite.getScriptId()}`,
      scriptName: callSite.getFileName() ?? "",
      lineNumber: callSite.getLineNumber() ?? 0,
      columnNumber,
      column: columnNumber
    });
  }
  return result;
}
function validateSourceMapOption(options) {
  let { sourceMap } = options;
  if (sourceMap !== void 0)
    validateBoolean(sourceMap, "options.sourceMap");
}
function diff(actual, expected) {
  return ((kept_internal_bun_util_diff ??= require.toKeep("internal/bun/util/diff")) ?? require("internal/bun/util/diff")).diff(actual, expected);
}
function getCallSites(frameCount = 10, options) {
  if (options === void 0)
    if (typeof frameCount === "object" && frameCount !== null)
      options = frameCount, validateObject(options, "options"), validateSourceMapOption(options), frameCount = 10;
    else
      options = {};
  else
    validateObject(options, "options"), validateSourceMapOption(options);
  validateInteger(frameCount, "frameCount", 1, 200);
  let target = {}, { prepareStackTrace: savedPrepareStackTrace, stackTraceLimit: savedStackTraceLimit } = Error;
  try {
    Error.prepareStackTrace = prepareCallSites;
    try {
      Error.stackTraceLimit = frameCount;
    } catch {}
    return Error.captureStackTrace(target, getCallSites), target.stack;
  } finally {
    Error.prepareStackTrace = savedPrepareStackTrace;
    try {
      Error.stackTraceLimit = savedStackTraceLimit;
    } catch {}
  }
}
var lazySignals;
function getSignals() {
  return lazySignals ??= ((kept_os ??= require.toKeep("os")) ?? require("os")).constants.signals, lazySignals;
}
function convertProcessSignalToExitCode(signalCode) {
  let signals = getSignals();
  return validateOneOf(signalCode, "signalCode", ObjectKeys(signals)), 128 + signals[signalCode];
}
var lazyAbortedRegistry;
function onAbortedCallback(promise) {
  lazyAbortedRegistry.unregister(promise), $resolvePromiseWithFirstResolvingFunctionCallCheck(promise, void 0);
}
function createAbortedListener(promise) {
  return () => onAbortedCallback(promise);
}
function aborted(signal, resource) {
  if (!$isObject(signal) || !(signal instanceof AbortSignal))
    throw $ERR_INVALID_ARG_TYPE("signal", "AbortSignal", signal);
  if (!$isObject(resource))
    throw $ERR_INVALID_ARG_TYPE("resource", "object", resource);
  if (signal.aborted)
    return Promise.resolve();
  let promise = $newPromise(), listener = createAbortedListener(promise);
  if (signal.addEventListener("abort", listener, resistStopPropagation({ __proto__: null, once: !0 })), !lazyAbortedRegistry)
    lazyAbortedRegistry = new FinalizationRegistry(({ ref, listener }) => {
      let signal = ref.deref();
      if (signal)
        signal.removeEventListener("abort", listener);
    });
  return lazyAbortedRegistry.register(resource, {
    ref: new WeakRef(signal),
    listener
  }, promise), promise;
}
function setTraceSigInt(enable) {
  if (validateBoolean(enable, "enable"), !Bun.isMainThread)
    throw $ERR_WORKER_UNSUPPORTED_OPERATION("Calling util.setTraceSigInt is not supported in workers");
}
var cjs_exports = {
  _errnoException,
  _extend,
  callbackify,
  convertProcessSignalToExitCode,
  debug: debuglog,
  debuglog,
  deprecate,
  get format() {
    return ((kept_internal_bun_util_inspect ??= require.toKeep("internal/bun/util/inspect")) ?? require("internal/bun/util/inspect")).format;
  },
  set format(value) {
    Object.defineProperty(cjs_exports, "format", { value, writable: !0, enumerable: !0, configurable: !0 });
  },
  styleText,
  get formatWithOptions() {
    return ((kept_internal_bun_util_inspect ??= require.toKeep("internal/bun/util/inspect")) ?? require("internal/bun/util/inspect")).formatWithOptions;
  },
  set formatWithOptions(value) {
    Object.defineProperty(cjs_exports, "formatWithOptions", {
      value,
      writable: !0,
      enumerable: !0,
      configurable: !0
    });
  },
  getCallSites,
  getSystemErrorMap,
  getSystemErrorName,
  getSystemErrorMessage,
  inherits,
  get inspect() {
    return ((kept_internal_bun_util_inspect ??= require.toKeep("internal/bun/util/inspect")) ?? require("internal/bun/util/inspect")).inspect;
  },
  set inspect(value) {
    Object.defineProperty(cjs_exports, "inspect", { value, writable: !0, enumerable: !0, configurable: !0 });
  },
  isDeepStrictEqual,
  promisify,
  setTraceSigInt,
  get stripVTControlCharacters() {
    return ((kept_internal_bun_util_inspect ??= require.toKeep("internal/bun/util/inspect")) ?? require("internal/bun/util/inspect")).stripVTControlCharacters;
  },
  set stripVTControlCharacters(value) {
    Object.defineProperty(cjs_exports, "stripVTControlCharacters", {
      value,
      writable: !0,
      enumerable: !0,
      configurable: !0
    });
  },
  toUSVString,
  aborted,
  types,
  parseEnv,
  parseArgs,
  TextDecoder,
  TextEncoder,
  MIMEType,
  MIMEParams,
  diff,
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
  log
}, in_default = cjs_exports;
module.exports = in_default;
