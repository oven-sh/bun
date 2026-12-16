// module.registerHooks(), module.register(), and what the module loader calls while there are hooks (ModuleHooks.cpp).
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/customization_hooks.js
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/esm/loader.js
const { validateFunction } = require("internal/validators");
const { isAnyArrayBuffer, isArrayBufferView } = require("node:util/types");
const { readFileSync, writeSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const { extname, isAbsolute } = require("node:path");
const {
  conditionsForResolver,
  defaultLoad,
  defaultLoaderForPath,
  defaultResolve,
  detectModuleFormat,
  textFormats,
  formatsWithoutSource,
  getCWDURL,
  getFormat,
  getImportConditions,
  getRequireConditions,
  getSource,
  hasBunFormat,
  isBuiltin,
  isBunBuiltin,
  isBuiltinURL,
  isExistingBuiltinURL,
  defaultsToBunLoader,
  requiresPluginLoader,
  isPluginModule,
  keyToURL,
  loaderNames,
  isDefaultLoadContext,
  mayBeLoadedByPlugin,
  getPackageType,
  resolveWithPlugins,
  stringify,
  throwIfDriveless,
  throwUnknownModuleFormat,
  resolvedKeyToURL,
  urlToKey,
  withoutQuery,
} = require("internal/modules/defaults");

const setModuleHooks: (hooks: object | undefined) => void = $newCppFunction(
  "ModuleHooks.cpp",
  "Bun::jsFunctionSetModuleHooks",
  1,
);
const abandonImport: () => Promise<never> = $newCppFunction("ModuleHooks.cpp", "Bun::jsFunctionAbandonImport", 0);
const resolveRequireWithoutHooks: (...args: unknown[]) => string = $newCppFunction(
  "ModuleHooks.cpp",
  "Bun::jsFunctionResolveRequireWithoutHooks",
  8,
);
const importModuleByKey: (key: string, attributes: object, phase?: number) => Promise<any> = $newCppFunction(
  "ModuleHooks.cpp",
  "Bun::jsFunctionImportModuleByKey",
  2,
);
const fetchModuleAfterLoadHooks: (key: string, type: string | undefined, code: Code | undefined) => Promise<unknown> =
  $newCppFunction("ModuleHooks.cpp", "Bun::jsFunctionFetchModuleAfterLoadHooks", 3);

// BunLoaderType
const enum Loader {
  JSX = 1,
  JS = 2,
  TS = 3,
  TSX = 4,
  JSON = 7,
  Wasm = 10,
  CustomExtension = 255,
}
const enum ModuleType {
  Detect,
  CommonJS,
  ESM,
}
/** `undefined` in its place has the loader load the module as if there were no hooks. */
interface Code {
  source: string | Uint8Array;
  loader: number;
  moduleType: ModuleType;
}
interface Resolution {
  url: string;
  format?: string | null;
  importAttributes?: object;
}
interface Loaded {
  format?: string | null;
  source?: unknown;
  /** The hooks have changed nothing. */
  isDefault?: boolean;
}
interface AsyncHooks {
  register(specifier: string, parentURL: string, data?: unknown, transferList?: unknown[]): unknown;
  resolve(specifier: string, parentURL: string | undefined, importAttributes: object): any;
  load(url: string, context: object): any;
}

const resolveHooks: ModuleHooks[] = [];
const loadHooks: ModuleHooks[] = [];
/** Blocks on the thread of the module.register() hooks. */
let hooksThread: AsyncHooks | undefined;
/** Set on the hooks thread, whose own imports go through the hooks registered so far. Its methods return promises. */
let inThreadHooks: AsyncHooks | undefined;

/** Set while a virtual file system is mounted (internal/vfs/loader). It takes the place of the default steps. */
let virtualFiles: any;

function hasUserHooks() {
  return resolveHooks.length || loadHooks.length || hooksThread || inThreadHooks;
}

function didChangeHooks() {
  setModuleHooks(hasUserHooks() || virtualFiles ? loaderCallbacks : undefined);
}

function setVirtualFiles(value) {
  virtualFiles = value;
  require("internal/modules/defaults").setVirtualFiles(value);
  didChangeHooks();
}

function didReplaceStat(stat) {
  require("internal/shared").emitExperimentalWarning("Module._stat");
  require("internal/vfs/loader").replaceStat(stat);
}

class ModuleHooks {
  declare resolve: Function | undefined;
  declare load: Function | undefined;

  constructor(resolve, load) {
    this.resolve = resolve;
    this.load = load;
    if (resolve) resolveHooks.push(this);
    if (load) loadHooks.push(this);
    didChangeHooks();
    Object.freeze(this);
  }

  deregister() {
    let index = resolveHooks.indexOf(this);
    if (index !== -1) resolveHooks.splice(index, 1);
    index = loadHooks.indexOf(this);
    if (index !== -1) loadHooks.splice(index, 1);
    didChangeHooks();
  }
}
ModuleHooks.prototype[Symbol.dispose] = ModuleHooks.prototype.deregister;

function registerHooks(hooks) {
  const { resolve, load } = hooks;
  if (resolve) validateFunction(resolve, "hooks.resolve");
  if (load) validateFunction(load, "hooks.load");
  return new ModuleHooks(resolve, load);
}

function buildHooks(hooks: ModuleHooks[], name: "resolve" | "load", defaultStep, validate, mergedContext) {
  let lastRunIndex = hooks.length;
  function wrapHook(index: number, userHookOrDefault, next?) {
    return function nextStep(arg0, context) {
      lastRunIndex = index;
      if (context && context !== mergedContext) Object.assign(mergedContext, context);
      const hookResult = userHookOrDefault(arg0, mergedContext, next);
      if (lastRunIndex > 0 && lastRunIndex === index) {
        const { shortCircuit } = hookResult;
        if (!shortCircuit) throw $ERR_INVALID_RETURN_PROPERTY_VALUE("true", name, "shortCircuit", shortCircuit);
      }
      return validate(arg0, hookResult);
    };
  }
  let step = wrapHook(0, defaultStep);
  for (let i = 0; i < hooks.length; ++i) step = wrapHook(i + 1, hooks[i][name], step);
  return step;
}

function validateResolve(_specifier, result) {
  const { url, format, importAttributes } = result;
  if (typeof url !== "string") throw $ERR_INVALID_RETURN_PROPERTY_VALUE("a URL string", "resolve", "url", url);
  if (format && typeof format !== "string") {
    throw $ERR_INVALID_RETURN_PROPERTY_VALUE("a string", "resolve", "format", format);
  }
  if (importAttributes && typeof importAttributes !== "object") {
    throw $ERR_INVALID_RETURN_PROPERTY_VALUE("an object", "resolve", "importAttributes", importAttributes);
  }
  return { __proto__: null, url, format, importAttributes };
}

function isBinary(source) {
  return isAnyArrayBuffer(source) || isArrayBufferView(source);
}

function validateLoadStrict(url, result) {
  const { source, format } = result;
  if (!isBuiltinURL(url) && typeof source !== "string" && !isBinary(source) && !formatsWithoutSource.has(format)) {
    throw $ERR_INVALID_RETURN_PROPERTY_VALUE("a string, an ArrayBuffer, or a TypedArray", "load", "source", source);
  }
  if (typeof format !== "string" && format !== undefined) {
    throw $ERR_INVALID_RETURN_PROPERTY_VALUE("a string", "load", "format", format);
  }
  return result;
}

function validateLoadSloppy(url, result) {
  if (result.format === "commonjs" && result.source == null) return result;
  return validateLoadStrict(url, result);
}

class ModuleResolveContext {
  constructor(
    public parentURL,
    public importAttributes,
    public conditions,
  ) {}
}

class ModuleLoadContext {
  constructor(
    public format,
    public importAttributes,
    public conditions,
  ) {}
}

function resolveWithHooks(specifier, parentURL, importAttributes, conditions, defaultStep): Resolution {
  const context = new ModuleResolveContext(parentURL, importAttributes, conditions);
  if (resolveHooks.length === 0) return defaultStep(specifier, context);
  return buildHooks(resolveHooks, "resolve", defaultStep, validateResolve, context)(specifier, context);
}

function loadWithHooks(url, format, importAttributes, conditions, defaultStep, validate): Loaded {
  const context = new ModuleLoadContext(format, importAttributes, conditions);
  let untouched: Loaded | undefined;
  function lastStep(urlFromHook, context) {
    const { isDefault, ...result } = defaultStep(urlFromHook, context);
    if (isDefault && urlFromHook === url) untouched = { format: result.format, source: result.source };
    return result;
  }
  const result =
    loadHooks.length === 0
      ? lastStep(url, context)
      : buildHooks(loadHooks, "load", lastStep, validate, context)(url, context);
  return {
    format: result.format,
    source: result.source,
    isDefault: untouched !== undefined && untouched.format === result.format && untouched.source === result.source,
  };
}

function assertSource(source, allowString: boolean) {
  if ((allowString && typeof source === "string") || isBinary(source)) return;
  throw $ERR_INVALID_RETURN_PROPERTY_VALUE(
    `${allowString ? "string, " : ""}array buffer, or typed array`,
    "load",
    "source",
    source,
  );
}

function createCode(source: Code["source"], loader: number, moduleType = ModuleType.Detect): Code {
  return { source, loader, moduleType };
}

// For the line that `node` shows above an uncaught exception.
const hookSourcesByPath =
  !IS_COMPILED_AHEAD_OF_TIME && require("internal/options").startedAsNode()
    ? require("internal/process/fatal_exception").hookSourcesByPath
    : undefined;

function createJavaScriptCode(key: string, source, isTypeScript: boolean, moduleType: ModuleType) {
  assertSource(source, true);
  const pathLoader = defaultLoaderForPath(withoutQuery(key), false);
  const hasJSX = pathLoader === Loader.TSX || (pathLoader === Loader.JSX && !isTypeScript);
  const loader = isTypeScript ? (hasJSX ? Loader.TSX : Loader.TS) : hasJSX ? Loader.JSX : Loader.JS;
  source = stringify(source);
  hookSourcesByPath?.set(withoutQuery(key), source);
  if (process.env.NODE_V8_COVERAGE) require("internal/v8/coverage").setModuleSource(key, source);
  return createCode(source, loader, moduleType);
}

// A hook that gives no source leaves the file to the loader of require(), which tells for itself what is in it.
function loadRequiredFileCode(key: string, url: string) {
  if (mayBeLoadedByPlugin(key) && key === urlToKey(url)) return undefined;
  throwIfDriveless(url);
  const source = readFileSync(new URL(url));
  const path = withoutQuery(key);
  let loader = defaultLoaderForPath(path, false);
  if (loader < Loader.JSX || loader > Loader.TSX) loader = Loader.JS;
  const isCommonJS =
    path.endsWith(".cjs") || path.endsWith(".cts") || detectModuleFormat(source, loader) === "commonjs";
  return createJavaScriptCode(key, source, loader >= Loader.TS, isCommonJS ? ModuleType.CommonJS : ModuleType.ESM);
}

function translate(key: string, url: string, { format, source, isDefault }: Loaded): Code | undefined {
  if (format === "builtin") {
    if (!isExistingBuiltinURL(url)) throw $ERR_UNKNOWN_BUILTIN_MODULE(`No such built-in module: ${url}`);
    return undefined;
  }
  if (isDefault) return format === "bun" ? undefined : void throwIfDriveless(url);
  switch (format) {
    case "module":
      return createJavaScriptCode(key, source, false, ModuleType.ESM);
    case "module-typescript":
      return createJavaScriptCode(key, source, true, ModuleType.ESM);
    case "commonjs":
      return source == null
        ? loadRequiredFileCode(key, url)
        : createJavaScriptCode(key, source, false, ModuleType.CommonJS);
    case "commonjs-typescript":
      return createJavaScriptCode(key, source, true, ModuleType.CommonJS);
    case "typescript":
      return createJavaScriptCode(key, source, true, ModuleType.Detect);
    case "json": {
      assertSource(source, true);
      const text = stringify(source);
      return createCode(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, Loader.JSON);
    }
    case "wasm":
      assertSource(source, false);
      return createCode(
        isArrayBufferView(source)
          ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
          : new Uint8Array(source as ArrayBuffer),
        Loader.Wasm,
      );
    case "addon":
      return createCode(`process.dlopen(module, __filename);`, Loader.JS, ModuleType.CommonJS);
  }
  if (formatsWithoutSource.has(format)) return undefined;
  if (!textFormats.has(format)) throwUnknownModuleFormat(url, format);
  assertSource(source, true);
  return createCode(stringify(source), loaderNames.indexOf(format));
}

// What the resolve hooks have said about a module, until it is loaded.
const resolutions = new Map<string, Resolution>();
function storeResolution(resolution: Resolution, type = "") {
  const key = urlToKey(resolution.url);
  resolutions.set(`${type}\0${key}`, resolution);
  return key;
}
function takeResolution(key: string, type = ""): Resolution {
  const resolution = resolutions.get(`${type}\0${key}`);
  if (resolution === undefined) return { url: keyToURL(key) };
  resolutions.delete(`${type}\0${key}`);
  return resolution;
}

// #region import

function resolveImportSync(specifier: string, parentURL, importAttributes, isImportCall = false): Resolution {
  return resolveWithHooks(specifier, parentURL, importAttributes, getImportConditions(), (specifier, context) => {
    if (hooksThread) {
      return (
        resolveWithPlugins(specifier, context, isImportCall) ??
        hooksThread.resolve(specifier, context.parentURL, context.importAttributes) ??
        defaultResolve(specifier, context, isImportCall)
      );
    }
    if (!virtualFiles?.handlesImport(specifier, context.parentURL)) {
      return defaultResolve(specifier, context, isImportCall);
    }
    const url = virtualFiles.resolveImport(specifier, context.parentURL, context.conditions);
    return { __proto__: null, url: url.href, format: getFormat(url, context, true) };
  });
}

function loadOnHooksThread(url: string, context): Loaded {
  try {
    return hooksThread!.load(url, context);
  } catch (error: any) {
    if ((error?.code !== "ENOENT" && error?.code !== "ERR_UNKNOWN_FILE_EXTENSION") || !requiresPluginLoader(url)) {
      throw error;
    }
    return { format: "bun", source: null, isDefault: true };
  }
}

function loadImportSync(url: string, format, importAttributes): Loaded {
  return loadWithHooks(
    url,
    format,
    importAttributes,
    getImportConditions(),
    (url, context) =>
      hooksThread && !isPluginModule(url)
        ? loadOnHooksThread(url, loadHooks.length ? context : { format, importAttributes })
        : {
            ...defaultLoad(url, context, false),
            isDefault: !virtualFiles?.ownsURL(url) && isDefaultLoadContext(url, context),
          },
    validateLoadSloppy,
  );
}

const neverSettlingKey = "bun:never-settles";
function isNeverSettledError(error) {
  return error?.code === "ERR_ASYNC_LOADER_REQUEST_NEVER_SETTLED";
}

function isEvalOrStdinKey(key: string) {
  return key.endsWith("[eval]") || key.endsWith("[stdin]");
}
function isInternalKey(key: string) {
  return (
    key === "bun:main" ||
    key === "bun:wrap" ||
    key.startsWith("blob:") ||
    key.startsWith("macro:") ||
    key.startsWith("/bun-vfs$$/node_modules/") ||
    key.startsWith("\0") ||
    isEvalOrStdinKey(key)
  );
}

// The engine resolves synchronously, so the thread of the hooks resolves the imports of a module before it hands it over.
const preResolvedImports = new Map<string, { resolution?: Resolution; error?: unknown }>();
async function preResolveImports(key: string, url: string, { format, source }: Loaded) {
  if (format !== "module" && format !== "module-typescript") return;
  let imports: Bun.Import[];
  try {
    imports = new Bun.Transpiler({ loader: format === "module" ? "js" : "ts" }).scanImports(stringify(source));
  } catch {
    return;
  }
  for (const { kind, path } of imports) {
    if (kind !== "import-statement") continue;
    try {
      preResolvedImports.set(`${key}\0${path}`, { resolution: await inThreadHooks!.resolve(path, url, {}) });
    } catch (error) {
      preResolvedImports.set(`${key}\0${path}`, { error });
    }
  }
}

function resolveImport(specifier: string, referrer: string, attributes, mayWait: boolean) {
  if (typeof specifier !== "string" || isInternalKey(specifier)) return undefined;

  if (inThreadHooks) {
    const preResolved = preResolvedImports.get(`${referrer}\0${specifier}`);
    if (preResolved === undefined) return undefined;
    if (preResolved.resolution === undefined) throw preResolved.error;
    const { type } = attributes;
    // The format is that of an import without attributes.
    return storeResolution(type === undefined ? preResolved.resolution : { url: preResolved.resolution.url }, type);
  }

  let parentURL: string | undefined;
  if (referrer.startsWith("macro:")) return undefined;
  if (referrer === "bun:main") {
    if (!isAbsolute(specifier) || !(hasUserHooks() || virtualFiles.ownsPath(specifier))) return undefined;
    if (shouldRequireMain(specifier)) return resolveMainAsRequired(specifier);
    specifier = pathToFileURL(specifier).href;
  } else {
    parentURL = referrer === "" ? getCWDURL() : keyToURL(referrer);
    if (!URL.canParse(parentURL!)) return undefined;
    if (!hasUserHooks() && !virtualFiles.handlesImport(specifier, parentURL)) return undefined;
  }
  try {
    return storeResolution(resolveImportSync(specifier, parentURL, attributes), attributes.type);
  } catch (error) {
    if (mayWait && isNeverSettledError(error)) return neverSettlingKey;
    throw error;
  }
}

function importOnHooksThread(specifier: string, parentURL: string, attributes, phase?: number) {
  return inThreadHooks!
    .resolve(specifier, parentURL, attributes)
    .then(resolution => importModuleByKey(storeResolution(resolution, attributes.type), attributes, phase));
}

function resolveImportCall(specifier: string, referrer: string, attributes, phase: number) {
  if (isInternalKey(specifier)) return undefined;
  const parentURL = referrer === "." ? getCWDURL() : keyToURL(referrer);
  if (!URL.canParse(parentURL)) return undefined;
  if (!hasUserHooks() && !virtualFiles.handlesImport(specifier, parentURL)) return undefined;
  if (inThreadHooks) return importOnHooksThread(specifier, parentURL, attributes, phase);
  try {
    const { type: requestedType } = attributes;
    const resolution = resolveImportSync(specifier, parentURL, attributes, true);
    if (!resolution.importAttributes) return storeResolution(resolution, requestedType);
    const { type } = resolution.importAttributes as { type?: string };
    const key = storeResolution(resolution, type);
    return type === requestedType ? key : importModuleByKey(key, type === undefined ? {} : { type }, phase);
  } catch (error) {
    if (isNeverSettledError(error)) return abandonImport();
    throw error;
  }
}

function resolveImportMeta(specifier: string, parentURL: string) {
  if (inThreadHooks) return undefined;
  if (!hasUserHooks() && !virtualFiles.handlesImport(specifier, parentURL)) return undefined;
  try {
    const { url } = resolveImportSync(specifier, parentURL, { __proto__: null });
    return url.startsWith("bun:") ? urlToKey(url) : url;
  } catch (error: any) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND" && error?.code !== "ERR_UNSUPPORTED_DIR_IMPORT") throw error;
    const { url } = error;
    if (url === undefined) return undefined;
    const requested = URL.parse(specifier, parentURL);
    return requested?.pathname === URL.parse(url)?.pathname ? requested!.href : url;
  }
}

// CommonJS whose source came from a module.register() hook. Its require() goes through those hooks too.
const specialRequireModules = new Set<string>();

function translateImport(key: string, url: string, loaded: Loaded) {
  const { format } = loaded;
  if (format == null) return throwUnknownModuleFormat(url, format);
  if (hooksThread && loaded.source != null && format.startsWith("commonjs")) specialRequireModules.add(key);
  return translate(key, url, loaded);
}

function loadImport(key: string, attributes, mayWait: boolean) {
  if (key === neverSettlingKey) return abandonImport();
  if (isInternalKey(key) || (inThreadHooks && key === Bun.main)) return undefined;
  if (key === requiredMain) return loadRequire(key, false);
  if (virtualFiles?.ownsPath(key)) virtualFiles.didLoad(key);
  else if (!hasUserHooks()) return void takeResolution(key, attributes.type);
  const { url, format, importAttributes = attributes } = takeResolution(key, attributes.type);
  if (!URL.canParse(url)) return undefined;

  if (inThreadHooks) {
    if (!mayWait) return undefined;
    return inThreadHooks.load(url, { format, importAttributes }).then(async loaded => {
      await preResolveImports(key, url, loaded);
      return fetchModuleAfterLoadHooks(key, attributes.type, translateImport(key, url, loaded));
    });
  }

  try {
    return translateImport(key, url, loadImportSync(url, format, importAttributes));
  } catch (error) {
    if (mayWait && isNeverSettledError(error)) return abandonImport();
    throw error;
  }
}

// #endregion
// #region require

function getRequiredFileFormat(filename: string) {
  switch (extname(filename)) {
    case ".cjs":
      return "commonjs";
    case ".mjs":
      return "module";
    case ".cts":
      return "commonjs-typescript";
    case ".mts":
      return "module-typescript";
    case ".json":
      return "json";
    case ".ts": {
      const type = getPackageType(filename);
      return type ? `${type}-typescript` : "typescript";
    }
    case ".js":
    case "":
      return isAbsolute(filename) ? getPackageType(filename) : undefined;
  }
}

function loadRequiredWithHooks(url: string, format, defaultFormat): Loaded {
  function defaultStep(urlFromHook: string, { format }) {
    let source: string | null = null;
    if (hasBunFormat(urlFromHook) || (format === defaultFormat && defaultsToBunLoader(urlFromHook, undefined))) {
      return { source, format: "bun", isDefault: true };
    }
    switch (format) {
      case undefined:
      case null:
      case "module":
      case "commonjs":
      case "json":
      case "module-typescript":
      case "commonjs-typescript":
      case "typescript": {
        if (urlFromHook.startsWith("data:")) {
          source = stringify(getSource(new URL(urlFromHook)));
          break;
        }
        throwIfDriveless(urlFromHook);
        const path = withoutQuery(urlToKey(urlFromHook));
        source = virtualFiles?.readSource(path) ?? readFileSync(path, "utf8");
        break;
      }
      case "builtin":
        break;
      default:
        throwUnknownModuleFormat(urlFromHook, format);
    }
    return { source, format, isDefault: format === defaultFormat && !virtualFiles?.ownsURL(urlFromHook) };
  }
  const loaded = loadWithHooks(url, format, undefined, getRequireConditions(), defaultStep, validateLoadStrict);
  loaded.format ??= format;
  if (loaded.format === "wasm") throwUnknownModuleFormat(url, "wasm");
  return loaded;
}

// Modules that were loaded while they were being resolved, by key.
const preloadedCode = new Map<string, Code | undefined>();

function resolveSpecialRequire(args: unknown[]) {
  let specifier = args[0] as string;
  const parentURL = keyToURL(args[1] as string);
  const isRequireResolve = args[3];
  let importAttributes = {};
  if (!isBuiltin(specifier)) {
    const path = isRequireResolve ? resolveRequireWithSyncHooks(args) : resolveRequireWithoutHooks.$apply(null, args);
    if (path.endsWith(".node")) return path;
    if (path.endsWith(".json") && !isRequireResolve) importAttributes = { type: "json" };
    specifier = keyToURL(path);
  }
  if (isRequireResolve) {
    if (URL.canParse(specifier) && isPluginModule(specifier)) return urlToKey(specifier);
    const resolution =
      hooksThread!.resolve(specifier, parentURL, importAttributes) ?? defaultResolve(specifier, { parentURL });
    throwIfDriveless(resolution.url);
    return urlToKey(resolution.url);
  }

  const resolution = resolveImportSync(specifier, parentURL, importAttributes);
  const { url } = resolution;
  const key = urlToKey(url);
  if ($requireMap.$has(key)) return key;
  const loaded = loadImportSync(url, resolution.format, resolution.importAttributes ?? importAttributes);
  if (loaded.format === "wasm" && !loaded.isDefault) throwUnknownModuleFormat(url, "wasm");
  const result = translateImport(key, url, loaded);
  if (loaded.format !== "builtin") preloadedCode.set(key, result);
  return key;
}

let specialRequireCaller: string | undefined;

/** It has no `cache`, `extensions` and `resolve.paths`: loadCJSModuleWithSpecialRequire() of esm/translators.js */
function specialRequire(moduleRequire: NodeJS.Require, filename: string) {
  if (!specialRequireModules.has(filename)) return undefined;
  const moduleResolve = moduleRequire.resolve;
  function callAsSpecialRequire(target, specifier) {
    specialRequireCaller = filename;
    try {
      return target(specifier);
    } finally {
      specialRequireCaller = undefined;
    }
  }
  const functions = {
    require: specifier => callAsSpecialRequire(moduleRequire, specifier),
    resolve: specifier => callAsSpecialRequire(moduleResolve, specifier),
  };
  return Object.assign(functions.require, { resolve: functions.resolve, main: process.mainModule });
}

function resolveRequireWithSyncHooks(args: unknown[]): string {
  const [request, parentFilename, , isRequireResolve, paths, parent, options] = args as any[];
  const conditions = getRequireConditions();
  const resolution = resolveWithHooks(
    request,
    parent?.$url ?? (parentFilename ? keyToURL(parentFilename) : undefined),
    undefined,
    conditions,
    (specifier: string, context) => {
      const hookConditions = conditionsForResolver(context.conditions, conditions);
      if (specifier.startsWith("bun:")) specifier = urlToKey(specifier);
      const isBuiltinSpecifier = !isRequireResolve && specifier.startsWith("node:");
      if (isBuiltinSpecifier && !isExistingBuiltinURL(specifier)) {
        throw $ERR_UNKNOWN_BUILTIN_MODULE(`No such built-in module: ${specifier}`);
      }
      if (virtualFiles?.handlesRequire(specifier, parentFilename, paths)) {
        const path = virtualFiles.resolveRequire(specifier, parentFilename, paths, parent, context.conditions);
        return { __proto__: null, url: keyToURL(path), format: undefined };
      }
      const key = resolveRequireWithoutHooks(
        specifier,
        parentFilename ?? require("internal/options").importBaseDirectory() + "/[require]",
        false,
        isRequireResolve,
        paths,
        parent,
        options,
        hookConditions,
      );
      if (isBuiltinSpecifier && key === urlToKey(specifier))
        return { __proto__: null, url: specifier, format: "builtin" };
      return { __proto__: null, url: resolvedKeyToURL(specifier, `${key}`), format: undefined };
    },
  );

  let { url } = resolution;
  if (isBuiltin(url) || isBunBuiltin(url)) url = keyToURL(url);
  if (!isExistingBuiltinURL(url)) {
    throwIfDriveless(url);
    return isRequireResolve ? urlToKey(url) : storeResolution(resolution);
  }

  // The name of a builtin module in require.cache has no prefix, if it can do without.
  const unprefixed = url.slice("node:".length);
  const name = url.startsWith("node:") && isBuiltin(unprefixed) ? unprefixed : urlToKey(url);
  if (isRequireResolve) return request === url ? url : name;
  if (request !== url && $requireMap.$has(name)) return name;
  if (loadHooks.length) {
    const defaultFormat = url.startsWith("node:") ? "builtin" : "bun";
    const loaded = loadRequiredWithHooks(url, resolution.format || defaultFormat, defaultFormat);
    if (loaded.format && loaded.format !== "builtin" && loaded.format !== "bun") {
      // require() takes a key that starts with "node:" for the builtin module.
      const key = name.startsWith("node:") ? name.slice("node:".length) : name;
      preloadedCode.set(key, translate(key, url, loaded));
      $requireMap.$delete(key);
      return key;
    }
  }
  return urlToKey(url);
}

function resolveRequire(...args: unknown[]) {
  if (typeof args[0] !== "string" || args[0] === "" || args[2] || isInternalKey(args[0])) return undefined;
  if (specialRequireCaller !== undefined && specialRequireCaller === args[1]) {
    specialRequireCaller = undefined;
    return resolveSpecialRequire(args);
  }
  if (!resolveHooks.length && !loadHooks.length && !virtualFiles?.handlesRequire(args[0], args[1], args[4])) {
    return undefined;
  }
  return resolveRequireWithSyncHooks(args);
}

function loadRequire(key: string, isExtension: boolean) {
  if (preloadedCode.has(key)) {
    const result = preloadedCode.get(key);
    preloadedCode.delete(key);
    return result;
  }
  if (isInternalKey(key) || isBuiltin(key) || isBunBuiltin(key)) return undefined;
  const { url, format } = takeResolution(key);
  const isVirtual = virtualFiles?.ownsPath(key);
  if (isVirtual) virtualFiles.didLoad(key);
  if (format === undefined) {
    if (!loadHooks.length && !isVirtual) return undefined;
    if (!isExtension && defaultLoaderForPath(key, true) === Loader.CustomExtension) return undefined;
  }
  if (format === "addon") return translate(key, url, { format });

  const defaultFormat = getRequiredFileFormat(withoutQuery(key));
  const loaded = loadRequiredWithHooks(url, format ?? defaultFormat, defaultFormat);
  if (loaded.isDefault) return undefined;
  if ((format ?? defaultFormat) === "json") loaded.format = "json";
  if (loaded.format == null) return createJavaScriptCode(key, loaded.source, false, ModuleType.Detect);
  return translate(key, url, loaded);
}

// Bun imports the entry point. Hooks see it required where Node.js requires it.
let requiredMain: string | undefined;
function shouldRequireMain(path: string) {
  if (hooksThread || require("internal/options").getOptionValue("--import").length > 0) return false;
  return !getRequiredFileFormat(path)?.startsWith("module") && !path.endsWith(".wasm");
}
function resolveMainAsRequired(path: string) {
  return (requiredMain = resolveRequireWithSyncHooks([path, undefined, false, false]));
}

// #endregion

const loaderCallbacks = {
  __proto__: null,
  resolveImport,
  resolveImportCall,
  resolveImportMeta,
  resolveRequire,
  loadImport,
  loadRequire,
  specialRequire,
};

function startHooksThread(loaders: string[]) {
  hooksThread = require("internal/modules/hooks_thread").start(loaders);
  didChangeHooks();
}

let hasWarnedAboutRegister = false;
function register(specifier, parentURL, options) {
  if (!hasWarnedAboutRegister && !process.noDeprecation) {
    hasWarnedAboutRegister = true;
    process.emitWarning(
      "`module.register()` is deprecated. Use `module.registerHooks()` instead.",
      "DeprecationWarning",
      "DEP0205",
    );
  }

  if (parentURL != null && typeof parentURL === "object" && !(parentURL instanceof URL)) {
    options = parentURL;
    parentURL = options.parentURL;
  }
  if (!hooksThread && !inThreadHooks) startHooksThread([]);
  (hooksThread ?? inThreadHooks)!.register(
    `${specifier}`,
    `${parentURL ?? "data:"}`,
    options?.data,
    options?.transferList,
  );
}

function registerCommandLineLoaders(loaders: string[]) {
  if (Bun.isMainThread) {
    const readableURIEncode = (string: string) =>
      encodeURIComponent(string).replaceAll("'", "%27").replaceAll("%22", '"').replaceAll("%2F", "/");
    const calls = loaders.map(loader => `register(${readableURIEncode(JSON.stringify(loader))}, pathToFileURL("./"))`);
    // The bundler of the built-in modules removes what reads like an import statement.
    const imports = (name: string, from: string) => ["import", "{", name, "}", "from", `"${from}"; `].join(" ");
    process.emitWarning(
      "`--experimental-loader` may be removed in the future; instead use `register()`:\n" +
        "--import 'data:text/javascript," +
        [imports("register", "node:module"), imports("pathToFileURL", "node:url")].join("") +
        `${calls.join("; ")};'`,
      "ExperimentalWarning",
    );
  }
  try {
    startHooksThread(loaders);
  } catch (error) {
    const isPrimitive = error === null || (typeof error !== "object" && typeof error !== "symbol");
    const { inspect } = require("node:util");
    writeSync(2, `${isPrimitive ? error : inspect(error)}\n`);
    process.exit(1);
  }
}

function becomeHooksThread(hooks: AsyncHooks) {
  inThreadHooks = hooks;
  didChangeHooks();
  return importOnHooksThread;
}

export default {
  becomeHooksThread,
  didReplaceStat,
  register,
  registerHooks,
  registerCommandLineLoaders,
  resolveImportSync,
  setVirtualFiles,
};
