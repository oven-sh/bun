// From Bun's src/js/internal/repl/node-shims by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var util = require("util"), Module = require("module"), path = require("path"), {
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  ArrayPrototypeSlice,
  RegExpPrototypeExec,
  RegExpPrototypeSymbolReplace,
  RegExpPrototypeSymbolSplit,
  StringPrototypeIncludes,
  StringPrototypeSplit
} = require("internal/bun/repl/node-primordials");
function SideEffectFreeRegExpPrototypeSymbolReplace(regexp, str, replacement) {
  return RegExpPrototypeSymbolReplace(regexp, str, replacement);
}
function SideEffectFreeRegExpPrototypeSymbolSplit(regexp, str, limit) {
  return RegExpPrototypeSymbolSplit(regexp, str, limit);
}
function decorateErrorStack(err) {
  if (typeof err?.stack !== "string")
    return err;
  let lines = StringPrototypeSplit(err.stack, `
`);
  lines = ArrayPrototypeMap(lines, (l) => RegExpPrototypeSymbolReplace(/^(\s+at )<anonymous> \((.+)\)$/, l, "$1$2"));
  let anonIdx = -1;
  for (let i = 0;i < lines.length; i++)
    if (RegExpPrototypeExec(/^\s+at REPL\d*:\d+:\d+$/, lines[i]) !== null)
      anonIdx = i;
  if (anonIdx !== -1)
    lines = ArrayPrototypeSlice(lines, 0, anonIdx);
  let newStack = ArrayPrototypeJoin(lines, `
`);
  if (newStack !== err.stack)
    try {
      err.stack = newStack;
    } catch {}
  return err;
}
function isError(e) {
  return util.types.isNativeError(e) || e instanceof Error;
}
var { shouldColorize } = require("internal/bun/util/colors");
function debuglog(set, cb) {
  let fn = util.debuglog(set);
  if (typeof cb === "function")
    cb(fn);
  return fn;
}
function sendInspectorCommand(cb, onError) {
  return onError();
}
var isProxy = util.types.isProxy;
function getOptionValue(name) {
  switch (name) {
    case "--pending-deprecation":
      return process.execArgv.includes("--pending-deprecation");
    case "--experimental-repl-await":
      return !0;
    case "--use-strict":
      return !1;
    default:
      return;
  }
}
function isEnabled() {
  return !1;
}
function has() {
  return !0;
}
var BuiltinModule = {
  getSchemeOnlyModuleNames() {
    return ["test"];
  }
}, extensionFormatMap = {
  __proto__: null,
  ".cjs": "commonjs",
  ".js": "module",
  ".json": "json",
  ".mjs": "module",
  ".node": "addon",
  ".wasm": "wasm"
}, cascadedLoader = {
  kEvaluationPhase: "evaluation",
  kSourcePhase: "source",
  import(specifier, parentURL, _importAttributes, _phase) {
    if (parentURL && (specifier.startsWith("./") || specifier.startsWith("../")))
      return import(new URL(specifier, parentURL).href);
    return import(specifier);
  }
};
function getOrInitializeCascadedLoader() {
  return cascadedLoader;
}
function makeRequireFunction(_mod) {
  let cwd;
  try {
    cwd = process.cwd();
  } catch {
    cwd = path.dirname(process.execPath);
  }
  return Module.createRequire(path.join(cwd, "<repl>"));
}
var builtinLibs;
function getBuiltinLibs() {
  if (!builtinLibs)
    builtinLibs = Module.builtinModules.filter((id) => !id.startsWith("_") && !id.startsWith("node:") && !id.startsWith("bun") && id !== "undici" && id !== "ws");
  return builtinLibs;
}
function addBuiltinLibsToObject(object, _dummy) {
  let builtinRequire = Module.createRequire(process.execPath);
  getBuiltinLibs().forEach((name) => {
    if (StringPrototypeIncludes(name, "/") || Object.getOwnPropertyDescriptor(object, name))
      return;
    let setReal = (val) => {
      delete object[name], object[name] = val;
    };
    Object.defineProperty(object, name, {
      __proto__: null,
      get: () => {
        let lib = builtinRequire(name);
        try {
          delete object[name], Object.defineProperty(object, name, {
            __proto__: null,
            get: () => lib,
            set: setReal,
            configurable: !0,
            enumerable: !1
          });
        } catch {}
        return lib;
      },
      set: setReal,
      configurable: !0,
      enumerable: !1
    });
  });
}
function makeContextifyScript(code, filename, lineOffset, columnOffset, cachedData, produceCachedData, parsingContext, hostDefinedOptionId, importModuleDynamically) {
  return new (require("vm")).Script(code, {
    filename,
    lineOffset,
    columnOffset,
    cachedData,
    produceCachedData,
    importModuleDynamically: importModuleDynamically ?? ((specifier) => import(specifier))
  });
}

class CJSModuleShim {
  constructor(id = "", parent = void 0) {
    this.id = id, this.path = "", this.exports = {}, this.filename = null, this.loaded = !1, this.children = [], this.paths = [], this.parent = parent;
  }
  static builtinModules = Module.builtinModules;
  static globalPaths = Module.globalPaths;
  static _extensions = Module._extensions;
  static _nodeModulePaths(from) {
    return Module._nodeModulePaths(from);
  }
  static _resolveLookupPaths(request, parent) {
    if (typeof Module._resolveLookupPaths === "function")
      return Module._resolveLookupPaths(request, parent);
    return Module._nodeModulePaths(process.cwd()).concat(Module.globalPaths ?? []);
  }
  static _resolveFilename(request, parent, isMain, options) {
    return Module._resolveFilename(request, parent, isMain, options);
  }
}
function startSigintWatchdog() {
  return !0;
}
function stopSigintWatchdog() {
  return !1;
}
var ALL_PROPERTIES = 0, SKIP_SYMBOLS = 16, getOwnNonIndexProperties = $natives.jsFunctionGetOwnNonIndexProperties, captureCallbacks = null;
function addUncaughtExceptionCaptureCallback(cb) {
  if (!captureCallbacks) {
    captureCallbacks = [];
    try {
      process.setUncaughtExceptionCaptureCallback((err) => {
        for (let i = 0;i < captureCallbacks.length; i++)
          if (captureCallbacks[i](err))
            return;
        if (process.emit("uncaughtException", err, "uncaughtException"))
          return;
        try {
          process.stderr.write(`Uncaught ${util.inspect(err)}
`);
        } catch {}
        process.exit(1);
      });
    } catch {
      return;
    }
  }
  captureCallbacks.push(cb);
}
var in_default = {
  addUncaughtExceptionCaptureCallback,
  startSigintWatchdog,
  stopSigintWatchdog,
  constants: {
    ALL_PROPERTIES,
    SKIP_SYMBOLS
  },
  getOwnNonIndexProperties,
  SideEffectFreeRegExpPrototypeSymbolReplace,
  SideEffectFreeRegExpPrototypeSymbolSplit,
  decorateErrorStack,
  deprecate: util.deprecate,
  isError,
  shouldColorize,
  debuglog,
  sendInspectorCommand,
  isProxy,
  getOptionValue,
  isEnabled,
  has,
  BuiltinModule,
  extensionFormatMap,
  getOrInitializeCascadedLoader,
  Module: CJSModuleShim,
  addBuiltinLibsToObject,
  getBuiltinLibs,
  makeRequireFunction,
  makeContextifyScript
};
module.exports = in_default;
