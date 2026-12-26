// Errors of system calls. An errno is negative.

/** Lines of "errno name description". */
const TABLE = $data.systemErrors;
const known = new Map();
function entryOf(errno) {
  const at = known.has(errno) ? -1 : TABLE.indexOf(`\n${errno} `);
  if (at >= 0) {
    const [, name, ...words] = TABLE.slice(at + 1, TABLE.indexOf("\n", at + 1)).split(" ");
    known.set(errno, [name, words.join(" ")]);
  }
  return known.get(errno);
}
const knownName = errno => entryOf(errno)?.[0] ?? $data.otherErrors[-errno];
const errnoName = errno => knownName(errno) ?? `Unknown system error ${errno}`;
const errnoText = errno => entryOf(errno)?.[1] ?? "unknown error";

/** As node:fs throws one. */
function systemError(errno, syscall, path, dest, fd) {
  const code = knownName(errno) ?? ($sys.fileCall("errnoName", "", "", -errno)[0] || "EUNKNOWN");
  const names = path ? (dest ? ` '${path}' -> '${dest}'` : ` '${path}'`) : "";
  const error = new Error(`${code}: ${errnoText(errno)}, ${syscall}${names}`);
  error.code = code;
  if (path) error.path = path;
  if (dest) error.dest = dest;
  if (fd !== undefined) error.fd = fd;
  error.syscall = syscall;
  error.errno = errno;
  return error;
}

function getSystemErrorMap() {
  const numbers = TABLE.trim()
    .split("\n")
    .map(line => parseInt(line));
  return new Map(numbers.map(errno => [errno, [...entryOf(errno)]]));
}
const partOf = (errno, part, name) =>
  Number.isInteger(errno) && errno < 0 && errno > -(2 ** 31)
    ? (entryOf(errno)?.[part] ?? `Unknown system error ${errno}`)
    : $inEngine(`node:util.${name}`)(errno);
$provide("node:util.getSystemErrorMap", getSystemErrorMap);
$provide("node:util.getSystemErrorName", function getSystemErrorName(errno) {
  return partOf(errno, 0, "getSystemErrorName");
});
$provide("node:util.getSystemErrorMessage", function getSystemErrorMessage(errno) {
  return partOf(errno, 1, "getSystemErrorMessage");
});

// src/system.ts puts these in the place of process.binding("uv"), process.binding("constants") and $processBindingConstants.

$provideLazily("binding/uv", () => {
  const binding = { errname: errnoName, getErrorMap: getSystemErrorMap };
  for (const [errno, [name]] of getSystemErrorMap()) binding[`UV_${name}`] = errno;
  return binding;
});
const groups = {};
function bare(o) {
  for (const value of Object.values(o)) if ($isObject(value)) bare(value);
  return Object.setPrototypeOf(o, null);
}
$provide("binding/constants", {
  get os() {
    return (groups.os ??= bare($data.constantsOfSystem));
  },
  get fs() {
    return (groups.fs ??= bare($data.fileConstants));
  },
  get zlib() {
    return (groups.zlib ??= bare(Object.assign($data.zlibConstants, { Z_MAX_CHUNK: Infinity })));
  },
  get crypto() {
    return require("node:crypto").constants;
  },
});

const prototypes = new Map();
/** As $ERR_CODE() would make one, for the errors of a program that works as intended. */
function codedError(C, code, message, name = C.name) {
  const prototype = prototypes.getOrInsertComputed(`${C.name} ${name} ${code}`, () =>
    Object.create(C.prototype, {
      name: { __proto__: null, value: name, writable: true, configurable: true },
      code: { __proto__: null, value: code, writable: true, enumerable: true, configurable: true },
      toString: { __proto__: null, value: toString, writable: true, configurable: true },
    }),
  );
  return Object.setPrototypeOf(new C(message), prototype);
}
function toString() {
  return `${this.name} [${this.code}]: ${this.message}`;
}

module.exports = { codedError, errnoName, errnoText, systemError };
