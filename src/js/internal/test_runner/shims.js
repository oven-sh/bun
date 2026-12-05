// The Node.js internals that the ported test runner, bench runner and watch mode read, under Node's names.
const validators = require("internal/validators");
const { kEmptyObject, once, reportUncaughtException } = require("internal/shared");
const { getCLIOptionsInfo, getOptionValue, getOptionsAsFlagsFromBinding } = require("internal/options");
const { isURL } = require("internal/url");
const { isNativeError, isUint8Array } = require("node:util/types");
const { validateArray, validateString, validatePort } = validators;

const ObjectDefineProperty = Object.defineProperty;
const ErrorCaptureStackTrace = Error.captureStackTrace;

function fileURLToPath(url, options) {
  return require("node:url").fileURLToPath(url, options);
}

function pathToFileURL(path, options) {
  return require("node:url").pathToFileURL(path, options);
}

// ---- internal/errors

const { kIsNodeError } = require("internal/system_error");

function inspectWithNoCustomRetry(obj, options) {
  const { inspect } = require("internal/util/inspect");
  try {
    return inspect(obj, options);
  } catch {
    return inspect(obj, { ...options, customInspect: false });
  }
}

function nodeErrorToString() {
  return `${this.name} [${this.code}]: ${this.message}`;
}

const kInternalFrame = new RegExp("^\\s+at (?:.* \\()?(?:node|internal|native):");

function ERR_TEST_FAILURE(cause, failureType) {
  let message = cause?.message ?? cause;
  if (typeof message !== "string") message = inspectWithNoCustomRetry(message);

  const error = new Error(message);
  const frames = [];
  const stack = error.stack;
  if (typeof stack === "string") {
    const lines = stack.slice(`Error: ${message}`.length).split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] !== "" && !kInternalFrame.test(lines[i])) $arrayPush(frames, `\n${lines[i]}`);
    }
  }
  const hidden = { __proto__: null, enumerable: false, writable: true, configurable: true };
  ObjectDefineProperty(error, "stack", {
    ...hidden,
    value: `Error [ERR_TEST_FAILURE]: ${message}${frames.join("")}`,
  });
  ObjectDefineProperty(error, kIsNodeError, { ...hidden, writable: false, value: true });
  ObjectDefineProperty(error, "toString", { ...hidden, value: nodeErrorToString });
  error.code = "ERR_TEST_FAILURE";
  error.failureType = failureType;
  error.cause = cause;
  return error;
}

function triggerUncaughtException(error) {
  reportUncaughtException(error);
}

/** What Node does about an error that a listener of 'uncaughtException' throws. */
function exitWithFatalError(error, exitCode = 7) {
  if (isError(error)) {
    let stack = `${error.stack}`;
    const header = `${error.name}: ${error.message}`;
    if (stack.startsWith(header)) stack = `${error}${stack.slice(header.length)}`;
    stack += require("internal/errors/unhandled_error_event").describeEmission(error);
    ObjectDefineProperty(error, "stack", { __proto__: null, configurable: true, value: stack });
  }
  require("node:fs").writeSync(2, require("internal/util/inspect").inspect(error) + "\n");
  process.reallyExit(exitCode);
}

// ---- internal/util

const experimentalWarnings = new Set();
function emitExperimentalWarning(feature) {
  if (experimentalWarnings.$has(feature)) return;
  experimentalWarnings.$add(feature);
  process.emitWarning(`${feature} is an experimental feature and might change at any time`, "ExperimentalWarning");
}

function deprecateProperty(key, message, code) {
  let warned = false;
  return options => {
    if (warned || !(key in options) || process.noDeprecation === true) return;
    warned = true;
    process.emitWarning(message, "DeprecationWarning", code);
  };
}

function setOwnProperty(obj, key, value) {
  ObjectDefineProperty(obj, key, { __proto__: null, configurable: true, enumerable: true, value, writable: true });
  return value;
}

function isError(e) {
  return isNativeError(e) || e instanceof Error;
}

function returnCallSites(_error, callSites) {
  return callSites;
}

/** The frame that called the caller of `callee`. */
function getCallSiteAbove(callee) {
  const target = {};
  const { prepareStackTrace, stackTraceLimit } = Error;
  try {
    Error.prepareStackTrace = returnCallSites;
    Error.stackTraceLimit = 2;
    ErrorCaptureStackTrace(target, callee);
    const callSites = target.stack;
    return $isJSArray(callSites) ? callSites[1] : undefined;
  } catch {
    return undefined;
  } finally {
    try {
      Error.prepareStackTrace = prepareStackTrace;
      Error.stackTraceLimit = stackTraceLimit;
    } catch {}
  }
}

function getCallerLocation() {
  const callSite = getCallSiteAbove(getCallerLocation);
  const file = callSite?.getFileName();
  if (!file) return undefined;
  return [callSite.getLineNumber(), callSite.getColumnNumber(), file];
}

function debuglog(section, callback) {
  return require("node:util").debuglog(section, callback);
}

// ---- internal/validators, internal/fs/utils

function validateStringArray(value, name) {
  validateArray(value, name);
  for (let i = 0; i < value.length; ++i) {
    if (typeof value[i] !== "string") throw $ERR_INVALID_ARG_TYPE(`${name}[${i}]`, "string", value[i]);
  }
}

function validateStringWithoutNullBytes(value, name) {
  validateString(value, name);
  if (value.includes("\u0000")) throw $ERR_INVALID_ARG_VALUE(name, value, "must be a string without null bytes");
}

function validatePath(path, name = "path") {
  if (typeof path !== "string" && !isUint8Array(path)) {
    throw $ERR_INVALID_ARG_TYPE(name, ["string", "Buffer", "URL"], path);
  }
  if (path.includes(typeof path === "string" ? "\u0000" : 0)) {
    throw $ERR_INVALID_ARG_VALUE(name, path, "must be a string, Uint8Array, or URL without null bytes");
  }
}

function getValidatedPath(fileURLOrPath, name = "path") {
  const path = isURL(fileURLOrPath) ? fileURLToPath(fileURLOrPath) : fileURLOrPath;
  validatePath(path, name);
  return path;
}

// ---- internal/util/inspector

const kInspectArgRegex = new RegExp("--inspect(?:-brk|-port)?|--debug-port");
const kInspectMsgRegex = new RegExp(
  "Debugger listening on ws://\\[?(.+?)\\]?:(\\d+)/|For help, see: https://nodejs\\.org/en/docs/inspector|Debugger attached|Waiting for the debugger to disconnect\\.\\.\\.",
);

function isUsingInspector() {
  return process.execArgv.some(arg => kInspectArgRegex.test(arg)) || kInspectArgRegex.test(process.env.NODE_OPTIONS);
}

let debugPortOffset = 1;
function getInspectPort(inspectPort) {
  if (typeof inspectPort === "function") {
    inspectPort = inspectPort();
  } else if (inspectPort == null) {
    inspectPort = process.debugPort + debugPortOffset;
    if (inspectPort > 65535) inspectPort = inspectPort - 65535 + 1024 - 1;
    debugPortOffset++;
  }
  validatePort(inspectPort);
  return inspectPort;
}

function isInspectorMessage(string) {
  return isUsingInspector() && kInspectMsgRegex.test(string);
}

// ---- module loading

function cwdReferrer() {
  return require("node:path").join(process.cwd(), "[test]");
}

const cascadedLoader = {
  __proto__: null,
  async import(specifier, parentURL) {
    specifier = `${specifier}`;
    if (URL.canParse(specifier)) return import(specifier);
    const directory = parentURL === undefined ? process.cwd() : fileURLToPath(new URL(".", parentURL));
    return import(Bun.resolveSync(specifier, directory));
  },
  resolveSync(parentURL, { specifier, attributes }) {
    return require("internal/modules/hooks").resolveImportSync(specifier, parentURL, attributes);
  },
};

function loadPreloadModules() {
  const preloads = getOptionValue("--require");
  if (preloads.length === 0) return;
  const load = require("node:module").createRequire(cwdReferrer());
  for (let i = 0; i < preloads.length; i++) load(preloads[i]);
}

export default {
  ...validators,
  ERR_TEST_FAILURE,
  Module: require("node:module"),
  TIMEOUT_MAX: 2 ** 31 - 1,
  URL,
  URLParse: URL.parse,
  debuglog,
  deprecateProperty,
  emitExperimentalWarning,
  esmLoader: { __proto__: null, getOrInitializeCascadedLoader: () => cascadedLoader },
  exitCodes: { __proto__: null, kNoFailure: 0, kGenericUserError: 1 },
  fileURLToPath,
  findSourceMap: file => require("node:module").findSourceMap(file),
  getCLIOptionsInfo,
  getCallerLocation,
  getInspectPort,
  getOptionValue,
  getOptionsAsFlagsFromBinding,
  getValidatedPath,
  inspectWithNoCustomRetry,
  exitWithFatalError,
  isBunTest: $bindgen("jest.bind.ts", "isBunTest"),
  isError,
  isInspectorMessage,
  isURL,
  isUsingInspector,
  kEmptyObject,
  kIsNodeError,
  loadPreloadModules,
  once,
  pathToFileURL,
  registerHooks: hooks => require("internal/modules/hooks").registerHooks(hooks),
  setOwnProperty,
  triggerUncaughtException,
  validatePath,
  validateStringArray,
  validateStringWithoutNullBytes,
};
