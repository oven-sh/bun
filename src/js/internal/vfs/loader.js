// The files and folders that require() and import try in a mounted file system, which Bun's resolver cannot list.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/cjs/loader.js
const { readFileSync, realpathSync, statSync } = require("node:fs");
const { basename, delimiter, dirname, isAbsolute, normalize, resolve, sep } = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const Module = require("node:module");
const { resolveInPackageJSON, withoutQuery } = require("internal/modules/defaults");
const { getNormalizedVfsRoot } = require("internal/vfs/router");

const statOnDisk = $bindgen("NodeModuleModule.bind.ts", "_stat");

let findVFSOrRoot;
/** What the program stored to Module._stat. It serves the paths that only it knows from functions of node:fs. */
let replacedStat;
/** The keys that the registries of modules may hold. */
const loadedKeys = new Set();

function isMounted(path) {
  return findVFSOrRoot !== undefined && findVFSOrRoot(withoutQuery(path)) !== null;
}

/** Whether `path` exists only according to the replaced Module._stat. */
function isSyntheticPath(path) {
  return replacedStat !== undefined && statOnDisk(path) < 0 && replacedStat(path) >= 0;
}

function ownsPath(path) {
  return typeof path === "string" && isAbsolute(path) && (isMounted(path) || isSyntheticPath(path));
}

function stat(path) {
  if (replacedStat !== undefined && !isMounted(path)) return replacedStat(path);
  try {
    return statSync(path).isDirectory() ? 1 : 0;
  } catch (error) {
    if (error.code === "ERR_ACCESS_DENIED") throw error;
    return -1;
  }
}

function readPackage(directory) {
  const path = resolve(directory, "package.json");
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  if (text[0] === "\uFEFF") text = text.slice(1);
  try {
    const { name, main, type, exports } = JSON.parse(text);
    return { path, text, name, main: typeof main === "string" ? main : undefined, type, exports };
  } catch {
    throw $ERR_INVALID_PACKAGE_CONFIG(`Invalid package config ${path}.`);
  }
}

function nearestPackage(file) {
  const root = getResolutionRoot(file);
  for (let directory = dirname(file); basename(directory) !== "node_modules"; directory = dirname(directory)) {
    const found = readPackage(directory);
    if (found || directory === dirname(directory) || directory.length <= root?.length) return found;
  }
}

function readSource(path) {
  if (isSyntheticPath(path)) return require("node:fs").readFileSync(path, "utf8");
}

function ownsURL(url) {
  if (typeof url !== "string" || !url.startsWith("file:")) return false;
  try {
    return ownsPath(fileURLToPath(url));
  } catch {
    return false;
  }
}

function getResolutionRoot(path) {
  const found = findVFSOrRoot?.(path);
  if (found == null) return undefined;
  const boundary = found.vfs === null ? getNormalizedVfsRoot() : found.vfs.mountPoint;
  return path.startsWith(boundary) ? boundary : undefined;
}

function isRelative(request) {
  if (request[0] !== ".") return false;
  const rest = request[1] === "." ? request.slice(2) : request.slice(1);
  return rest === "" || rest[0] === "/" || (process.platform === "win32" && rest[0] === "\\");
}

function handlesImport(specifier, parentURL) {
  if (Module.isBuiltin(specifier)) return false;
  if (ownsURL(parentURL) || ownsURL(specifier) || ownsPath(specifier)) return true;
  return isRelative(specifier) && ownsURL(URL.parse(specifier, parentURL)?.href);
}

function resolveImport(specifier, parentURL = pathToFileURL(process.cwd() + "/").href, conditions) {
  const importer = { path: fileURLToPath(parentURL), conditions, isESM: true };
  const isPathOrURL = isRelative(specifier) || isAbsolute(specifier) || URL.canParse(specifier);
  const url = isPathOrURL ? new URL(specifier, parentURL) : undefined;
  if (url !== undefined && url.protocol !== "file:") return url;
  const request = isPathOrURL ? fileURLToPath(url) : specifier;
  const directory = parentURL.endsWith("/") ? importer.path : dirname(importer.path);
  const filename = find(request, isPathOrURL ? [""] : Module._nodeModulePaths(directory), importer);
  if (filename)
    return new URL(isAbsolute(filename) ? pathToFileURL(filename) + (url ? url.search + url.hash : "") : filename);
  const error = $ERR_MODULE_NOT_FOUND(
    `Cannot find ${isPathOrURL ? "module" : "package"} '${request}' imported from ${importer.path}`,
  );
  if (isPathOrURL) error.url = url.href;
  throw error;
}

function handlesRequire(request, parentFilename, paths) {
  if (Module.isBuiltin(request)) return false;
  if (replacedStat !== undefined && resolvesToSyntheticPath(request, parentFilename, paths)) return true;
  if (isAbsolute(request)) return ownsPath(request);
  if (request.startsWith("file:")) return ownsURL(request);
  if ($isArray(paths)) return paths.some(path => typeof path === "string" && ownsPath(resolve(path)));
  if (ownsPath(parentFilename)) return true;
  return (
    isRelative(request) && typeof parentFilename === "string" && ownsPath(resolve(dirname(parentFilename), request))
  );
}

function resolvesToSyntheticPath(request, parentFilename, paths) {
  if (typeof parentFilename !== "string") return false;
  try {
    return isSyntheticPath(resolveRequire(request, parentFilename, paths, undefined, ["node", "require"]));
  } catch {
    return false;
  }
}

function getGlobalPaths() {
  return (process.env.NODE_PATH ?? "").split(delimiter).filter(Boolean);
}

function lookupPaths(request, parentFilename, parent, optionPaths) {
  if (isAbsolute(request)) return [""];
  if (isRelative(request)) return optionPaths ?? [dirname(parentFilename)];
  if (optionPaths) {
    return [...new Set(optionPaths.flatMap(path => [...Module._nodeModulePaths(path), ...getGlobalPaths()]))];
  }
  const paths = parent?.paths?.length ? parent.paths : Module._nodeModulePaths(dirname(parentFilename));
  return [...paths, ...getGlobalPaths()];
}

function tryFile(path) {
  if (stat(path) !== 0) return;
  return isSyntheticPath(path) ? require("node:fs").realpathSync(path) : realpathSync(path);
}

function tryExtensions(basePath, extensions) {
  for (const extension of extensions) {
    const filename = tryFile(basePath + extension);
    if (filename) return filename;
  }
}

function tryPackage(directory, extensions, request, importer) {
  const { main, path: pjsonPath } = readPackage(directory) ?? {};
  if (!main) return tryExtensions(resolve(directory, "index"), extensions);
  const filename = resolve(directory, main);
  let actual =
    tryFile(filename) ?? tryExtensions(filename, extensions) ?? tryExtensions(resolve(filename, "index"), extensions);
  if (actual) return actual;
  actual = tryExtensions(resolve(directory, "index"), extensions);
  if (!actual) {
    if (importer.isESM) throw $ERR_MODULE_NOT_FOUND(`Cannot find package '${filename}' imported from ${importer.path}`);
    const message = `Cannot find module '${filename}'. Please verify that the package.json has a valid "main" entry`;
    throw notFound(message, { path: pjsonPath, requestPath: request });
  }
  process.emitWarning(
    `Invalid 'main' field in '${pjsonPath}' of '${main}'. Please either fix that or report it to the module author`,
    "DeprecationWarning",
    "DEP0128",
  );
  return actual;
}

function notFound(message, details) {
  return Object.assign(new Error(message), { code: "MODULE_NOT_FOUND" }, details);
}

function resolveInPackage({ path, text }, request, importer) {
  const target = resolveInPackageJSON(path, text, request, importer.conditions, importer.path ?? "", importer.isESM);
  if (target === undefined) return;
  if (!isAbsolute(target)) {
    if (Module.isBuiltin(target)) return target.startsWith("node:") ? target : `node:${target}`;
    return findPath(target, Module._nodeModulePaths(dirname(path)), importer);
  }
  const filename = tryFile(target);
  if (filename) return filename;
  if (importer.isESM) throw $ERR_MODULE_NOT_FOUND(`Cannot find module '${target}' imported from ${importer.path}`);
  throw notFound(`Cannot find module '${target}'`, { path: dirname(path) });
}

function find(request, paths, importer) {
  if (!isAbsolute(request) && !isRelative(request) && importer.path) {
    const own = nearestPackage(importer.path);
    let found;
    if (own && request[0] === "#") found = resolveInPackage(own, request, importer);
    else if (own?.name && (request === own.name || request.startsWith(`${own.name}/`))) {
      found = resolveInPackage(own, "." + request.slice(own.name.length), importer);
    }
    if (found) return found;
  }
  return findPath(request, paths, importer);
}

const trailingSlash = new RegExp("(^|/)\\.{1,2}$|/$");

function findPath(request, paths, importer) {
  const packageName =
    isAbsolute(request) || isRelative(request) ? undefined : request.split("/", request[0] === "@" ? 2 : 1).join("/");
  const isInsidePath = !isRelative(request) || !normalize(request).startsWith("..");
  const extensions = Object.keys(Module._extensions);
  for (const directory of paths) {
    if (typeof directory !== "string") throw $ERR_INVALID_ARG_TYPE("paths", "array of strings", paths);
    if (isInsidePath && directory && stat(directory) !== 1) continue;
    const found = packageName && readPackage(resolve(directory, packageName));
    const exported = found && resolveInPackage(found, "." + request.slice(packageName.length), importer);
    if (exported) return exported;
    const basePath = resolve(directory, request);
    let filename;
    if (!trailingSlash.test(request)) filename = tryFile(basePath) ?? tryExtensions(basePath, extensions);
    if (!filename && stat(basePath) === 1) filename = tryPackage(basePath, extensions, request, importer);
    if (filename) return filename;
  }
}

function resolveRequire(request, parentFilename, paths, parent, conditions) {
  if (request.startsWith("file:")) request = fileURLToPath(request);
  const importer = { path: parentFilename, conditions, isESM: false };
  const filename = find(request, lookupPaths(request, parentFilename, parent, paths), importer);
  if (filename) return filename;

  const requireStack = [];
  for (let cursor = parent; cursor; cursor = cursor.parent) requireStack.push(cursor.filename || cursor.id);
  let message = `Cannot find module '${request}'`;
  if (requireStack.length > 0) message += `\nRequire stack:\n- ${requireStack.join("\n- ")}`;
  throw notFound(message, { requireStack });
}

function packageScope(file) {
  const found = nearestPackage(file);
  return found && [found.path, found.type === "module" || found.type === "commonjs" ? found.type : undefined];
}

function packageJSONPath(specifier, parentPath) {
  const name = specifier.split("/", specifier[0] === "@" ? 2 : 1).join("/");
  if ((name[0] === "@" && !name.includes("/")) || name.includes("%") || name.includes("\\")) return;
  const own = nearestPackage(parentPath);
  if (own?.name === name && own.exports != null) return own.path;
  for (const directory of Module._nodeModulePaths(dirname(parentPath))) {
    if (stat(resolve(directory, name)) === 1) return resolve(directory, name, "package.json");
  }
  throw $ERR_MODULE_NOT_FOUND(`Cannot find package '${name}' imported from ${parentPath}`);
}

const virtualFiles = {
  __proto__: null,
  handlesImport,
  handlesRequire,
  didLoad(key) {
    loadedKeys.add(key);
  },
  ownsPath,
  ownsURL,
  packageJSONPath,
  packageScope,
  readSource,
  resolveImport,
  resolveRequire,
};

function install(findMount) {
  findVFSOrRoot = findMount;
  require("internal/modules/hooks").setVirtualFiles(virtualFiles);
}

function uninstall() {
  findVFSOrRoot = undefined;
  if (replacedStat === undefined) require("internal/modules/hooks").setVirtualFiles(undefined);
}

function replaceStat(stat) {
  replacedStat = stat;
  require("internal/modules/hooks").setVirtualFiles(virtualFiles);
}

function purgeCaches(mountPoint) {
  const prefix = mountPoint + sep;
  const cache = Module._cache;
  for (const key of loadedKeys) {
    if (!key.startsWith(prefix)) continue;
    loadedKeys.delete(key);
    delete cache[key];
  }
}

export default { install, uninstall, purgeCaches, replaceStat, nearestPackage, packageScope, readPackage };
