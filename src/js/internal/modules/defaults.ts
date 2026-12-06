// The last step of a chain of module hooks for `import`: what Bun's loader does, in the terms of Node's hooks.
// https://github.com/nodejs/node/tree/v26.12.1/lib/internal/modules/esm
const { fileURLToPath, pathToFileURL } = require("node:url");
const { dirname, extname, isAbsolute, join, sep, toNamespacedPath } = require("node:path");
const { existsSync, readFileSync, realpathSync } = require("node:fs");
const { validateString } = require("internal/validators");
const { startedAsNode } = require("internal/options");

const resolveImportWithoutHooks: (
  specifier: string,
  referrer: string,
  conditions: string[] | undefined,
  isImportCall: boolean,
) => string = $newCppFunction("ModuleHooks.cpp", "Bun::jsFunctionResolveImportWithoutHooks", 4);
const defaultLoaderOfPath: (path: string, isRequire: boolean) => number = $newCppFunction(
  "ModuleHooks.cpp",
  "Bun::jsFunctionDefaultLoaderOfPath",
  2,
);
const resolveImportWithOnResolve: (specifier: string, referrer: string, isImportCall: boolean) => string | undefined =
  $newCppFunction("ModuleHooks.cpp", "Bun::jsFunctionResolveImportWithOnResolve", 3);
const keyOfBuiltinModule: (specifier: string) => string | undefined = $bindgen(
  "resolver_jsc.bind.ts",
  "keyOfBuiltinModule",
);
const claimOfPlugins: (key: string, referrer: string) => ClaimOfPlugins = $newCppFunction(
  "ModuleHooks.cpp",
  "Bun::jsFunctionClaimOfPlugins",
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
  JSON = 7,
  Text = 14,
  None = 254,
  CustomExtension = 255,
}

const enum ClaimOfPlugins {
  None,
  /** The filter of an `onLoad` callback, which may decline. */
  MatchesPath,
  /** A virtual module, or one in a namespace. */
  Owns,
}

// The formats that Bun has and Node.js does not are named after their loader.
const loaderNames = [
  undefined,
  "jsx",
  "js",
  "ts",
  "tsx",
  "css",
  "file",
  "json",
  "jsonc",
  "toml",
  "wasm",
  "addon",
  "base64",
  "dataurl",
  "text",
  "sh",
  "sqlite",
  "sqlite_embedded",
  "html",
  "yaml",
  "json5",
  "md",
  "xml",
];
const formatsOfText = new Set(["css", "jsonc", "toml", "text", "yaml", "json5", "md", "xml"]);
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
const keysThatAreURLs = new Set<string>();
const prefixOfPluginModules = "bun:plugin/";

// On Windows, file:///a.js names no file, but hooks can load it. Its key is the one that POSIX has.
const pathsWithoutDrive = new Set<string>();
const startsWithDriveOrShare = new RegExp("^/([a-z]:|[/\\\\])", "i");
function pathWithoutDrive(url: string | URL) {
  if (process.platform !== "win32") return undefined;
  if (typeof url === "string") url = new URL(url);
  if (url.protocol !== "file:" || url.host !== "") return undefined;
  const path = fileURLToPath(url, { windows: false });
  if (startsWithDriveOrShare.test(path)) return undefined;
  pathsWithoutDrive.add(path);
  return path;
}
function throwIfWithoutDrive(url: string) {
  if (process.platform !== "win32") return;
  if (url.startsWith("file:") && pathWithoutDrive(url) !== undefined) fileURLToPath(url);
}
function pathToURL(path: string) {
  return (pathsWithoutDrive.has(path) ? pathToFileURL(path, { windows: false }) : pathToFileURL(path)).href;
}

function isBuiltinOfBun(specifier: string) {
  const key = keyOfBuiltinModule(specifier);
  return key !== undefined && !key.startsWith("node:") && !(key.startsWith("internal/") && isBuiltin(key));
}

function keyToURL(key: string): string {
  if (key.startsWith("node:")) return key;
  if (isAbsolute(key)) {
    // What import() names as its referrer has been through a file: URL.
    const rest = key.slice(1);
    if (rest.startsWith("data:") || rest.startsWith("blob:") || keysThatAreURLs.has(rest)) return rest;
    if (key.endsWith(sep + "[eval]") || key.endsWith(sep + "[eval1]") || key.endsWith(sep + "[stdin]")) {
      return pathToFileURL(dirname(key) + sep).href + key.slice(key.lastIndexOf("["));
    }
    const query = key.indexOf("?");
    if (query === -1) return pathToURL(key);
    return new URL(pathToURL(key.slice(0, query)) + key.slice(key[query + 1] === "#" ? query + 1 : query)).href;
  }
  if (URL.canParse(key)) return key;
  if (isBuiltinOfBun(key)) return `bun:${key}`;
  if (isBuiltin(key)) return `node:${key}`;
  return mayBeLoadedByPlugin(key) ? prefixOfPluginModules + key : key;
}

function urlToKey(url: string): string {
  if (url.startsWith("file:")) {
    const { search, hash } = new URL(url);
    return (pathWithoutDrive(url) ?? fileURLToPath(url)) + (search || (hash && "?")) + hash;
  }
  if (url.startsWith("node:")) return keyOfBuiltinModule(url) ?? url;
  if (url.startsWith("bun:")) {
    if (isBuiltinOfBun(url)) return url;
    if (isBuiltinOfBun(url.slice(4))) return keyOfBuiltinModule(url.slice(4))!;
    const key = url.slice(prefixOfPluginModules.length);
    if (url.startsWith(prefixOfPluginModules) && mayBeLoadedByPlugin(key)) return key;
  }
  keysThatAreURLs.add(url);
  return url;
}

// `sys` has the key of `util`.
function urlOfResolved(specifier: string, key: string) {
  const url = `node:${specifier}`;
  return key.startsWith("node:") && keyOfBuiltinModule(url) === key ? url : keyToURL(key);
}

function isBuiltinURL(url: string) {
  return url.startsWith("node:") || (url.startsWith("bun:") && isBuiltinOfBun(urlToKey(url)));
}

function isExistingBuiltinURL(url: string) {
  if (!url.startsWith("node:")) return isBuiltinURL(url);
  return keyOfBuiltinModule(url) !== undefined || (url.startsWith("node:internal/") && isBuiltin(url));
}

function withoutQuery(key: string) {
  const query = key.indexOf("?");
  return query === -1 ? key : key.slice(0, query);
}

function isOfPlugin(url: string) {
  if (url.startsWith("node:")) return false;
  const key = urlToKey(url);
  const claim = claimOfPlugins(key, "");
  return claim === ClaimOfPlugins.Owns || (claim === ClaimOfPlugins.MatchesPath && !isAbsolute(key));
}

function hasFormatOfBun(url: string) {
  if (isOfPlugin(url)) return true;
  if (!url.startsWith("bun:")) return false;
  url = withoutQuery(url);
  return isBuiltinURL(url) || isOfPlugin(url);
}

function mayBeLoadedByPlugin(key: string) {
  return claimOfPlugins(key, "") !== ClaimOfPlugins.None;
}

// A file that only a plugin can make sense of.
function isLeftToPlugins(url: string) {
  if (!url.startsWith("file:") || !URL.canParse(url) || !mayBeLoadedByPlugin(urlToKey(url))) return false;
  if (pathWithoutDrive(url) !== undefined) return true;
  const path = fileURLToPath(url);
  return defaultLoaderOfPath(path, false) === Loader.None || !existsSync(path);
}

// Unless a hook asks for the file in a format of its choice.
function isLeftToBun(url: string, type: unknown) {
  return isLeftToPlugins(url) || (type === undefined && url.startsWith("file:") && hasImportSuffix(urlToKey(url)));
}

function getCWDURL() {
  return pathToFileURL(process.cwd() + sep).href;
}

/** Set while a virtual file system is mounted. */
let virtualFiles: { ownsPath(path: string): boolean; packageScope: typeof packageScopeOnDisk } | undefined;
function setVirtualFiles(value: typeof virtualFiles) {
  virtualFiles = value;
}
function packageScope(file: string) {
  return (virtualFiles?.ownsPath(file) ? virtualFiles.packageScope : packageScopeOnDisk)(file);
}
function packageTypeOf(file: string) {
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
  const loader = defaultLoaderOfPath(path, true);
  return (loader >= Loader.JSX && loader <= Loader.TSX) || loader === Loader.None;
}

function isWasm(source) {
  return typeof source !== "string" && Buffer.from(source).subarray(0, 4).equals(Buffer.from("\0asm"));
}

function isAsset(path: string) {
  return !startedAsNode() || Bun.file(path).type !== "application/octet-stream";
}

function getFileFormat(url: URL, source, type, ignoreErrors: boolean) {
  const path = pathWithoutDrive(url) ?? fileURLToPath(url);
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
      if (source == null) return packageTypeOf(path) === "commonjs" ? "commonjs" : null;
      if (isWasm(source)) return "wasm";
      return packageTypeOf(path) ?? detectModuleFormat(source, Loader.JS);
  }
  const loader = defaultLoaderOfPath(path, false);
  if (loader >= Loader.JSX && loader <= Loader.TSX) {
    const packageType = (extension === ".js" || extension === ".ts") && packageTypeOf(path);
    const format = packageType || (source == null ? null : detectModuleFormat(source, loader));
    return format && loader >= Loader.TS ? `${format}-typescript` : format;
  }
  if (loader !== Loader.None) return loaderNames[loader];
  if (type !== undefined || isAsset(path)) return "file";
  if (ignoreErrors) return undefined;
  throw $ERR_UNKNOWN_FILE_EXTENSION(`Unknown file extension "${extension}" for ${path}`);
}

const mimeOfDataURL = new RegExp("^([^/]+/[^;,]+)(?:;[^,]*)?,");
const mimeOfJavaScript = new RegExp("^\\s*(text|application)/javascript\\s*(;\\s*charset=utf-?8\\s*)?$", "i");

function getFormat(url: URL, context, ignoreErrors: boolean) {
  const type = context.importAttributes?.type;
  if (type === "json" ? url.protocol === "file:" : formatsOfText.has(type)) return type;
  if (formatsWithoutSource.has(type)) return type;
  switch (url.protocol) {
    case "file:":
      return getFileFormat(url, context.source, type, ignoreErrors);
    case "data:": {
      const mime = mimeOfDataURL.exec(url.pathname)?.[1];
      if (mime === undefined) return null;
      if (mimeOfJavaScript.test(mime)) return "module";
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

function defaultFormatOf(url: string, context) {
  return hasFormatOfBun(url) || isLeftToBun(url, context.importAttributes?.type)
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

  let referrer = specifier.startsWith("file:") ? "bun:main" : join(process.cwd(), "[import]");
  if (
    parentURL !== undefined &&
    (parentURL.startsWith("file:")
      ? pathWithoutDrive(parentURL) === undefined
      : parentURL.startsWith("data:") || isOfPlugin(parentURL))
  ) {
    referrer = referrerOf(parentURL);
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
    referrer = join(process.cwd(), "[import]");
  }

  const parsed = isAbsolute(specifier) ? null : URL.parse(specifier);
  if (parsed && specifier.startsWith("data:")) return { __proto__: null, url: parsed.href };
  if (parsed?.protocol === "node:") {
    return resolveWithPlugins(specifier, context, isImportCall) ?? { __proto__: null, url: specifier };
  }

  if (parsed) throwIfWithoutDrive(parsed.href);

  let url: string;
  try {
    url = urlOfResolved(specifier, resolveImportWithoutHooks(specifier, referrer, conditions, isImportCall === true));
  } catch (error) {
    // A plugin can know the scheme. Whether anything can load it is up to the load hooks.
    if (parsed === null || ["file:", "bun:", "data:"].includes(parsed.protocol) || isOfPlugin(specifier)) {
      throw asError(error);
    }
    url = parsed.href;
  }
  return { __proto__: null, url, format: defaultFormatOf(url, context) };
}

function referrerOf(parentURL: string) {
  return parentURL.startsWith("file:") && parentURL.endsWith("/")
    ? join(pathWithoutDrive(parentURL) ?? fileURLToPath(parentURL), "[import]")
    : urlToKey(parentURL);
}

// The thread of module.register() hooks does not have the plugins of the thread that it serves.
function resolveWithPlugins(specifier: string, context, isImportCall: boolean): Resolved | undefined {
  const { parentURL } = context;
  const referrer = parentURL === undefined ? "bun:main" : referrerOf(`${parentURL}`);
  if (
    !specifier.startsWith("node:") &&
    ((parentURL !== undefined && !isAbsolute(referrer) && isOfPlugin(`${parentURL}`)) ||
      specifier.startsWith(prefixOfPluginModules) ||
      claimOfPlugins(specifier, referrer) === ClaimOfPlugins.Owns)
  ) {
    return defaultResolve(specifier, context, isImportCall);
  }
  const key = resolveImportWithOnResolve(specifier, referrer, isImportCall === true);
  if (key === undefined) {
    const url = isRelativeOrAbsolutePath(specifier) ? URL.parse(specifier, parentURL)?.href : specifier;
    if (url === undefined || !isLeftToPlugins(url) || pathWithoutDrive(url) !== undefined) return undefined;
    if (!existsSync(fileURLToPath(url))) return undefined;
    return defaultResolve(specifier, context, isImportCall);
  }
  const url = keyToURL(key);
  return { __proto__: null, url, format: defaultFormatOf(url, context) };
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
    return packageJSONPath(specifier, fileURLToPath(new URL("[import]", parentURL)));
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

const bodyOfDataURL = $bindgen("node_util_binding.bind.ts", "bodyOfDataURL");

function getSource(url: URL) {
  throwIfWithoutDrive(url.href);
  if (url.protocol === "file:") return readFileSync(url);
  if (url.protocol !== "data:") throw unsupportedScheme(url, "file and data");
  const body = bodyOfDataURL(url.href);
  if (body === undefined) throw $ERR_INVALID_URL(url.href);
  return body;
}

function isTypeOfData(type) {
  return (
    type === "json" || formatsOfText.has(type) || (formatsWithoutSource.has(type) && type !== "addon" && type !== "bun")
  );
}

const formatsOfCode = new Set([
  "module",
  "module-typescript",
  "commonjs",
  "commonjs-typescript",
  "typescript",
  "wasm",
  "addon",
]);

// `leavesCommonJS`: module.register() hooks get no source for CommonJS, which require()'s loader then reads.
function defaultLoad(url: string, context: any, leavesCommonJS: boolean) {
  let { format, source } = context;
  const parsed = new URL(url);
  const { protocol } = parsed;
  const type = context.importAttributes?.type;
  // What is imported as data is loaded as data. A format that only the hooks know is theirs to load.
  if (isTypeOfData(type) && (formatsOfCode.has(format) || isTypeOfData(format))) format = type;

  if (url.startsWith("node:")) {
    source = null;
    format ??= "builtin";
  } else if (hasFormatOfBun(url) || (format == null && source == null && isLeftToBun(url, type))) {
    return { __proto__: null, format: "bun", responseURL: url, source: null };
  } else if (protocol !== "file:" && protocol !== "data:" && protocol !== "http:" && protocol !== "https:") {
    throw unsupportedScheme(parsed, "file, data, and node");
  } else if (formatsWithoutSource.has(format)) {
    source = null;
  } else if (!leavesCommonJS || format !== "commonjs") {
    source ??= getSource(parsed);
    if (format == null) {
      format = getFormat(parsed, { importAttributes: context.importAttributes, source }, false);
      if ((leavesCommonJS && format === "commonjs") || formatsWithoutSource.has(format)) source = null;
    }
  }

  return { __proto__: null, format, responseURL: url, source };
}

// Whether no hook has put a source or a format of its own in the context.
function loadsAsByDefault(url: string, context) {
  return context.source == null && (context.format == null || context.format === defaultFormatOf(url, context));
}

function throwUnknownModuleFormat(url: string, format): never {
  const mime = url.startsWith("data:") ? mimeOfDataURL.exec(url.slice(5))?.[1] : undefined;
  throw $ERR_UNKNOWN_MODULE_FORMAT(`Unknown module format: ${mime ?? format} for URL ${url}`);
}

export default {
  compilesAsCommonJS,
  conditionsForResolver,
  defaultLoad,
  defaultLoaderOfPath,
  defaultResolve,
  detectModuleFormat,
  findPackageJSON,
  formatsOfText,
  formatsWithoutSource,
  getCWDURL,
  getFormat,
  getImportConditions,
  getRequireConditions,
  getSource,
  hasFormatOfBun,
  isBuiltin,
  isBuiltinOfBun,
  isBuiltinURL,
  isExistingBuiltinURL,
  isJavaScriptLike,
  isLeftToBun,
  isLeftToPlugins,
  isOfPlugin,
  isWasm,
  keyToURL,
  loaderNames,
  loadsAsByDefault,
  mayBeLoadedByPlugin,
  packageScope,
  packageTypeOf,
  resolveInPackageJSON,
  resolveWithPlugins,
  setVirtualFiles,
  stringify,
  throwIfInvalidParentURL,
  throwIfWithoutDrive,
  throwUnknownModuleFormat,
  urlOfResolved,
  urlToKey,
  withoutQuery,
};
