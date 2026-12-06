// Consolidated shims for Node.js internal modules consumed by the ported
// node:repl / internal/readline stack. Each export matches the name and
// calling convention of the Node internal it replaces; implementations
// delegate to Bun equivalents.
const util = require("node:util");
const Module = require("node:module");
const path = require("node:path");
const { SafeWeakMap } = require("internal/primordials");
const {
  ArrayPrototypeJoin,
  ArrayPrototypeMap,
  ArrayPrototypeSlice,
  RegExpPrototypeExec,
  RegExpPrototypeSymbolReplace,
  StringPrototypeIncludes,
  StringPrototypeReplaceAll,
  StringPrototypeSplit,
} = require("internal/repl/node-primordials");

// ---- internal/util ----------------------------------------------------

const {
  SideEffectFreeRegExpPrototypeSymbolReplace,
  SideEffectFreeRegExpPrototypeSymbolSplit,
} = require("internal/util/side_effect_free_regexp");

function decorateErrorStack<E extends { stack?: unknown } | null | undefined>(err: E) {
  // JSC materializes stacks eagerly so Node's overrideStackTrace never runs;
  // reproduce it by normalizing "<anonymous> (loc)" frames and cutting at the
  // last REPLn:l:c frame (drops the REPL top-level + vm runner frames).
  if (typeof err?.stack !== "string") return err;
  let lines: string[] = StringPrototypeSplit(isError(err) ? addCodeToStack(err, err.stack) : err.stack, "\n");
  lines = ArrayPrototypeMap(lines, l => RegExpPrototypeSymbolReplace(/^(\s+at )<anonymous> \((.+)\)$/, l, "$1$2"));
  let anonIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (RegExpPrototypeExec(/^\s+at (?:\S+\.<anonymous> \()?REPL\d*:\d+:\d+\)?$/, lines[i]) !== null) anonIdx = i;
  }
  if (anonIdx !== -1) lines = ArrayPrototypeSlice(lines, 0, anonIdx);
  const newStack = ArrayPrototypeJoin(lines, "\n");
  if (newStack !== err.stack) {
    // Errors with a non-writable .stack (Object.freeze, getter-only) must
    // not turn into a TypeError that escapes the REPL's error handler.
    try {
      err.stack = newStack;
    } catch {}
  }
  return err;
}

const syntaxErrorMessages: [v8: string, jsc: RegExp][] = [
  ["Cannot use import statement outside a module", /^.*import call expects .*$/s],
  ["Unexpected token 'export'", /^.*export declarations? .*$/is],
  ["Unexpected end of input", /^Unexpected end of script.*$/s],
  ["Unexpected identifier $1", /^Unexpected identifier ('.+?')(?:\. .*)?$/s],
  ["Unexpected identifier '$1'", /^Unexpected private name (\S+?)(?:\. .*)?$/s],
  ["Unexpected token $1", /^Unexpected (?:token|keyword) ('.+?')(?:\. .*)?$/s],
  ["Unexpected number", /^Unexpected number '.*$/s],
  ["Unexpected string", /^Unexpected string literal .*$/s],
  ["Unexpected strict mode reserved word", /^Unexpected use of reserved word '.+?' in strict mode.*$/s],
  ["Unexpected reserved word", /^Unexpected use of reserved word .*$/s],
  [
    "Invalid or unexpected token",
    /^(?:Unexpected EOF|Invalid character|Unrecognized token|No identifiers allowed directly after numeric).*$/s,
  ],
  ["Invalid regular expression: missing /", /^Unterminated regular expression literal .*$/s],
  ["Illegal return statement", /^Return statements are only valid inside functions.*$/s],
  ["Illegal break statement", /^'break' is only valid inside .*$/s],
  ["Illegal continue statement: no surrounding iteration statement", /^'continue' is only valid inside .*$/s],
  ["Undefined label $1", /^Cannot use the undeclared label ('.+').*$/s],
  [
    "Identifier $1 has already been declared",
    /^(?:Cannot declare .* (?:twice|that shadows .* variable)|Can't create duplicate variable.*?):? ('.+?').*$/s,
  ],
  [
    "Duplicate parameter name not allowed in this context",
    /^Cannot declare a parameter named .* already been declared.*$/s,
  ],
  [
    "Unexpected eval or arguments in strict mode",
    /^Cannot (?:modify|declare|name) .*'(?:eval|arguments)' in strict mode.*$/s,
  ],
  ["Delete of an unqualified identifier in strict mode.", /^Cannot delete unqualified property .*$/s],
  ["Strict mode code may not include a with statement", /^'with' statements are not valid in strict mode.*$/s],
  ["Octal literals are not allowed in strict mode.", /^Decimal integer literals with a leading zero .*$/s],
  [
    "In strict mode code, functions can only be declared at top level or inside a block.",
    /^Function declarations are only allowed inside blocks? .* in strict mode.*$/s,
  ],
  ["Invalid left-hand side in assignment", /^Left (?:hand )?side of (?:assignment|operator '.+?') .*$/s],
  ["Missing initializer in const declaration", /^const declared variable .* must have an initializer.*$/s],
];

/** Words a syntax error of JSC the way V8 does. */
function rewordSyntaxError(err: Error) {
  const { message, stack } = err;
  if (typeof message !== "string") return;
  for (let i = 0; i < syntaxErrorMessages.length; i++) {
    const pattern = syntaxErrorMessages[i][1];
    if (RegExpPrototypeExec(pattern, message) === null) continue;
    const reworded = RegExpPrototypeSymbolReplace(pattern, message, syntaxErrorMessages[i][0]);
    err.message = reworded;
    err.stack = StringPrototypeReplaceAll(stack!, `SyntaxError: ${message}`, () => `SyntaxError: ${reworded}`);
    return;
  }
}

function isNativeFunction(fn: Function) {
  return StringPrototypeIncludes(Function.prototype.toString.$call(fn), "[native code]");
}

/** The stack of one of Node's own errors names its code. */
function addCodeToStack(err: object, stack: string) {
  const { name, code, message } = err as { name?: unknown; code?: unknown; message?: unknown };
  if (typeof name !== "string" || typeof code !== "string" || typeof message !== "string") return stack;
  const toString = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(err), "toString")?.value;
  if (typeof toString !== "function" || !isNativeFunction(toString)) return stack;
  return StringPrototypeReplaceAll(stack, `${name}: ${message}`, () => toString.$call(err));
}

/** Node's `overrideStackTrace`: a custom formatter does not get the frames of the REPL itself. */
function prepareStackWithoutReplFrames(err: { stack?: unknown }) {
  const { prepareStackTrace } = Error;
  if (typeof prepareStackTrace !== "function" || isNativeFunction(prepareStackTrace)) return;
  try {
    Error.prepareStackTrace = (error, frames: NodeJS.CallSite[]) => {
      let end = frames.length;
      while (end-- > 0) {
        if (!frames[end].getFunctionName() && RegExpPrototypeExec(/^REPL\d+$/, frames[end].getFileName()!)) break;
      }
      return prepareStackTrace(error, end < 0 ? frames : ArrayPrototypeSlice(frames, 0, end));
    };
    void err.stack;
  } catch {
  } finally {
    Error.prepareStackTrace = prepareStackTrace;
  }
}

function isError(e: unknown): e is Error {
  return util.types.isNativeError(e) || e instanceof Error;
}

// ---- internal/util/colors ----------------------------------------------

const { shouldColorize } = require("internal/util/colors");

// ---- internal/util/debuglog ----------------------------------------------

function debuglog(set: string, cb?: (fn: (...args: unknown[]) => void) => void) {
  const fn: (...args: unknown[]) => void = util.debuglog(set);
  if (typeof cb === "function") cb(fn);
  return fn;
}

// ---- internal/util/types ----------------------------------------------

const isProxy = util.types.isProxy;

// ---- internal/options ----------------------------------------------

const { getOptionValue } = require("internal/options");

// ---- internal/bootstrap/realm ----------------------------------------------

const BuiltinModule = {
  getSchemeOnlyModuleNames() {
    // Bare names; completion.js prefixes them with "node:" itself.
    return ["test"];
  },
};

// ---- internal/modules/esm/get_format ----------------------------------------------

const extensionFormatMap = {
  __proto__: null,
  ".cjs": "commonjs",
  ".js": "module",
  ".json": "json",
  ".mjs": "module",
  ".node": "addon",
  ".wasm": "wasm",
};

// ---- internal/modules/esm/loader ----------------------------------------------

const cascadedLoader = {
  kEvaluationPhase: "evaluation",
  kSourcePhase: "source",
  import(specifier: string, parentURL?: string, _importAttributes?: object, _phase?: string) {
    // Relative specifiers resolve against the referrer the REPL threads
    // through (cwd/repl), not against this bundled module.
    if (parentURL && (specifier.startsWith("./") || specifier.startsWith("../"))) {
      return import(new URL(specifier, parentURL).href);
    }
    return import(specifier);
  },
};

function getOrInitializeCascadedLoader() {
  return cascadedLoader;
}

// ---- internal/modules/helpers ----------------------------------------------

function makeRequireFunction(_mod?: object) {
  // Anchor relative requires to the REPL's cwd. process.cwd() throws when the
  // working directory has been deleted; same fallback as fixReplRequire
  // (internal/repl/utils.ts).
  let cwd: string;
  try {
    cwd = process.cwd();
  } catch {
    cwd = path.dirname(process.execPath);
  }
  const referrer = path.join(cwd, "<repl>");
  const boundRequire = Module.createRequire(referrer);
  function withNodeError(fn: (...args: unknown[]) => unknown) {
    return function (...args: unknown[]) {
      try {
        return fn.$apply(boundRequire, args);
      } catch (err: any) {
        if (err?.code !== "MODULE_NOT_FOUND" || err.referrer !== referrer) throw err;
        throw Object.assign(new Error(`Cannot find module '${err.specifier}'\nRequire stack:\n- <repl>`), {
          code: "MODULE_NOT_FOUND",
          requireStack: ["<repl>"],
        });
      }
    };
  }
  const resolve = Object.assign(withNodeError(boundRequire.resolve), { paths: boundRequire.resolve.paths });
  const { main, extensions, cache } = boundRequire;
  return Object.defineProperty(
    Object.assign(withNodeError(boundRequire), { resolve, main, extensions, cache }),
    "name",
    { __proto__: null, value: "require", configurable: true } as PropertyDescriptor,
  );
}

const sideEffectFreeGetters = new SafeWeakMap();

/** Lets previews run a getter that the REPL itself defines on a context. */
function markAsSideEffectFree<T extends Function>(getter: T) {
  sideEffectFreeGetters.set(getter, true);
  return getter;
}

let builtinLibs: string[] | undefined;

function getBuiltinLibs(): string[] {
  if (!builtinLibs) {
    // Bun's builtinModules also lists `bun`, `bun:*`, `undici`, `ws`; none
    // resolve under `node:`, so exclude them so completion and the REPL
    // global scope match Node's.
    builtinLibs = Module.builtinModules.filter(
      (id: string) =>
        !id.startsWith("_") && !id.startsWith("node:") && !id.startsWith("bun") && id !== "undici" && id !== "ws",
    );
  }
  return builtinLibs!;
}

const isExposedModuleGlobal = $newCppFunction("NodeVM.cpp", "jsFunctionIsExposedModuleGlobal", 1);

/** A global of `-e` that `addBuiltinLibsToObject` defines too. */
function isBuiltinLibOfEval(name: string): boolean {
  return isExposedModuleGlobal(name) && getBuiltinLibs().includes(name);
}

function addBuiltinLibsToObject(object: object, _dummy?: string) {
  // Make built-in modules available directly (loaded lazily). Builtin
  // specifiers don't need a cwd-anchored referrer, so anchor to execPath
  // (avoids ENOENT from process.cwd() in a deleted working directory).
  const builtinRequire = Module.createRequire(process.execPath);
  getBuiltinLibs().forEach(name => {
    if (object === globalThis && isBuiltinLibOfEval(name)) delete object[name];
    // Node filters slash-modules here (not in getBuiltinLibs), so
    // repl.builtinModules and require-completion still offer them.
    if (StringPrototypeIncludes(name, "/") || Object.hasOwn(object, name)) {
      return;
    }

    const setReal = (val: unknown) => {
      // Deleting the property before re-assigning it disables the
      // getter/setter mechanism.
      delete object[name];
      object[name] = val;
    };

    Object.defineProperty(object, name, {
      __proto__: null,
      get: () => {
        const lib = builtinRequire(name);

        try {
          // Override the current getter/setter pair with the lib itself.
          delete object[name];
          Object.defineProperty(object, name, {
            __proto__: null,
            get: markAsSideEffectFree(() => lib),
            set: setReal,
            configurable: true,
            enumerable: false,
          });
        } catch {
          // If the property is no longer configurable, ignore the error.
        }

        return lib;
      },
      set: setReal,
      configurable: true,
      enumerable: false,
    });
  });
}

// ---- internal/vm ----------------------------------------------

function makeContextifyScript(
  code: string,
  filename: string,
  lineOffset: number,
  columnOffset: number,
  cachedData?: Uint8Array,
  produceCachedData?: boolean,
  parsingContext?: object,
  hostDefinedOptionId?: symbol,
  importModuleDynamically?: (specifier: string, referrer: unknown, attributes: object, phase: string) => unknown,
) {
  return new (require("node:vm").Script)(code, {
    filename,
    lineOffset,
    columnOffset,
    cachedData,
    produceCachedData,
    importModuleDynamically: importModuleDynamically ?? ((specifier: string) => import(specifier)),
  });
}

// ---- internal/modules/cjs/loader (constructible Module shim) ----------------

class CJSModuleShim {
  declare id: string;
  declare path: string;
  declare exports: unknown;
  declare filename: string | null;
  declare loaded: boolean;
  declare children: CJSModuleShim[];
  declare paths: string[] | null;
  declare parent: CJSModuleShim | undefined;

  constructor(id = "", parent: CJSModuleShim | undefined = undefined) {
    this.id = id;
    this.path = "";
    this.exports = {};
    this.filename = null;
    this.loaded = false;
    this.children = [];
    this.paths = [];
    this.parent = parent;
  }

  static builtinModules = Module.builtinModules;
  static globalPaths = Module.globalPaths;
  static _extensions = Module._extensions;
  static _nodeModulePaths(from: string): string[] {
    return Module._nodeModulePaths(from);
  }
  static _resolveLookupPaths(request: string, parent?: object): string[] | null {
    if (typeof Module._resolveLookupPaths === "function") {
      return Module._resolveLookupPaths(request, parent);
    }
    return Module._nodeModulePaths(process.cwd()).concat(Module.globalPaths ?? []);
  }
  static _resolveFilename(request: string, parent?: object, isMain?: boolean, options?: object): string {
    return Module._resolveFilename(request, parent, isMain, options);
  }
}

// ---- internalBinding('contextify') ----------------------------------------------

const startSigintWatchdog: () => boolean = $newCppFunction("vm/SigintWatcher.cpp", "jsFunctionStartSigintWatchdog", 0);
const stopSigintWatchdog: () => boolean = $newCppFunction("vm/SigintWatcher.cpp", "jsFunctionStopSigintWatchdog", 0);

// ---- internalBinding('util') ----------------------------------------------

const ALL_PROPERTIES = 0;
const SKIP_SYMBOLS = 16;

const getOwnNonIndexProperties: (value: object, filter: number) => (string | symbol)[] = $newCppFunction(
  "UtilInspect.cpp",
  "jsFunctionGetOwnNonIndexProperties",
  2,
);

export default {
  // internalBinding('contextify')
  startSigintWatchdog,
  stopSigintWatchdog,
  // internalBinding('util')
  constants: {
    ALL_PROPERTIES,
    SKIP_SYMBOLS,
  },
  getOwnNonIndexProperties,
  // internal/util
  SideEffectFreeRegExpPrototypeSymbolReplace,
  SideEffectFreeRegExpPrototypeSymbolSplit,
  decorateErrorStack,
  prepareStackWithoutReplFrames,
  rewordSyntaxError,
  deprecate: util.deprecate,
  isError,
  // internal/util/colors
  shouldColorize,
  // internal/util/debuglog
  debuglog,
  // internal/util/types
  isProxy,
  // internal/options
  getOptionValue,
  // internal/bootstrap/realm
  BuiltinModule,
  // internal/modules/esm/get_format
  extensionFormatMap,
  // internal/modules/esm/loader
  getOrInitializeCascadedLoader,
  // internal/modules/cjs/loader
  Module: CJSModuleShim,
  // internal/modules/helpers
  addBuiltinLibsToObject,
  getBuiltinLibs,
  isBuiltinLibOfEval,
  makeRequireFunction,
  markAsSideEffectFree,
  sideEffectFreeGetters,
  // internal/vm
  makeContextifyScript,
};
