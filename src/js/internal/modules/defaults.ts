// The last step of a chain of module hooks for `import`: what Bun's loader does, in the terms of Node's hooks.
// https://github.com/nodejs/node/tree/v26.12.1/lib/internal/modules/esm
const { fileURLToPath, pathToFileURL } = require("node:url");
const { dirname, extname, isAbsolute, join, sep, toNamespacedPath } = require("node:path");
const { existsSync, readFileSync, realpathSync } = require("node:fs");
const { validateString } = require("internal/validators");
const { importBaseDirectory, startedAsNode } = require("internal/options");

const resolveImportWithoutHooks: (
  specifier: string,
  referrer: string,
  conditions: string[] | undefined,
  isImportCall: boolean,
) => string = $newCppFunction("ModuleHooks.cpp", "Bun::jsFunctionResolveImportWithoutHooks", 4);
const defaultLoaderForPath: (path: string, isRequire: boolean) => number = $newCppFunction(
  "ModuleHooks.cpp",
  "Bun::jsFunctionDefaultLoaderForPath",
  2,
);
const resolveImportWithOnResolve: (specifier: string, referrer: string, isImportCall: boolean) => string | undefined =
  $newCppFunction("ModuleHooks.cpp", "Bun::jsFunctionResolveImportWithOnResolve", 3);
const builtinModuleKey: (specifier: string) => string | undefined = $bindgen(
  "resolver_jsc.bind.ts",
  "builtinModuleKey",
);
const getPluginClaim: (key: string, referrer: string) => PluginClaim = $newCppFunction(
  "ModuleHooks.cpp",
  "Bun::jsFunctionGetPluginClaim",
  2,
);
const hasImportSuffix: (key: string) => boolean = $newCppFunction(
  "ModuleHooks.cpp",
  "Bun::jsFunctionHasImportSuffix",
  1,
);
const resolverConditions: () => string[] = $newCppFunction("ModuleHooks.cpp", "Bun::jsFunctionResolverConditions", 0);
const packageScopeOnDisk: (file: string) => [path: string, type?: "module" | "commonjs"] | undefined = $bindgen(
  "resolver_jsc.bind.ts",
  "packageScope",
);
const packageJSONPath = $bindgen("resolver_jsc.bind.ts", "packageJSONPath");
const resolveInPackageJSON = $bindgen("resolver_jsc.bind.ts", "resolveInPackageJSON");
const isBuiltin: (id: string) => boolean = require("node:module").isBuiltin;

// BunLoaderType
const enum Loader {
  JSX = 1,
  JS = 2,
  TS = 3,
  TSX = 4,
  None = 254,
}

const enum PluginClaim {
  None,
  /** The filter of an `onLoad` callback, which may decline. */
  MatchesPath,
  /** A virtual module, or one in a namespace. */
  Owns,
}

// The formats that Bun has and Node.js does not are named after their loader.
const loaderNames: (string | undefined)[] = [undefined, ...$LoaderIdToLabel];
loaderNames[loaderNames.indexOf("napi")] = "addon";
loaderNames[loaderNames.indexOf("bunsh")] = "sh";
const textFormats = new Set(["css", "jsonc", "toml", "text", "yaml", "json5", "md", "xml"]);
// "bun": a builtin module that Node.js does not have, or a module of Bun.plugin().
const formatsWithoutSource = new Set(["addon", "bun", "file", "sqlite", "sqlite_embedded", "html"]);

let importConditions: readonly string[] | undefined;
let requireConditions: readonly string[] | undefined;
function initializeConditions() {
  const all = resolverConditions();
  const builtIn = ["bun", "node", "import", "default", "module-sync", "node-addons"];
  const user = all.filter(condition => !builtIn.includes(condition));
  const addons = all.includes("node-addons") ? ["node-addons"] : [];
  const sync = all.includes("module-sync") ? ["module-sync"] : [];
  importConditions = Object.freeze(["node", "import", ...sync, ...addons, ...user]);
  requireConditions = Object.freeze(["require", "node", ...addons, ...user, ...sync]);
}
function getImportConditions() {
  if (importConditions === undefined) initializeConditions();
  return importConditions!;
}
function getRequireConditions() {
  if (requireConditions === undefined) initializeConditions();
  return requireConditions!;
}
function conditionsForResolver(conditions: unknown, defaults: readonly string[]) {
  if (conditions === undefined || conditions === defaults) return undefined;
  if (!$isArray(conditions)) throw $ERR_INVALID_ARG_VALUE("context.conditions", conditions, "expected an array");
  return ["bun", "default", ...conditions];
}

// The loader keys a file by its path and query, and anything else by its URL.
const urlKeys = new Set<string>();
const pluginModulePrefix = "bun:plugin/";

// On Windows, file:///a.js names no file, but hooks can load it. Its key is the one that POSIX has.
const drivelessPaths = new Set<string>();
const driveOrSharePattern = new RegExp("^/([a-z]:|[/\\\\])", "i");
function getDrivelessPath(url: string | URL) {
  if (process.platform !== "win32") return undefined;
  if (typeof url === "string") url = new URL(url);
  if (url.protocol !== "file:" || url.host !== "") return undefined;
  const path = fileURLToPath(url, { windows: false });
  if (driveOrSharePattern.test(path)) return undefined;
  drivelessPaths.add(path);
  return path;
}
function throwIfDriveless(url: string) {
  if (process.platform !== "win32") return;
  if (url.startsWith("file:") && getDrivelessPath(url) !== undefined) fileURLToPath(url);
}
function pathToURL(path: string) {
  return (drivelessPaths.has(path) ? pathToFileURL(path, { windows: false }) : pathToFileURL(path)).href;
}

function isBunBuiltin(specifier: string) {
  const key = builtinModuleKey(specifier);
  return key !== undefined && !key.startsWith("node:") && !(key.startsWith("internal/") && isBuiltin(key));
}

function keyToURL(key: string): string {
  if (key.startsWith("node:")) return key;
  if (isAbsolute(key)) {
    // What import() names as its referrer has been through a file: URL.
    const rest = key.slice(1);
    if (rest.startsWith("data:") || rest.startsWith("blob:") || urlKeys.has(rest)) return rest;
    if (key.endsWith(sep + "[eval]") || key.endsWith(sep + "[eval1]") || key.endsWith(sep + "[stdin]")) {
      return pathToFileURL(dirname(key) + sep).href + key.slice(key.lastIndexOf("["));
    }
    const query = key.indexOf("?");
    if (query === -1) return pathToURL(key);
    return new URL(pathToURL(key.slice(0, query)) + key.slice(key[query + 1] === "#" ? query + 1 : query)).href;
  }
  if (URL.canParse(key)) return key;
  if (isBunBuiltin(key)) return `bun:${key}`;
  if (isBuiltin(key)) return `node:${key}`;
  return mayBeLoadedByPlugin(key) ? pluginModulePrefix + key : key;
}

function urlToKey(url: string): string {
  if (url.startsWith("file:")) {
    const { search, hash } = new URL(url);
    return (getDrivelessPath(url) ?? fileURLToPath(url)) + (search || (hash && "?")) + hash;
  }
  if (url.startsWith("node:")) return builtinModuleKey(url) ?? url;
  if (url.startsWith("bun:")) {
    if (isBunBuiltin(url)) return url;
    const name = url.slice("bun:".length);
    if (isBunBuiltin(name)) return builtinModuleKey(name)!;
    const key = url.slice(pluginModulePrefix.length);
    if (url.startsWith(pluginModulePrefix) && mayBeLoadedByPlugin(key)) return key;
  }
  urlKeys.add(url);
  return url;
}

// Aliases share a key (`sys` has the key of `util`), so the URL of a builtin comes from the specifier.
function resolvedKeyToURL(specifier: string, key: string) {
  const url = `node:${specifier}`;
  return key.startsWith("node:") && builtinModuleKey(url) === key ? url : keyToURL(key);
}

function isBuiltinURL(url: string) {
  return url.startsWith("node:") || (url.startsWith("bun:") && isBunBuiltin(urlToKey(url)));
}

function isExistingBuiltinURL(url: string) {
  if (!url.startsWith("node:")) return isBuiltinURL(url);
  return builtinModuleKey(url) !== undefined || (url.startsWith("node:internal/") && isBuiltin(url));
}

function withoutQuery(key: string) {
  const query = key.indexOf("?");
  return query === -1 ? key : key.slice(0, query);
}

function isPluginModule(url: string) {
  if (url.startsWith("node:")) return false;
  const key = urlToKey(url);
  const claim = getPluginClaim(key, "");
  return claim === PluginClaim.Owns || (claim === PluginClaim.MatchesPath && !isAbsolute(key));
}

function hasBunFormat(url: string) {
  if (isPluginModule(url)) return true;
  if (!url.startsWith("bun:")) return false;
  url = withoutQuery(url);
  return isBuiltinURL(url) || isPluginModule(url);
}

function mayBeLoadedByPlugin(key: string) {
  return getPluginClaim(key, "") !== PluginClaim.None;
}

// A file that only a plugin can make sense of.
function requiresPluginLoader(url: string) {
  if (!url.startsWith("file:") || !URL.canParse(url) || !mayBeLoadedByPlugin(urlToKey(url))) return false;
  if (getDrivelessPath(url) !== undefined) return true;
  const path = fileURLToPath(url);
  return defaultLoaderForPath(path, false) === Loader.None || !existsSync(path);
}

// Whether Bun's own loader handles the file when no hook asks for a specific format.
function defaultsToBunLoader(url: string, type: unknown) {
  return requiresPluginLoader(url) || (type === undefined && url.startsWith("file:") && hasImportSuffix(urlToKey(url)));
}

function getCWDURL() {
  return pathToFileURL(process.cwd() + sep).href;
}

/** Set while a virtual file system is mounted. */
let virtualFiles:
  | {
      ownsPath(path: string): boolean;
      packageScope: typeof packageScopeOnDisk;
      packageJSONPath(specifier: string, parent: string): string | undefined;
    }
  | undefined;
function setVirtualFiles(value: typeof virtualFiles) {
  virtualFiles = value;
}
function packageScope(file: string) {
  return (virtualFiles?.ownsPath(file) ? virtualFiles.packageScope : packageScopeOnDisk)(file);
}
function getPackageType(file: string) {
  return packageScope(file)?.[1];
}

let decoder: TextDecoder | undefined;
function stringify(source): string {
  return typeof source === "string" ? source : (decoder ??= new TextDecoder()).decode(source);
}

function compilesAsCommonJS(source: string) {
  try {
    require("node:vm").compileFunction(source, ["exports", "require", "module", "__filename", "__dirname"]);
    return true;
  } catch {
    return false;
  }
}

function detectModuleFormat(source, loader: Loader) {
  let text = stringify(source);
  if (loader <= Loader.JS && compilesAsCommonJS(text)) return "commonjs";
  const transpiler = new Bun.Transpiler({
    loader: loaderNames[loader] as "js",
    trimUnusedImports: false,
    deadCodeElimination: false,
    macro: false as any,
  });
  try {
    text = transpiler.transformSync(text);
  } catch {
    return hasImportStatement(transpiler, text) ? "module" : "commonjs";
  }
  return compilesAsCommonJS(text) ? "commonjs" : "module";
}

function hasImportStatement(transpiler: Bun.Transpiler, text: string) {
  try {
    return transpiler.scanImports(text).some(({ kind }) => kind === "import-statement");
  } catch {
    // It is reported when the file is loaded.
    return false;
  }
}

function isJavaScriptLike(path: string) {
  const loader = defaultLoaderForPath(path, true);
  return (loader >= Loader.JSX && loader <= Loader.TSX) || loader === Loader.None;
}

function isWasm(source) {
  return typeof source !== "string" && Buffer.from(source).subarray(0, 4).equals(Buffer.from("\0asm"));
}

function isAsset(path: string) {
  return !startedAsNode() || Bun.file(path).type !== "application/octet-stream";
}

function getFileFormat(url: URL, source, type, ignoreErrors: boolean) {
  const path = getDrivelessPath(url) ?? fileURLToPath(url);
  const extension = extname(path);
  switch (extension) {
    case ".mjs":
      return "module";
    case ".cjs":
      return "commonjs";
    case ".mts":
      return "module-typescript";
    case ".cts":
      return "commonjs-typescript";
    case ".wasm":
      return "wasm";
    case "":
      if (source == null) return getPackageType(path) === "commonjs" ? "commonjs" : null;
      if (isWasm(source)) return "wasm";
      return getPackageType(path) ?? detectModuleFormat(source, Loader.JS);
  }
  const loader = defaultLoaderForPath(path, false);
  if (loader >= Loader.JSX && loader <= Loader.TSX) {
    const packageType = (extension === ".js" || extension === ".ts") && getPackageType(path);
    const format = packageType || (source == null ? null : detectModuleFormat(source, loader));
    return format && loader >= Loader.TS ? `${format}-typescript` : format;
  }
  if (loader !== Loader.None) return loaderNames[loader];
  if (type !== undefined || isAsset(path)) return "file";
  if (ignoreErrors) return undefined;
  throw $ERR_UNKNOWN_FILE_EXTENSION(`Unknown file extension "${extension}" for ${path}`);
}

const dataURLMimePattern = new RegExp("^([^/]+/[^;,]+)(?:;[^,]*)?,");
const javaScriptMimePattern = new RegExp("^\\s*(text|application)/javascript\\s*(;\\s*charset=utf-?8\\s*)?$", "i");

function getFormat(url: URL, context, ignoreErrors: boolean) {
  const type = context.importAttributes?.type;
  if (type === "json" ? url.protocol === "file:" : textFormats.has(type)) return type;
  if (formatsWithoutSource.has(type)) return type;
  switch (url.protocol) {
    case "file:":
      return getFileFormat(url, context.source, type, ignoreErrors);
    case "data:": {
      const mime = dataURLMimePattern.exec(url.pathname)?.[1];
      if (mime === undefined) return null;
      if (javaScriptMimePattern.test(mime)) return "module";
      if (mime === "application/json") return "json";
      if (mime === "application/wasm") return "wasm";
      if (mime === "text/plain") return "text";
      return null;
    }
    case "node:":
      return "builtin";
  }
  return null;
}

function getDefaultFormat(url: string, context) {
  return hasBunFormat(url) || defaultsToBunLoader(url, context.importAttributes?.type)
    ? "bun"
    : getFormat(new URL(url), context, true);
}

function throwIfInvalidParentURL(parentURL) {
  if (parentURL !== undefined && typeof parentURL !== "string" && !(parentURL instanceof URL)) {
    throw $ERR_INVALID_ARG_TYPE("parentURL", ["string", "URL"], parentURL);
  }
}

function isRelativeOrAbsolutePath(specifier: string) {
  return (
    specifier[0] === "/" ||
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../")
  );
}

function asError(error) {
  if (!startedAsNode() || !(error instanceof ResolveMessage)) return error;
  return Object.assign(new Error(error.message), error, { code: error.code });
}

interface Resolved {
  __proto__: null;
  url: string;
  format?: string | null;
}

function defaultResolve(specifier: string, context: any = {}, isImportCall = false): Resolved {
  throwIfInvalidParentURL(context.parentURL);
  specifier = `${specifier}`;
  if (specifier.startsWith("bun:")) specifier = urlToKey(specifier);
  const parentURL = context.parentURL === undefined ? undefined : `${context.parentURL}`;
  const conditions = conditionsForResolver(context.conditions, getImportConditions());

  let referrer = specifier.startsWith("file:") ? "bun:main" : join(importBaseDirectory(), "[import]");
  if (
    parentURL !== undefined &&
    (parentURL.startsWith("file:")
      ? getDrivelessPath(parentURL) === undefined
      : parentURL.startsWith("data:") || isPluginModule(parentURL))
  ) {
    referrer = parentURLToReferrer(parentURL);
  } else if (parentURL !== undefined) {
    const isRelative = isRelativeOrAbsolutePath(specifier);
    const resolved = isRelative ? URL.parse(specifier, parentURL) : undefined;
    if (resolved) {
      specifier = resolved.href;
    } else if (isRelative) {
      throw $ERR_UNSUPPORTED_RESOLVE_REQUEST(
        `Failed to resolve module specifier "${specifier}" from "${parentURL}": Invalid relative URL or base scheme is not hierarchical.`,
      );
    }
    referrer = join(importBaseDirectory(), "[import]");
  }

  const parsed = isAbsolute(specifier) ? null : URL.parse(specifier);
  if (parsed && specifier.startsWith("data:")) return { __proto__: null, url: parsed.href };
  if (parsed?.protocol === "node:") {
    return resolveWithPlugins(specifier, context, isImportCall) ?? { __proto__: null, url: specifier };
  }

  if (parsed) throwIfDriveless(parsed.href);

  let url: string;
  try {
    url = resolvedKeyToURL(
      specifier,
      resolveImportWithoutHooks(specifier, referrer, conditions, isImportCall === true),
    );
  } catch (error) {
    // A plugin can know the scheme. Whether anything can load it is up to the load hooks.
    if (parsed === null || ["file:", "bun:", "data:"].includes(parsed.protocol) || isPluginModule(specifier)) {
      throw asError(error);
    }
    url = parsed.href;
  }
  return { __proto__: null, url, format: getDefaultFormat(url, context) };
}

function parentURLToReferrer(parentURL: string) {
  return parentURL.startsWith("file:") && parentURL.endsWith("/")
    ? join(getDrivelessPath(parentURL) ?? fileURLToPath(parentURL), "[import]")
    : urlToKey(parentURL);
}

// The thread of module.register() hooks does not have the plugins of the thread that it serves.
function resolveWithPlugins(specifier: string, context, isImportCall: boolean): Resolved | undefined {
  const { parentURL } = context;
  const referrer = parentURL === undefined ? "bun:main" : parentURLToReferrer(`${parentURL}`);
  if (
    !specifier.startsWith("node:") &&
    ((parentURL !== undefined && !isAbsolute(referrer) && isPluginModule(`${parentURL}`)) ||
      specifier.startsWith(pluginModulePrefix) ||
      getPluginClaim(specifier, referrer) === PluginClaim.Owns)
  ) {
    return defaultResolve(specifier, context, isImportCall);
  }
  const key = resolveImportWithOnResolve(specifier, referrer, isImportCall === true);
  if (key === undefined) {
    const url = isRelativeOrAbsolutePath(specifier) ? URL.parse(specifier, parentURL)?.href : specifier;
    if (url === undefined || !requiresPluginLoader(url) || getDrivelessPath(url) !== undefined) return undefined;
    if (!existsSync(fileURLToPath(url))) return undefined;
    return defaultResolve(specifier, context, isImportCall);
  }
  const url = keyToURL(key);
  return { __proto__: null, url, format: getDefaultFormat(url, context) };
}

function findPackageJSON(specifier, base: string | URL = "data:") {
  if (arguments.length === 0) throw $ERR_MISSING_ARGS("specifier");
  try {
    specifier = `${specifier}`;
  } catch {
    validateString(specifier, "specifier");
  }
  let parentURL = base;
  if (!(base instanceof URL)) {
    validateString(base, "base");
    parentURL = isAbsolute(base) ? pathToFileURL(base) : new URL(base);
  }
  if (specifier && specifier[0] !== "." && specifier[0] !== "/" && !URL.canParse(specifier)) {
    const parent = fileURLToPath(new URL("[import]", parentURL));
    const virtual = virtualFiles?.ownsPath(parent) ? virtualFiles.packageJSONPath(specifier, parent) : undefined;
    return virtual ?? packageJSONPath(specifier, parent);
  }
  const path = fileURLToPath(new URL(specifier, parentURL));
  if (path.endsWith(sep)) return toNamespacedPath(packageScope(join(path, "[import]"))?.[0]);
  if (!existsSync(path)) defaultResolve(specifier, { parentURL });
  return toNamespacedPath(packageScope(realpathSync(path))?.[0]);
}

function unsupportedScheme(url: URL, schemes: string) {
  let message = `Only URLs with a scheme in: ${schemes} are supported by the default ESM loader`;
  if (process.platform === "win32" && url.protocol.length === 2) {
    message += ". On Windows, absolute paths must be valid file:// URLs";
  }
  return $ERR_UNSUPPORTED_ESM_URL_SCHEME(`${message}. Received protocol '${url.protocol}'`);
}

const bodyFromDataURL = $bindgen("node_util_binding.bind.ts", "bodyFromDataURL");

function getSource(url: URL) {
  throwIfDriveless(url.href);
  if (url.protocol === "file:") return readFileSync(url);
  if (url.protocol !== "data:") throw unsupportedScheme(url, "file and data");
  const body = bodyFromDataURL(url.href);
  if (body === undefined) throw $ERR_INVALID_URL(url.href);
  return body;
}

function isDataImportType(type) {
  return (
    type === "json" || textFormats.has(type) || (formatsWithoutSource.has(type) && type !== "addon" && type !== "bun")
  );
}

const codeFormats = new Set([
  "module",
  "module-typescript",
  "commonjs",
  "commonjs-typescript",
  "typescript",
  "wasm",
  "addon",
]);

// `omitCommonJSSource`: module.register() hooks get no source for CommonJS, which require()'s loader then reads.
function defaultLoad(url: string, context: any, omitCommonJSSource: boolean) {
  let { format, source } = context;
  const parsed = new URL(url);
  const { protocol } = parsed;
  const type = context.importAttributes?.type;
  // What is imported as data is loaded as data. A format that only the hooks know is theirs to load.
  if (isDataImportType(type) && (codeFormats.has(format) || isDataImportType(format))) format = type;

  if (url.startsWith("node:")) {
    source = null;
    format ??= "builtin";
  } else if (hasBunFormat(url) || (format == null && source == null && defaultsToBunLoader(url, type))) {
    return { __proto__: null, format: "bun", responseURL: url, source: null };
  } else if (protocol !== "file:" && protocol !== "data:" && protocol !== "http:" && protocol !== "https:") {
    throw unsupportedScheme(parsed, "file, data, and node");
  } else if (formatsWithoutSource.has(format)) {
    source = null;
  } else if (!omitCommonJSSource || format !== "commonjs") {
    source ??= getSource(parsed);
    if (format == null) {
      format = getFormat(parsed, { importAttributes: context.importAttributes, source }, false);
      if ((omitCommonJSSource && format === "commonjs") || formatsWithoutSource.has(format)) source = null;
    }
  }

  return { __proto__: null, format, responseURL: url, source };
}

// Whether no hook has put a source or a format of its own in the context.
function isDefaultLoadContext(url: string, context) {
  return context.source == null && (context.format == null || context.format === getDefaultFormat(url, context));
}

function throwUnknownModuleFormat(url: string, format): never {
  const mime = url.startsWith("data:") ? dataURLMimePattern.exec(url.slice("data:".length))?.[1] : undefined;
  throw $ERR_UNKNOWN_MODULE_FORMAT(`Unknown module format: ${mime ?? format} for URL ${url}`);
}

export default {
  compilesAsCommonJS,
  conditionsForResolver,
  defaultLoad,
  defaultLoaderForPath,
  defaultResolve,
  detectModuleFormat,
  findPackageJSON,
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
  isJavaScriptLike,
  defaultsToBunLoader,
  requiresPluginLoader,
  isPluginModule,
  isWasm,
  keyToURL,
  loaderNames,
  isDefaultLoadContext,
  mayBeLoadedByPlugin,
  packageScope,
  getPackageType,
  resolveInPackageJSON,
  resolveWithPlugins,
  setVirtualFiles,
  stringify,
  throwIfInvalidParentURL,
  throwIfDriveless,
  throwUnknownModuleFormat,
  resolvedKeyToURL,
  urlToKey,
  withoutQuery,
};
