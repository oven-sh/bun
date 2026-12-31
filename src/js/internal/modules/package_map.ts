// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/package_map.js
const { readFileSync, realpathSync } = require("node:fs");
const { dirname, join, resolve } = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { getImportConditions, getRequireConditions, resolveInPackageJSON } = require("internal/modules/defaults");

interface PackageMap {
  path: string;
  packages: Map<string, { path: string; dependencies: Map<string, string> }>;
  keysByPath: Map<string, string>;
}
let packageMap: PackageMap | undefined;

function invalidPackageMap(path: string, reason: string, cause?) {
  const error = $ERR_PACKAGE_MAP_INVALID(`Invalid package-map.json at "${path}": ${reason}`);
  if (cause) error.cause = cause;
  return error;
}

function loadPackageMap(path: string): PackageMap {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (cause) {
    throw invalidPackageMap(path, "failed to read", cause);
  }
  path = realpathSync(path);
  let data;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    throw invalidPackageMap(path, "invalid JSON", cause);
  }
  if (!data.packages || typeof data.packages !== "object") throw invalidPackageMap(path, 'missing "packages" object');

  const map: PackageMap = { path, packages: new Map(), keysByPath: new Map() };
  const baseURL = pathToFileURL(path);
  for (const [key, { url, dependencies }] of Object.entries<any>(data.packages)) {
    if (url === "") throw invalidPackageMap(path, `package "${key}" has an empty "url" field`);
    if (url === undefined) throw invalidPackageMap(path, `package "${key}" is missing "url" field`);
    if (typeof url !== "string") {
      throw invalidPackageMap(path, `package "${key}" has invalid "url" field: expected string, got ${typeof url}`);
    }
    let packageURL: URL;
    try {
      packageURL = new URL(url, baseURL);
    } catch (cause) {
      throw invalidPackageMap(path, `package "${key}" has invalid url "${url}"`, cause);
    }
    if (packageURL.protocol !== "file:") {
      throw invalidPackageMap(
        path,
        `package "${key}" has unsupported URL scheme in url "${url}"; only file: URLs and relative URLs are currently supported`,
      );
    }
    let packagePath: string;
    try {
      packagePath = resolve(fileURLToPath(packageURL));
    } catch (cause) {
      throw invalidPackageMap(path, `package "${key}" has invalid file url "${url}"`, cause);
    }
    const other = map.keysByPath.get(packagePath);
    if (other !== undefined) {
      throw invalidPackageMap(
        path,
        `packages "${other}" and "${key}" have the same url "${url}"; this will be supported in the future`,
      );
    }
    map.packages.set(key, { path: packagePath, dependencies: new Map(Object.entries(dependencies ?? {})) });
    map.keysByPath.set(packagePath, key);
  }
  return map;
}

function getPackageMap(path: string) {
  if (packageMap !== undefined) return packageMap;
  process.emitWarning("Package maps is an experimental feature and might change at any time", "ExperimentalWarning");
  // What is left in use if the file is broken.
  packageMap = { path, packages: new Map(), keysByPath: new Map() };
  return (packageMap = loadPackageMap(path));
}

/** --experimental-package-map: the path that Bun's resolver takes in the place of a bare specifier. */
function resolveWithPackageMap(mapPath: string, specifier: string, referrer: string, isESM: boolean): string {
  const { path, packages, keysByPath } = getPackageMap(mapPath);
  let directory = resolve(referrer);
  while (!keysByPath.has(directory)) {
    if (dirname(directory) === directory) {
      throw $ERR_PACKAGE_MAP_EXTERNAL_FILE(
        `Cannot resolve "${specifier}" from "${referrer}": file is not within any package defined in ${path}`,
      );
    }
    directory = dirname(directory);
  }
  const packageName = specifier.split("/", specifier[0] === "@" ? 2 : 1).join("/");
  const subpath = "." + specifier.slice(packageName.length);
  const key = packages.get(keysByPath.get(directory)!)!.dependencies.get(packageName);
  if (key === undefined) {
    if (isESM) throw $ERR_MODULE_NOT_FOUND(`Cannot find package '${specifier}' imported from ${referrer}`);
    const error: any = new Error(`Cannot find module '${specifier}'\nRequire stack:\n- ${referrer}`);
    error.code = "MODULE_NOT_FOUND";
    error.requireStack = [referrer];
    throw error;
  }
  const target = packages.get(key);
  if (!target) {
    throw $ERR_PACKAGE_MAP_KEY_NOT_FOUND(`Package key "${key}" referenced in dependencies but not defined in ${path}`);
  }
  const packageJSON = join(target.path, "package.json");
  let text = "{}";
  try {
    text = readFileSync(packageJSON, "utf8");
  } catch {}
  const conditions = ["bun", ...(isESM ? getImportConditions() : getRequireConditions())];
  return resolveInPackageJSON(packageJSON, text, subpath, conditions, referrer, isESM) ?? join(target.path, subpath);
}

export default resolveWithPackageMap;
