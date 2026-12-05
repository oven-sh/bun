// Implementation for `require('node:module')._initPaths`. Exists only as a
// compatibility stub. Calling this does not affect the actual CommonJS loader.
export function _initPaths() {
  const homeDir: string | undefined = process.platform === "win32" ? process.env.USERPROFILE : Bun.env.HOME;
  const nodePath: string | undefined = process.platform === "win32" ? process.env.NODE_PATH : Bun.env.NODE_PATH;

  // process.execPath is $PREFIX/bin/node except on Windows where it is
  // $PREFIX\node.exe where $PREFIX is the root of the Node.js installation.
  const path = require("node:path");
  const prefixDir =
    process.platform === "win32" ? path.resolve(process.execPath, "..") : path.resolve(process.execPath, "..", "..");

  const paths = [path.resolve(prefixDir, "lib", "node")];

  if (homeDir) {
    paths.unshift(path.resolve(homeDir, ".node_libraries"));
    paths.unshift(path.resolve(homeDir, ".node_modules"));
  }

  if (nodePath) {
    paths.unshift(...nodePath.split(path.delimiter).filter(Boolean));
  }

  const M = require("node:module");
  M.globalPaths = paths;
}

export function findPackageJSON(specifier: unknown) {
  if (arguments.length === 0) throw $ERR_MISSING_ARGS("specifier");
  // Node's `base = 'data:'`. Read from `arguments`, so that `length` is 1 as in Node.
  let base: unknown = arguments[1];
  if (base === undefined) base = "data:";
  const { validateString } = require("internal/validators");
  try {
    specifier = `${specifier}`;
  } catch {
    validateString(specifier, "specifier");
  }

  const path = require("node:path");
  const { fileURLToPath, pathToFileURL } = require("node:url");
  let parentURL = base as URL;
  if (!require("internal/url").isURL(base)) {
    validateString(base, "base");
    parentURL = path.isAbsolute(base) ? pathToFileURL(base) : new URL(base);
  }

  // Node looks up a package.json from the parent of a path, so a directory needs a trailing separator.
  function searchStart(file: string) {
    return file.endsWith(path.sep) ? file : path.dirname(file);
  }

  const name = specifier as string;
  const isRelativeOrAbsolute =
    name[0] === "/" || name === "." || name === ".." || name.startsWith("./") || name.startsWith("../");
  if (isRelativeOrAbsolute || URL.canParse(name)) {
    const target = fileURLToPath(new URL(name, parentURL));
    const kind = $bindgen("NodeModuleModule.bind.ts", "_stat")(target);
    if (kind < 0) {
      throw $ERR_MODULE_NOT_FOUND(`Cannot find module '${target}' imported from ${fileURLToPath(parentURL)}`);
    }
    // A directory is not resolved further: Node takes it from ERR_UNSUPPORTED_DIR_IMPORT.
    const checkPath = kind === 1 ? target : require("node:fs").realpathSync(target);
    const packageJSON = $bindgen("resolver_jsc.bind.ts", "closestPackageJson")(searchStart(checkPath));
    return packageJSON === null ? undefined : path.toNamespacedPath(packageJSON);
  }

  if (parentURL.protocol !== "file:") throw $ERR_INVALID_URL(`${parentURL}`);
  const basePath = fileURLToPath(parentURL);
  let separatorIndex = name.indexOf("/");
  let validPackageName = true;
  if (name[0] === "@") {
    if (separatorIndex === -1) {
      validPackageName = false;
    } else {
      separatorIndex = name.indexOf("/", separatorIndex + 1);
    }
  }
  const packageName = separatorIndex === -1 ? name : name.slice(0, separatorIndex);
  if (!validPackageName || packageName[0] === "." || packageName.includes("%") || packageName.includes("\\")) {
    throw $ERR_INVALID_MODULE_SPECIFIER(
      `Invalid module "${name}" is not a valid package name imported from ${basePath}`,
    );
  }
  const packageJSON = $bindgen("resolver_jsc.bind.ts", "packageJsonOfPackage")(searchStart(basePath), packageName);
  if (packageJSON === null) {
    throw $ERR_MODULE_NOT_FOUND(`Cannot find package '${packageName}' imported from ${basePath}`);
  }
  return packageJSON;
}
