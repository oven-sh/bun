// What the compiler reads in place of src/js/node/path.ts, which `bun run` evaluates. The two do the same.
// Written against that file with the SHA-256 d9d6007eedc865500799acbb1587c9dcd42a3581e5b6a376e6cc7b3948c88f8b.
// When that file changes, bring the change here and write the new hash: test/internal/second-texts-of-modules.test.ts.

// Hardcoded module "node:path"
// `join`, `relative` and `resolve` follow the functions of those names in src/runtime/node/path.rs.
declare global {
  namespace $Node {
    interface ParsedPath {
      root: string;
      dir: string;
      base: string;
      ext: string;
      name: string;
    }

    /** `path.posix` and `path.win32`. */
    interface Path {
      resolve(...paths: unknown[]): string;
      normalize(path: unknown): string;
      isAbsolute(path: unknown): boolean;
      join(...paths: unknown[]): string;
      relative(from: unknown, to: unknown): string;
      toNamespacedPath<T>(path: T): T;
      dirname(path: unknown): string;
      basename(path: unknown, suffix?: unknown): string;
      extname(path: unknown): string;
      format(pathObject: unknown): string;
      parse(path: unknown): ParsedPath;
      matchesGlob(path: string, pattern: string): boolean;
      sep: "/" | "\\";
      delimiter: ":" | ";";
      win32: Win32Path;
      posix: Path;
      _makeLong<T>(path: T): T;
    }

    /** `path.win32`. A property instead of a method gives the object its own Structure, so that the compiler knows the functions of `path.posix`. */
    interface Win32Path extends Path {
      _makeLong: <T>(path: T) => T;
    }
  }
}

// Object lists a member from when it is first read. internal/validators, which is loaded at the first matchesGlob(), reads these three
// when it loads: whoever imports this module finds them read, in this order.
const { freeze: _ObjectFreeze, create: _ObjectCreate, defineProperty: _ObjectDefineProperty } = Object;

const joinUnnormalizedPosix = $bindgen("node_path.bind.ts", "joinUnnormalizedPosix");
const normalizePosix = $bindgen("node_path.bind.ts", "normalizePosix");
const relativeOfResolvedPosix = $bindgen("node_path.bind.ts", "relativeOfResolvedPosix");
const resolveWithCwdPosix = $bindgen("node_path.bind.ts", "resolveWithCwdPosix");
const tryJoinPosix = $bindgen("node_path.bind.ts", "tryJoinPosix");
const tryRelativePosix = $bindgen("node_path.bind.ts", "tryRelativePosix");
const tryResolvePosix = $bindgen("node_path.bind.ts", "tryResolvePosix");
const joinUnnormalizedWin32 = $bindgen("node_path.bind.ts", "joinUnnormalizedWin32");
const normalizeWin32 = $bindgen("node_path.bind.ts", "normalizeWin32");
const relativeOfResolvedWin32 = $bindgen("node_path.bind.ts", "relativeOfResolvedWin32");
const resolveWithCwdWin32 = $bindgen("node_path.bind.ts", "resolveWithCwdWin32");
const tryJoinWin32 = $bindgen("node_path.bind.ts", "tryJoinWin32");
const tryRelativeWin32 = $bindgen("node_path.bind.ts", "tryRelativeWin32");
const tryResolveWin32 = $bindgen("node_path.bind.ts", "tryResolveWin32");
const driveCwd = $bindgen("node_path.bind.ts", "driveCwd");
const removedInitialCwd = $bindgen("node_path.bind.ts", "removedInitialCwd");
const stringOf = $bindgen("node_path.bind.ts", "stringOf");
const toForeignCwd = $bindgen("node_path.bind.ts", "toForeignCwd");
// On Windows `process.env` is a proxy, which slows down every compiled program whose library code names it.
const getEnvUnlessOfProcess = $newCppFunction("BunProcess.cpp", "jsFunctionGetEnvUnlessOfProcess", 1);

const isWindows = process.platform === "win32";

const CHAR_DOT = 46;
const CHAR_FORWARD_SLASH = 47;
const CHAR_COLON = 58;
const CHAR_QUESTION_MARK = 63;
const CHAR_UPPERCASE_A = 65;
const CHAR_UPPERCASE_Z = 90;
const CHAR_BACKWARD_SLASH = 92;
const CHAR_LOWERCASE_A = 97;
const CHAR_LOWERCASE_Z = 122;

function prepend(first: string, rest: string[]): [string, ...string[]] {
  const all = $newArrayWithSize<string>(rest.length + 1);
  $putByValDirect(all, 0, first);
  for (let i = 0; i < rest.length; i++) $putByValDirect(all, i + 1, rest[i]);
  return all as [string, ...string[]];
}

function coerceToString(value: any): string {
  if (typeof value === "string") return value;
  if ($isUndefinedOrNull(value)) throw new TypeError("String.prototype.charCodeAt called on null or undefined");
  return `${value}`;
}

/** Whether `paths` held a `String` object. */
function convertStringObjects(paths: unknown[]): boolean {
  ("has no frames");
  let hasConverted = false;
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    if (typeof path === "string") continue;
    const string = stringOf(path);
    if (string === undefined) continue;
    $putByValDirect(paths, i, string);
    hasConverted = true;
  }
  return hasConverted;
}

function processCwd() {
  // The name is in the message if `cwd` is no function.
  const process = $process;
  return removedInitialCwd() ?? process.cwd();
}

function meansCwd(paths: string[]): boolean {
  return paths.length === 0 || (paths.length === 1 && (paths[0] === "" || paths[0] === "."));
}

const ObjectPrototype = $getPrototypeOf({})!;

/** `object[name]`, unless it is inherited from `Object.prototype`. A proxy answers for itself. */
function memberOf(object: any, name: string) {
  let holder = object;
  while (holder !== null && !$isProxyObject(holder) && !$Object.$getOwnPropertyDescriptor(holder, name)) {
    holder = $getPrototypeOf(holder);
    if (holder === ObjectPrototype) return undefined;
  }
  return object[name];
}

function _format(sep: string, pathObject: any) {
  // validateObject(), without loading internal/validators.
  if (pathObject === null || $isArray(pathObject) || typeof pathObject !== "object") {
    throw $ERR_INVALID_ARG_TYPE("pathObject", "object", pathObject);
  }
  if (
    CAN_REPLACE_BUILT_INS &&
    ("dir" in ObjectPrototype ||
      "root" in ObjectPrototype ||
      "base" in ObjectPrototype ||
      "name" in ObjectPrototype ||
      "ext" in ObjectPrototype)
  ) {
    pathObject = {
      dir: memberOf(pathObject, "dir"),
      root: memberOf(pathObject, "root"),
      base: memberOf(pathObject, "base"),
      name: memberOf(pathObject, "name"),
      ext: memberOf(pathObject, "ext"),
    };
  }
  const dir = pathObject.dir || pathObject.root;
  let base = pathObject.base;
  if (!base) {
    base = `${pathObject.name || ""}`;
    const ext = pathObject.ext;
    if (ext) base += `${ext[0] === "." ? "" : "."}${ext}`;
  }
  if (!dir) return `${base}`;
  return dir === pathObject.root ? `${dir}${base}` : `${dir}${sep}${base}`;
}

// A script can replace String.fromCharCode.
const ASCII_FROM_UPPERCASE_A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz";

/** `this` is the number that `tryResolveWin32` returned. */
function finishResolveWin32(this: number, ...paths: any[]): string {
  if (this >= 0) {
    if (convertStringObjects(paths)) return originalResolveWin32.$apply(undefined, paths);
    throw $ERR_INVALID_ARG_TYPE(`paths[${this}]`, "string", paths[this]);
  }
  const letter = ~this;
  if (letter !== 0) {
    const device = `${ASCII_FROM_UPPERCASE_A[letter - CHAR_UPPERCASE_A]}:`;
    const fromEnv = getEnvUnlessOfProcess(`=${device}`);
    const cwd = (fromEnv === undefined ? driveCwd(letter) : fromEnv) ?? processCwd();
    return resolveWithCwdWin32.$apply(
      undefined,
      prepend(cwd === undefined ? `${device}\\` : coerceToString(cwd), paths),
    );
  }
  const cwd = processCwd();
  if (isWindows && paths.length === 0) return cwd;
  const cwdString = coerceToString(cwd);
  const code = cwdString.$charCodeAt(0);
  const startsWithSep = code === CHAR_FORWARD_SLASH || code === CHAR_BACKWARD_SLASH;
  if (!(paths.length === 0 || (startsWithSep && meansCwd(paths)))) {
    return resolveWithCwdWin32.$apply(undefined, prepend(cwdString, paths));
  }
  return isWindows ? cwd : toForeignCwd(cwdString);
}

function joinConvertingWin32() {
  ("has no frames");
  let result = joinUnnormalizedWin32.$apply(undefined, arguments as any);
  if (result === undefined) return ".";
  result = win32.normalize(result);
  return result;
}

const win32 = {
  resolve() {
    const count = $argumentCount();
    const result =
      count === 1
        ? tryResolveWin32($argument(0))
        : count === 2
          ? tryResolveWin32($argument(0), $argument(1))
          : count === 3
            ? tryResolveWin32($argument(0), $argument(1), $argument(2))
            : tryResolveWin32.$apply(undefined, arguments as any);
    return typeof result === "string" ? result : finishResolveWin32.$apply(result, arguments as any);
  },
  normalize: normalizeWin32,
  isAbsolute: $bindgen("node_path.bind.ts", "isAbsoluteWin32"),
  // No tail call of `normalize`: a replacement that calls `join` has to overflow the stack.
  join() {
    const count = $argumentCount();
    let result =
      count === 2
        ? tryJoinWin32($argument(0), $argument(1))
        : count === 3
          ? tryJoinWin32($argument(0), $argument(1), $argument(2))
          : tryJoinWin32.$apply(undefined, arguments as any);
    if (result === undefined) return ".";
    if (result === null) return joinConvertingWin32.$apply(undefined, arguments as any);
    const normalize = win32.normalize;
    if (normalize !== normalizeWin32) {
      result = normalize.$call(win32, joinUnnormalizedWin32.$apply(undefined, arguments as any));
    }
    return result;
  },
  relative(from: any, to: any) {
    if (typeof from !== "string") from = stringOf(from) ?? from;
    if (typeof to !== "string") to = stringOf(to) ?? to;
    const result = tryRelativeWin32(from, to);
    if (!result && from === to) return "";
    const resolve = win32.resolve;
    if (result !== undefined && resolve === originalResolveWin32) {
      const secondResolve = win32.resolve;
      if (secondResolve === resolve) return result;
      from = resolve(from);
      to = secondResolve.$call(win32, to);
    } else {
      from = resolve.$call(win32, from);
      to = win32.resolve(to);
    }
    return from === to ? "" : relativeOfResolvedWin32(coerceToString(from), coerceToString(to));
  },
  toNamespacedPath(path: any) {
    const string = typeof path === "string" ? path : stringOf(path);
    if (!string) return path;
    const resolvedPath = win32.resolve(string);
    if (resolvedPath.length <= 2) return string;
    const text = `${resolvedPath}`;
    const code = text.$charCodeAt(0);
    if (code === CHAR_BACKWARD_SLASH) {
      if (text.$charCodeAt(1) === CHAR_BACKWARD_SLASH) {
        const next = text.$charCodeAt(2);
        if (next !== CHAR_QUESTION_MARK && next !== CHAR_DOT) return `\\\\?\\UNC\\${text.$substr(2)}`;
      }
    } else if (
      ((code >= CHAR_UPPERCASE_A && code <= CHAR_UPPERCASE_Z) ||
        (code >= CHAR_LOWERCASE_A && code <= CHAR_LOWERCASE_Z)) &&
      text.$charCodeAt(1) === CHAR_COLON &&
      text.$charCodeAt(2) === CHAR_BACKWARD_SLASH
    ) {
      return `\\\\?\\${text}`;
    }
    return resolvedPath;
  },
  dirname: $bindgen("node_path.bind.ts", "dirnameWin32"),
  basename: $bindgen("node_path.bind.ts", "basenameWin32"),
  extname: $bindgen("node_path.bind.ts", "extnameWin32"),
  format: _format.bind(null, "\\"),
  parse: $bindgen("node_path.bind.ts", "parseWin32"),
  sep: "\\",
  delimiter: ";",
  win32: undefined! as $Node.Win32Path,
  posix: undefined! as $Node.Path,
  _makeLong: undefined! as $Node.Path["_makeLong"],
  matchesGlob: undefined! as $Node.Path["matchesGlob"],
} as $Node.Win32Path;

/** `this` is the number that `tryResolvePosix` returned. */
function finishResolvePosix(this: number, ...paths: any[]): string {
  if (this >= 0) {
    if (convertStringObjects(paths)) return originalResolvePosix.$apply(undefined, paths);
    throw $ERR_INVALID_ARG_TYPE(`paths[${this}]`, "string", paths[this]);
  }
  if (meansCwd(paths)) {
    let cwd = processCwd();
    if (isWindows) cwd = toForeignCwd(coerceToString(cwd));
    if (coerceToString(cwd).$charCodeAt(0) === CHAR_FORWARD_SLASH) return cwd;
  }
  const cwd = coerceToString(processCwd());
  return resolveWithCwdPosix.$apply(undefined, prepend(isWindows ? toForeignCwd(cwd) : cwd, paths));
}

function joinConvertingPosix() {
  ("has no frames");
  let result = joinUnnormalizedPosix.$apply(undefined, arguments as any);
  if (result === undefined) return ".";
  result = posix.normalize(result);
  return result;
}

const posix = {
  resolve() {
    const count = $argumentCount();
    const result =
      count === 1
        ? tryResolvePosix($argument(0))
        : count === 2
          ? tryResolvePosix($argument(0), $argument(1))
          : count === 3
            ? tryResolvePosix($argument(0), $argument(1), $argument(2))
            : tryResolvePosix.$apply(undefined, arguments as any);
    return typeof result === "string" ? result : finishResolvePosix.$apply(result, arguments as any);
  },
  normalize: normalizePosix,
  isAbsolute: $bindgen("node_path.bind.ts", "isAbsolutePosix"),
  // No tail call of `normalize`: a replacement that calls `join` has to overflow the stack.
  join() {
    const count = $argumentCount();
    if (count === 1) {
      let path = $argument(0);
      if (typeof path === "string" && path.length !== 0) {
        path = posix.normalize(path);
        return path;
      }
    }
    let result =
      count === 2
        ? tryJoinPosix($argument(0), $argument(1))
        : count === 3
          ? tryJoinPosix($argument(0), $argument(1), $argument(2))
          : tryJoinPosix.$apply(undefined, arguments as any);
    if (result === undefined) return ".";
    if (result === null) return joinConvertingPosix.$apply(undefined, arguments as any);
    const normalize = posix.normalize;
    if (normalize !== normalizePosix) {
      result = normalize.$call(posix, joinUnnormalizedPosix.$apply(undefined, arguments as any));
    }
    return result;
  },
  relative(from: any, to: any) {
    if (typeof from !== "string") from = stringOf(from) ?? from;
    if (typeof to !== "string") to = stringOf(to) ?? to;
    const result = tryRelativePosix(from, to);
    if (!result && from === to) return "";
    const resolve = posix.resolve;
    if (result !== undefined && resolve === originalResolvePosix) {
      const secondResolve = posix.resolve;
      if (secondResolve === resolve) return result;
      from = resolve(from);
      to = secondResolve.$call(posix, to);
    } else {
      from = resolve.$call(posix, from);
      to = posix.resolve(to);
    }
    return from === to ? "" : relativeOfResolvedPosix(coerceToString(from), coerceToString(to));
  },
  toNamespacedPath(path: any) {
    return path;
  },
  dirname: $bindgen("node_path.bind.ts", "dirnamePosix"),
  basename: $bindgen("node_path.bind.ts", "basenamePosix"),
  extname: $bindgen("node_path.bind.ts", "extnamePosix"),
  format: _format.bind(null, "/"),
  parse: $bindgen("node_path.bind.ts", "parsePosix"),
  sep: "/",
  delimiter: ":",
  win32,
  posix: undefined! as $Node.Path,
  _makeLong: undefined! as $Node.Path["_makeLong"],
  matchesGlob: undefined! as $Node.Path["matchesGlob"],
} as $Node.Path;

const originalResolveWin32 = win32.resolve;
const originalResolvePosix = posix.resolve;

win32.win32 = win32;
posix.posix = win32.posix = posix;
win32._makeLong = win32.toNamespacedPath;
posix._makeLong = posix.toNamespacedPath;

type Glob = import("bun").Glob;

// the most-recently used glob is memoized in case `matchesGlob` is called in a
// loop with the same pattern
let prevGlob: Glob | undefined;
let prevPattern: string | undefined;
// What validateString() of internal/validators does. That module would keep node:url and util.inspect in every executable that imports node:path.
function validateStringWithoutValidators(value: unknown, name: string) {
  ("has no frames");
  if (typeof value !== "string") throw $ERR_INVALID_ARG_TYPE(name, "string", value);
}
function matchesGlob(isWindows: boolean, path: string, pattern: string) {
  const { validateString } =
    IS_COMPILED_AHEAD_OF_TIME && !CAN_REPLACE_BUILT_INS
      ? { validateString: validateStringWithoutValidators }
      : require("internal/validators");
  let glob: Glob;

  validateString(path, "path");
  if (isWindows) path = path.replaceAll("\\", "/");

  if (prevGlob) {
    $assert(prevPattern !== undefined);
    if (prevPattern === pattern) {
      glob = prevGlob;
    } else {
      validateString(pattern, "pattern");
      if (isWindows) pattern = pattern.replaceAll("\\", "/");
      glob = prevGlob = new Bun.Glob(pattern);
      prevPattern = pattern;
    }
  } else {
    validateString(pattern, "pattern");
    if (isWindows) pattern = pattern.replaceAll("\\", "/");
    glob = prevGlob = new Bun.Glob(pattern);
    prevPattern = pattern;
  }

  return glob.match(path);
}

posix.matchesGlob = matchesGlob.bind(null, false);
win32.matchesGlob = matchesGlob.bind(null, true);

export default process.platform === "win32" ? win32 : posix;
