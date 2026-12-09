"use strict";
// `bun:ffi`, `Bun.FFI` and `Bun.mmap`, from ffi.ts and ffi_body.rs
const coded = (code, message, type = TypeError) => binding.coded(new type(message), code);
const invalid = message => coded("ERR_INVALID_ARG_TYPE", message);
const isObject = v => Object(v) === v;
const own = (o, name) => (Object.hasOwn(o, name) ? o[name] : undefined);
const truthy = (o, name) => (o = binding.option(o, name)) === "" ? undefined : (o ?? undefined);

const FFIType = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [i, i]));
const LABELS =
  "bool 11 c_int 5 c_uint 6 char 0 char* 12 double 9 f32 10 f64 9 float 10 i16 3 i32 5 i64 7 i8 1 int 5 int16_t 3 int32_t 5 int64_t 7 " +
  "int8_t 1 isize 7 u16 4 u32 6 u64 8 u8 2 uint16_t 4 uint32_t 6 uint64_t 8 uint8_t 2 usize 8 void* 12 ptr 12 pointer 12 void 13 " +
  "cstring 14 i64_fast 15 u64_fast 16 function 17 callback 17 fn 17 napi_env 18 napi_value 19 buffer 20 buffer_length 21 buffer_bytelength 21";
const labels = new Map([["size_t", 8]]);
for (const [, name, type] of LABELS.matchAll(/(\S+) (\d+)/g)) labels.set(name, (FFIType[name] = +type));
const { void: VOID, cstring: CSTRING, napi_env: NAPI_ENV, napi_value: NAPI_VALUE, buffer: BUFFER, buffer_length: BUFFER_LENGTH } = FFIType;

function typeOf(v, outOfRange, unknown) {
  if (Number.isSafeInteger(v)) {
    if (v >= 0 && (v <= NAPI_VALUE || v === BUFFER || v === BUFFER_LENGTH)) return v;
    throw new Error(outOfRange);
  }
  const type = labels.get(`${v}`);
  if (type === undefined) throw coded("ERR_INVALID_ARG_VALUE", `${unknown} ${v}`);
  return type;
}

function signatureIn(options) {
  const args = [];
  if (Object.hasOwn(options, "args")) {
    const given = options.args;
    if (!Array.isArray(given)) throw new Error('Expected an object with "args" as an array');
    for (let i = 0, count = given.length; i < count; i++) {
      const v = given[i];
      if (!Number.isSafeInteger(v) && typeof v !== "string" && !(v instanceof String)) throw new Error("param must be a string (type name) or number");
      args.push(typeOf(v, "invalid FFI type: expected a type name or an FFIType value", "Unknown type"));
    }
  }
  const threadsafe = !!binding.option(options, "threadsafe");
  const result = truthy(options, "returns");
  const returns = result === undefined ? VOID : typeOf(result, "invalid ABI type", "Unknown return type");
  if (returns === NAPI_ENV)
    throw new Error("Cannot return napi_env to JavaScript: a napi_env is an in-parameter for cc()-compiled C, never a return value");
  if (returns === BUFFER) throw new Error("Cannot return a buffer to JavaScript (since byteLength and byteOffset are unknown)");
  if (returns === BUFFER_LENGTH) throw new Error("buffer_length is an argument-only type; it cannot be a return type");
  const ptr = binding.option(options, "ptr");
  if (typeof ptr === "bigint" && (ptr < 1n || ptr >= 2n ** 64n)) throw invalid("ptr is out of range.");
  return { args, returns, threadsafe, ptr: typeof ptr === "bigint" || (typeof ptr === "number" && ptr >= 1) ? ptr : undefined };
}

function signaturesIn(symbols) {
  const all = new Map();
  for (const name of Object.keys(symbols)) {
    if (name === "") continue;
    const options = symbols[name];
    if (!isObject(options)) throw coded("ERR_INVALID_ARG_VALUE", `Expected an object for key "${name}"`);
    all.set(name, signatureIn(options));
  }
  return all;
}

function refuseNapi({ args, returns }) {
  if (args.includes(NAPI_ENV) || args.includes(NAPI_VALUE) || returns === NAPI_VALUE)
    throw invalid("napi_env / napi_value are only supported in bun:ffi cc() (compiled C source), not in dlopen/linkSymbols/CFunction/JSCallback");
}

function refuseLength({ args }) {
  if (args.includes(BUFFER_LENGTH))
    throw invalid(
      "buffer_length is only supported for bun:ffi dlopen/linkSymbols/CFunction arguments (the engine reads the view's byteLength at call time), " +
        "not in cc(), viewSource, or JSCallback",
    );
}

function expectSymbols(symbols) {
  if (!isObject(symbols)) throw invalid("Expected an options object with symbol names");
}

const missingPointer = name =>
  invalid(
    `Symbol "${name}" is missing a "ptr" field. When using linkSymbols() or CFunction(), you must provide a "ptr" field with the memory address of the native function.`,
  );
const newFunction = (name, s, ptr = s.ptr) => (refuseNapi(s), binding.foreign().newFunction(name, s.args, s.returns, ptr));

class FFI {
  #library;
  #symbols;

  constructor(library, symbols) {
    this.#library = library;
    this.#symbols = symbols;
  }

  close() {
    if (typeof this.#library === "bigint") binding.foreign().closeLibrary(this.#library);
    else this.#library?.close();
    this.#library = undefined;
  }

  get symbols() {
    return this.#symbols;
  }
}
delete FFI.prototype.constructor;
Object.defineProperties(FFI.prototype, {
  close: { __proto__: null, enumerable: true, configurable: false },
  symbols: { __proto__: null, enumerable: true, configurable: false },
  [Symbol.toStringTag]: { __proto__: null, value: "FFI", configurable: true },
});

function open(name) {
  const { openLibrary } = binding.foreign();
  let library = openLibrary(name);
  if (typeof library !== "bigint") library = openLibrary(require("internal/paths").resolve(name));
  if (typeof library === "bigint") return library;
  throw Object.assign(new Error(`Failed to open library "${name}": ${library}`), { code: "ERR_DLOPEN_FAILED", syscall: "dlopen", errno: 0 });
}

function openLibrary(name, symbols) {
  if (name == null) throw invalid("dlopen() expects a library path or name as its first argument");
  name = `${name}`;
  name = require("internal/process-system").extracted(name, "so");
  expectSymbols(symbols);
  if (name === "") throw invalid("Invalid library name");
  const all = signaturesIn(symbols);
  if (all.size === 0) throw invalid("Expected at least one symbol");
  const library = open(name);
  const made = {};
  for (const [key, s] of all) {
    const ptr = s.ptr ?? binding.foreign().symbolIn(library, key);
    if (ptr === null) throw invalid(`Symbol "${key}" not found in "${name}"`);
    made[key] = newFunction(key, s, ptr);
  }
  return new FFI(library, made);
}

function linkSymbols(symbols) {
  expectSymbols(symbols);
  const all = signaturesIn(symbols);
  if (all.size === 0) throw invalid("Expected at least one symbol");
  const made = {};
  for (const [key, s] of all) {
    if (s.ptr === undefined) throw missingPointer(key);
    made[key] = newFunction(key, s);
  }
  return new FFI(undefined, made);
}

const C_TYPES =
  "char int8_t uint8_t int16_t uint16_t int32_t uint32_t int64_t uint64_t double float bool void* void void* int64_t uint64_t void* napi_env " +
  "napi_value void* uint64_t";

function sourceOf(name, { args, returns }) {
  const types = C_TYPES.split(" ");
  const call = `${name}(${args.map((type, i) => `(${types[type]})arg${i}`).join(", ")});`;
  return [
    "/* --- The Function To Call */",
    `${types[returns]} ${name}(${args.map((type, i) => `${types[type]} arg${i}`).join(", ")});`,
    "",
    "/* ---- Your Wrapper Function ---- */",
    `${types[returns]} JSFunctionCall(${args.map((type, i) => `${types[type]} arg${i}`).join(", ")}) {`,
    `    ${returns === VOID ? "" : "return "}${call}`,
    "}",
    "",
  ].join("\n");
}

function viewSource(symbols, isCallback) {
  if (isCallback) {
    if (!isObject(symbols)) throw invalid("Expected an object");
    signatureIn(symbols);
    return "// bun:ffi callbacks are compiled by JavaScriptCore (no C source is generated)\n";
  }
  expectSymbols(symbols);
  const all = signaturesIn(symbols);
  all.forEach(refuseLength);
  return Array.from(all, ([name, s]) => sourceOf(name, s));
}

const ofCallbacks = Object.defineProperty({}, "close", {
  __proto__: null,
  value: function close() {
    if (!binding.foreign().closeCallback(this)) throw new TypeError("FFICallback.prototype.close called on an incompatible receiver");
  },
  writable: true,
  configurable: true,
});

function makeCallback(options, cb, proto = ofCallbacks) {
  if (!isObject(options)) throw invalid("Expected object");
  if (typeof cb !== "function") throw invalid("Expected callback function");
  const s = signatureIn(options);
  refuseNapi(s);
  refuseLength(s);
  return Object.setPrototypeOf(binding.foreign().newCallback(cb, s.args, s.returns, s.threadsafe), proto);
}

class JSCallback {
  constructor(cb, options) {
    return makeCallback(options, cb, new.target.prototype);
  }

  [Symbol.toPrimitive]() {
    if (this == null) throw new TypeError("Cannot destructure property 'ptr' from null or undefined value");
    const { ptr } = this;
    return typeof ptr === "number" ? ptr : 0;
  }

  close() {
    if (!(this instanceof JSCallback)) throw new TypeError("JSCallback.prototype.close called on an incompatible receiver");
    binding.foreign().closeCallback(this);
  }

  [Symbol.dispose]() {
    this.close();
  }
}

const { CString } = binding.foreign();

function normalizePath(path) {
  if (typeof path === "string") return path.startsWith("file:") ? Bun.fileURLToPath(path) : path;
  if (path instanceof Blob) return path.name;
  return path instanceof URL ? Bun.fileURLToPath(path) : path;
}

function dlopen(path, options) {
  const result = openLibrary(normalizePath(path), options);
  return Object.defineProperty(result, "close", { __proto__: null, value: result.close.bind(result), writable: true, enumerable: true, configurable: true });
}

let count = 0;
function closeJSCFFICFunction() {}
function makeFunction(options, name) {
  if (!isObject(options)) throw invalid('Expected an options object with a "ptr"');
  const s = signatureIn(options);
  if (s.ptr === undefined) throw missingPointer("CFunction");
  return newFunction(typeof name === "string" || name instanceof String ? `${name}` : "CFunction", s);
}

function CFunction(options) {
  return Object.assign(makeFunction(options, `CFunction${count++}`), { close: closeJSCFFICFunction });
}

function texts(v, name) {
  const all = Array.isArray(v) ? [...v] : v === undefined ? [] : [v];
  for (const each of all) if (typeof each !== "string") throw require("internal/errors").ERR_INVALID_ARG_TYPE(name, "of type array of strings", each);
  return all.filter(Boolean);
}

class Compiled {
  isClosed = false;
  depth = 0;
  /** If it has one, it may leave callbacks behind. */
  env = undefined;

  constructor(library) {
    this.library = library;
  }

  close() {
    this.isClosed = true;
    binding.foreign().closeOwn(this.library, this.depth > 0 || this.env !== undefined);
  }

  newFunction(name, { args, returns }) {
    const isOfNapi = type => type === NAPI_ENV || type === NAPI_VALUE;
    const plain = args.map(type => (isOfNapi(type) ? FFIType.u64 : type === FFIType.function || type === CSTRING ? FFIType.ptr : type));
    const { newFunction, newNapiEnv, napiValue, openScope, closeScope } = binding.foreign(), ptr = this.library[name];
    const raw = newFunction(name, plain, isOfNapi(returns) ? FFIType.u64 : returns === FFIType.function ? FFIType.ptr : returns, ptr, this.library);
    if (![...args, returns].some(isOfNapi)) return raw;
    if (args.includes(NAPI_ENV)) this.env ??= newNapiEnv();
    const call = given => {
      if (this.isClosed) return raw();
      this.depth++;
      const scope = openScope();
      let result;
      try {
        result = raw(...args.map((type, i) => (type === NAPI_ENV ? this.env : type === NAPI_VALUE ? napiValue(given[i]) : given[i])));
      } finally {
        this.depth--;
        const value = closeScope(scope, returns === NAPI_VALUE && result);
        if (returns === NAPI_VALUE) result = value;
      }
      return result;
    };
    const f = { [name]() { return call(arguments); } }[name];
    return Object.defineProperties(f, { length: { __proto__: null, value: args.length }, ptr: { __proto__: null, value: ptr }, native: { __proto__: null, value: f } });
  }
}

function compile(options) {
  const errors = require("internal/errors");
  binding.expectCompilerOfC();
  const symbols = own(options, "symbols");
  if (!isObject(symbols)) throw errors.ERR_INVALID_ARG_TYPE("symbols", "of type object", symbols);
  const all = signaturesIn(symbols);
  all.forEach(refuseLength);
  if (all.size === 0) throw new Error("Expected at least one exported symbol");
  const libraries = texts(own(options, "library"), "library");
  const given = truthy(options, "flags");
  if (given !== undefined && !Array.isArray(given) && typeof given !== "string") throw errors.ERR_INVALID_ARG_TYPE("flags", "of type string", given);
  const flags = given === undefined ? (binding.getenv("BUN_TCC_OPTIONS") ?? "") : texts(given, "flags").join(" ");
  const defines = Object.entries(Object(truthy(options, "define")));
  const includes = texts(truthy(options, "include"), "include");
  const source = own(options, "source");
  if (!Array.isArray(source) && typeof source !== "string") throw errors.ERR_INVALID_ARG_TYPE("source", "of type string", source);
  const extracted = it => require("internal/process-system").extracted(it, it.slice(it.lastIndexOf(".") + 1));
  const files = texts(source, "source").map(it => (it.startsWith("/$bunfs/") ? extracted(it) : it));
  if (files.length === 0) throw coded("ERR_INVALID_ARG_VALUE", 'The "source" argument must have at least one file. Received an instance of Array');
  // For `heed` in bun/cc/own/module.ts
  const lists = { C: [binding.cwd()], S: files.slice(1), F: [flags], I: includes, D: defines.map(it => it[0]), L: libraries, N: [...all.keys()] };
  lists.V = defines.map(([, value]) => (typeof value === "string" ? value : ""));
  const request = Object.entries(lists).flatMap(([kind, list]) => list.map(it => kind + it.split(/[\0\x1f]/)[0]));
  const library = binding.foreign().compile(files[0], request.join("\x1f"));
  if (typeof library === "string") throw new Error(library);
  const compiled = new Compiled(library);
  const made = {};
  for (const [key, s] of all) made[key] = compiled.newFunction(key, s);
  return new FFI(compiled, made);
}

function cc(options) {
  if (!isObject(options)) throw new Error("cc() expects an options object");
  const path = options.source;
  if (!path) throw new Error("cc() expects options.source to be the path of a C file, or an array of paths");
  if (Array.isArray(path)) for (let i = 0; i < path.length; i++) path[i] = normalizePath(path[i]);
  options.source = Array.isArray(path) ? path : normalizePath(path);
  const result = compile(options);
  return Object.defineProperty(result, "close", { __proto__: null, value: result.close.bind(result), writable: true, enumerable: true, configurable: true });
}

const returningErrors = (name, f) =>
  ({
    [name](first) {
      try {
        return f(...arguments);
      } catch (e) {
        if (Error.isError(e) && (name !== "dlopen" || first != null)) return e;
        throw e;
      }
    },
  })[name];

const { ptr: nativePtr, read, toArrayBuffer } = binding.foreign();
const all = {
  viewSource: returningErrors("viewSource", viewSource),
  dlopen: returningErrors("dlopen", openLibrary),
  callback: returningErrors("callback", (options, cb) => makeCallback(options, cb)),
  linkSymbols: returningErrors("linkSymbols", linkSymbols),
  toBuffer(ptr) {
    return Buffer.from(toArrayBuffer(...arguments));
  },
  toArrayBuffer,
  closeCallback(callback) {
    binding.foreign().closeCallback(callback);
  },
  cfunction: returningErrors("cfunction", makeFunction),
  loadEmbedded(path) {
    const exports = binding.loadCarriedC(`${path}`), list = isObject(exports) ? Object.values(exports) : [exports];
    if (!isObject(exports) || list.some(it => typeof it !== "function")) throw new TypeError("the exports are not all functions");
    return list;
  },
  loadEmbeddedAddon(path) {
    return binding.loadCarriedC(`${path}`);
  },
  CString,
  ptr: nativePtr,
  read,
};

function mmap(path, options) {
  if (typeof path !== "string") throw invalid("path must be a string");
  if (options != null && !isObject(options)) throw invalid("MMapOptions must be an object");
  const { shared = true, sync = false, size, offset = 0 } = binding.unpolluted(options ?? {});
  const [most, start] = [size === undefined ? Infinity : Math.trunc(Number(size)) || 0, Math.trunc(Number(offset)) || 0];
  if (Buffer.byteLength(path) > 4096) throw invalid("Path too long");
  require("internal/blob-files").placeOf(path);
  const whole = require("internal/paths").resolve(path) + (/.\/$/.test(path) ? "/" : "");
  if (Buffer.byteLength(whole) >= 4096) throw invalid("Path too long");
  if (most < 0) throw invalid("size must be a non-negative integer");
  if (start < 0) throw invalid("offset must be a non-negative integer");
  return binding.foreign().mmap(whole, sync ? 0x80003 : shared ? 1 : 2, most, start);
}

exports.FFI = all;
exports.mmap = mmap;
const forScripts = {
  CFunction,
  CString,
  FFIType,
  JSCallback,
  dlopen,
  linkSymbols,
  native: {
    dlopen: all.dlopen,
    callback: () => {
      throw new Error("Deprecated. Use new JSCallback(options, fn) instead");
    },
  },
  ptr: (arg1, arg2) => (arg2 === undefined ? nativePtr(arg1) : nativePtr(arg1, arg2)),
  read,
  suffix: "so",
  toArrayBuffer,
  toBuffer: all.toBuffer,
  viewSource,
  cc,
};
Object.defineProperty(exports, "module", {
  __proto__: null,
  get() {
    for (const name of ["callback", "closeCallback", "cfunction"]) delete all[name];
    return forScripts;
  },
});
