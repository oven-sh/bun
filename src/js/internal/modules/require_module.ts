// What NodeRequireModule.cpp throws and warns about.
const { basename, dirname, isAbsolute, join, resolve, sep, toNamespacedPath } = require("node:path");
const { pathToFileURL } = Bun;
const defaults = () => require("internal/modules/defaults");

/** Throws the SyntaxError that the file has as a CommonJS module. */
function throwIfInvalidCommonJS(filename: string, checker: unknown) {
  if (!isAbsolute(filename) || filename.includes("?")) return;
  if (filename.endsWith(".js") && defaults().getPackageType(filename) === "module") return;
  let source: string;
  try {
    source = require("node:fs").readFileSync(filename, "utf8");
  } catch (error: any) {
    // The module is not on disk.
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
    throw error;
  }
  const syntax = require("internal/main/syntax");
  syntax.setChecker(checker);
  syntax.checkCommonJSSyntax(source, filename);
}

function throwRequireESMIfJavaScript(filename: string, parentPath: string) {
  const { compilesAsCommonJS, isJavaScriptLike, packageScope } = defaults();
  if (!isAbsolute(filename) || !isJavaScriptLike(filename)) return;
  let message = `require() of ES Module ${filename}${parentPath ? ` from ${parentPath}` : ""} not supported.`;
  const packageJsonPath = filename.endsWith(".js") && packageScope(filename)?.[0];
  if (filename.endsWith(".mjs")) {
    message += `\nInstead change the require of ${filename} to a dynamic import() which is available in all CommonJS modules.`;
  } else if (packageJsonPath) {
    const name = parentPath && basename(filename) === basename(parentPath) ? filename : basename(filename);
    message += compilesAsCommonJS(require("node:fs").readFileSync(filename, "utf8"))
      ? `\n${name} is treated as an ES module file as it is a .js file whose nearest parent package.json contains "type": "module" which declares all .js files in that package scope as ES modules.` +
        `\nInstead either rename ${name} to end in .cjs, change the requiring code to use dynamic import() which is available in all CommonJS modules, or change "type": "module" to "type": "commonjs" in ${toNamespacedPath(packageJsonPath)} to treat all .js files as CommonJS (using .mjs for all ES modules instead).\n`
      : `\nInstead change the require of ${name} in ${parentPath} to a dynamic import() which is available in all CommonJS modules.`;
  }
  throw $ERR_REQUIRE_ESM(message);
}

function throwIfInESMPackage(filename: string, parentPath: string) {
  if (isAbsolute(filename) && defaults().getPackageType(filename) === "module")
    throwRequireESMIfJavaScript(filename, parentPath);
}

let hasWarned = false;
function trace(filename: string, parentPath: string, ignoresNodeModules: boolean) {
  if (hasWarned || !isAbsolute(filename) || !defaults().isJavaScriptLike(filename)) return;
  if (ignoresNodeModules && parentPath.includes(`${sep}node_modules${sep}`)) return;
  hasWarned = true;
  process.emitWarning(
    (parentPath ? `CommonJS module ${parentPath} is loading ES Module ${filename} using require().\n` : "") +
      "Support for loading ES Module in require() is an experimental feature and might change at any time",
    "ExperimentalWarning",
    undefined,
    trace,
  );
}

function findTopLevelAwaits(filename: string) {
  const walk = require("internal/repl/acorn-walk");
  let source: string, ast;
  try {
    source = require("node:fs").readFileSync(filename, "utf8");
    ast = require("internal/repl/acorn").Parser.parse(source, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: true,
    });
  } catch {
    return [];
  }
  const found: any[] = [];
  walk.simple(
    ast,
    {
      AwaitExpression: node => found.push(node),
      ForOfStatement: node => node.await && found.push(node),
      VariableDeclaration: node => node.kind === "await using" && found.push(node),
    },
    { ...walk.base, Function() {} },
  );
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  return found
    .sort((a, b) => a.start - b.start)
    .map(({ loc: { start } }) => ({
      __proto__: null,
      url: pathToFileURL(filename).href,
      line: start.line,
      column: start.column + 1,
      sourceLine: lines[start.line - 1],
    }));
}

function throwAsyncModule(filename: string, requireStack: string[], asyncModules: string[] | undefined) {
  let message = "require() cannot be used on an ESM graph with top-level await. Use import() instead.";
  if (!asyncModules) message += " To see where the top-level await comes from, use --experimental-print-required-tla.";
  message += `\nRequired module: ${filename}`;
  if (requireStack.length > 0) message += `\nRequire stack:\n- ${requireStack.join("\n- ")}`;
  const locations: any[] = [];
  for (const path of asyncModules ?? []) {
    for (const location of findTopLevelAwaits(path)) {
      locations.push(location);
      // Node.js prints this above the error.
      message += `\n\n${path}:${location.line}\n\n${location.sourceLine}\n${" ".repeat(location.column - 1)}^`;
    }
  }
  const error = $ERR_REQUIRE_ASYNC_MODULE(message);
  Object.defineProperty(error, "code", {
    __proto__: null,
    value: error.code,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  const hidden = value => ({ __proto__: null, value, writable: true, configurable: true });
  Object.defineProperty(error, "requireStack", hidden(requireStack));
  if (locations.length > 0) Object.defineProperty(error, "topLevelAwaitLocations", hidden(locations));
  throw error;
}

function warnAboutModuleParent() {
  process.emitWarning(
    "module.parent is deprecated due to accuracy issues. Please use require.main to find program entry point instead.",
    "DeprecationWarning",
    "DEP0144",
  );
}

function warnAboutDoubleSlash(message: string) {
  process.emitWarning(message, "DeprecationWarning", "DEP0166");
}

function explainMissingCommonJSGlobal(error: ReferenceError) {
  require("internal/util/syntax_error").explainMissingCommonJSGlobal(error);
}

function prepareVMDefaultLoaderImport(referrer: string) {
  require("internal/shared").emitExperimentalWarning("vm.USE_MAIN_CONTEXT_DEFAULT_LOADER");
  return referrer || pathToFileURL(join(require("internal/options").importBaseDirectory(), "[import]")).href;
}

/** The nearest package.json, or null if it is unreadable. */
function readPackageScope(folder: string): any {
  for (; basename(folder) !== "node_modules"; folder = dirname(folder)) {
    try {
      return JSON.parse(require("node:fs").readFileSync(join(folder, "package.json"), "utf8").trimStart());
    } catch (error: any) {
      if (error.code !== "ENOENT") return null;
    }
    if (dirname(folder) === folder) return;
  }
}

// emitLegacyIndexDeprecation() of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/esm/resolve.js
const packagesWithGuessedMain = new Set<string>();
function warnAboutGuessedMain(pjsonPath: string, main: string, path: string, importer: string) {
  const folder = dirname(pjsonPath) + sep;
  if (packagesWithGuessedMain.$has(folder) || resolve(folder, main) === path) return;
  packagesWithGuessedMain.$add(folder);
  if (readPackageScope(dirname(path))?.type !== "module") return;
  const file = path.startsWith(folder) ? path.slice(folder.length) : basename(path);
  process.emitWarning(
    main
      ? `Package ${folder} has a "main" field set to "${main}", excluding the full filename and extension to the resolved file at "${file}", imported from ${importer}.\n Automatic extension resolution of the "main" field is deprecated for ES modules.`
      : `No "main" or "exports" field defined in the package.json for ${folder} resolving the main entry point "${file}", imported from ${importer}.\nDefault "index" lookups for the main are deprecated for ES modules.`,
    "DeprecationWarning",
    "DEP0151",
  );
}

const packageFolderURLs = new Map<string, { href: string; tried: string[] }>();

// moduleResolve() of the same file, for the requests that name no module on disk.
function resolveImportMeta(specifier: string, base: string, parent: any): string | undefined {
  if (parent !== undefined) {
    if (!require("internal/options").getOptionValue("--experimental-import-meta-resolve") || parent?.paths) return;
    if (typeof parent !== "string" && !(parent instanceof URL)) {
      throw $ERR_INVALID_ARG_TYPE("parentURL", ["string", "URL"], parent);
    }
    base = `${parent}`;
  }
  const key = `${base}\0${specifier}`;
  const cached = packageFolderURLs.$get(key);
  if (cached?.tried.every((path, i, { length }) => require("node:fs").existsSync(path) === (i === length - 1)))
    return cached.href;
  if (isAbsolute(base) || require("node:module").isBuiltin(specifier)) return;
  const isFromFile = base.startsWith("file:");
  if (isAbsolute(specifier) && (isFromFile || specifier[0] !== "/")) return;
  const isPath =
    specifier[0] === "/" ||
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../");
  const url = URL.parse(specifier, isPath ? base : undefined);
  if (url) return url.href;
  if (base.startsWith("data:") || (isPath && parent !== undefined)) {
    throw $ERR_UNSUPPORTED_RESOLVE_REQUEST(
      `Failed to resolve module specifier "${specifier}" from "${base}": Invalid relative URL or base scheme is not hierarchical.`,
    );
  }

  const name = specifier.split("/", specifier[0] === "@" ? 2 : 1).join("/");
  const isValidName =
    name[0] !== "." && (name[0] !== "@" || name.includes("/")) && !name.includes("%") && !name.includes("\\");
  const searchesNodeModules = isValidName && !require("internal/options").getOptionValue("--experimental-package-map");
  // A parent that is no file throws, in Node from the package scope lookup or else from fileURLToPath().
  if (parent !== undefined) {
    if (searchesNodeModules && URL.parse(base)?.protocol !== "file:") throw $ERR_INVALID_URL(base);
    require("node:url").fileURLToPath(base);
  }
  if (!isFromFile || !searchesNodeModules || !specifier.endsWith("/") || specifier[0] === "#") return;
  if (name.endsWith("/") || specifier.includes("%") || specifier.includes("\\")) return;

  const folder = Bun.fileURLToPath(new URL(".", base));
  const self = readPackageScope(folder);
  if (self?.name === name && self.exports != null) return;
  const tried: string[] = [];
  for (const modules of require("node:module")._nodeModulePaths(folder)) {
    tried.push(join(modules, name));
    if (!require("node:fs").existsSync(join(modules, name))) continue;
    const pjson = readPackageScope(join(modules, name));
    if (pjson === null || pjson?.exports != null) return;
    const pjsonPath = join(modules, name, "package.json");
    const { href } = new URL(`.${specifier.slice(name.length)}`, pathToFileURL(pjsonPath));
    if (packageFolderURLs.size >= 256) packageFolderURLs.clear();
    packageFolderURLs.$set(key, { href, tried });
    return href;
  }
}

const packagesWithInvalidMain = new Set<string>();
function warnAboutInvalidMain(pjsonPath: string, main: string) {
  if (packagesWithInvalidMain.$has(pjsonPath)) return;
  packagesWithInvalidMain.$add(pjsonPath);
  process.emitWarning(
    `Invalid 'main' field in '${toNamespacedPath(pjsonPath)}' of '${main}'. Please either fix that or report it to the module author`,
    "DeprecationWarning",
    "DEP0128",
  );
}

/** Set once require() calls Module._load. */
let requireBehindLoad: Function | undefined;
/** From the first store on, each require() reads Module._load: an inline cache can hide the later stores. */
function willReplaceLoad(Module: { _load(request: string, parent: unknown, isMain: boolean): unknown }) {
  if (requireBehindLoad) return;
  const { originalRequire, setLoad } = require("internal/modules/require_trace");
  setLoad(function wrapModuleLoad(id, options, tracer) {
    // Module._load() has no place for Bun's require(id, { type }).
    if ($isObject(options)) return originalRequire.$call(this, id, options, tracer);
    return Module._load(id, this, false);
  });
  requireBehindLoad = originalRequire;
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/cjs/loader.js#L1341-L1365
const relativeResolveCache = new Map<unknown, Record<string, string | null>>();
function load(requireFrom: Function, request: string, parent) {
  // Without the cache below, which would hide a require() from mocks, hooks and plugins.
  if (requireBehindLoad) return requireBehindLoad.$call(parent, request, undefined, $requireMap.$traceRequire);
  if (!parent) return requireFrom.$call(parent, request);
  const parentPath = parent.path;
  let directoryCache = relativeResolveCache.$get(parentPath);
  const filename = directoryCache?.[request];
  if (filename !== undefined) {
    const cached = (parent.$requireMap || $requireMap).$get(filename);
    if (cached !== undefined) {
      const children = $evaluateCommonJSModule(cached, parent);
      if (children && children.indexOf(cached) === -1) children.push(cached);
      return cached.exports;
    }
    delete directoryCache![request];
  }

  const resolved: any = { __proto__: null };
  $putByIdDirectPrivate(resolved, "filename", null);
  const exports = requireFrom.$call(parent, request, resolved);
  const resolvedFilename = resolved.$filename;
  if (isAbsolute(resolvedFilename ?? "")) {
    if (directoryCache === undefined) relativeResolveCache.$set(parentPath, (directoryCache = { __proto__: null }));
    directoryCache![request] = resolvedFilename;
  }
  return exports;
}

export default {
  load,
  willReplaceLoad,
  throwIfInvalidCommonJS,
  throwAsyncModule,
  throwIfInESMPackage,
  throwRequireESMIfJavaScript,
  trace,
  warnAboutInvalidMain,
  warnAboutGuessedMain,
  resolveImportMeta,
  warnAboutModuleParent,
  warnAboutDoubleSlash,
  explainMissingCommonJSGlobal,
  prepareVMDefaultLoaderImport,
};
