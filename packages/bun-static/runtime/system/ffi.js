// What src/js/bun/ffi.ts gets from native code, over static_tier/foreign.h. The checks are those of ffi_body.rs.
// What they refuse is left to the engine, whose functions and callbacks work together with these.
// Bun.FFI is the engine's. A program that uses it gets the engine's module too, which has the same functions.
// Spelled: ^(?=[^]*?bun:ffi)(?![^]*?(\.|__without)FFI\b)
const { expectPosts, prepareOutings } = require("./outings");

/** As in foreign.h. */
const [U32, U64, F64, F32, POINTER, VOID, CSTRING, FUNCTION] = [6, 8, 9, 10, 12, 13, 14, 17];
const [I32, BUFFER, BUFFER_LENGTH, MAX_PARAMETERS] = [5, 20, 21, 32];
const [START, CONVERT, BYTES_OF] = [0, 1, 2];
const [NEW_FUNCTION, NEW_PTR, NEW_READER, NEW_CSTRING, OPEN_ENTRY, CLOSE_ENTRY, END_TURN] = [0, 1, 2, 3, 4, 5, 6];
const RTLD_LAZY = 1;

// prettier-ignore
const TYPES = {
  __proto__: null, char: 0, i8: 1, u8: 2, i16: 3, u16: 4, i32: 5, u32: 6, i64: 7, u64: 8, f64: 9, f32: 10, bool: 11, ptr: 12, void: 13,
  cstring: 14, i64_fast: 15, u64_fast: 16, function: 17, buffer: 20, buffer_length: 21, int8_t: 1, uint8_t: 2, int16_t: 3, uint16_t: 4,
  int: 5, c_int: 5, int32_t: 5, c_uint: 6, uint32_t: 6, int64_t: 7, isize: 7, uint64_t: 8, usize: 8, size_t: 8, double: 9, float: 10,
  pointer: 12, "void*": 12, "char*": 12, callback: 17, fn: 17, buffer_bytelength: 21,
};
const READERS = { u8: 2, u16: 4, u32: 6, ptr: 18, i8: 1, i16: 3, i32: 5, i64: 7, u64: 8, intptr: 19, f32: 10, f64: 9 };

const { defineProperty, hasOwn, keys } = Object;
const { apply } = Reflect;
const { isView } = ArrayBuffer;
const { isArray } = Array;
const isHost = x => $prelude.isHost(x);
const isList = x => isArray(x) && !require("node:util/types").isProxy(x);
const fix = (o, key, value) => defineProperty(o, key, { __proto__: null, value });
const define = (o, key, value) =>
  defineProperty(o, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });

const openInEngine = $engineFunction("ffi.bind.ts:openLibrary");
const linkInEngine = $engineFunction("ffi.bind.ts:linkLibrary");
const functionInEngine = $engineFunction("ffi.bind.ts:makeFunction");
const callbackInEngine = $engineFunction("ffi.bind.ts:makeCallback");
const closeInEngine = $engineFunction("ffi.bind.ts:closeCallback");

const ofEngine = { __proto__: null };
const engineMember = path =>
  (ofEngine[path] ??= path.startsWith("read.") ? $inEngine("Bun.FFI").read[path.slice(5)] : $inEngine("Bun.FFI")[path]);

// Values

/** A typed array with the bytes of any other view or of a buffer, unless the object is the engine's. */
function bytesOf(x, takesBuffer) {
  if (typeof x !== "object" || x === null || isHost(x)) return;
  const elements = $prelude.wordsOf(x) ?? $prelude.viewedBy(x) ?? x;
  if (isView(elements)) return elements;
  if (takesBuffer && require("node:util/types").isAnyArrayBuffer(x))
    return new Uint8Array($prelude.isDetached(x) ? 0 : x);
}

const passersOn = [];

/** Lets the engine convert one of its objects, for a function that returns its first argument. */
function wordInEngine(x, type) {
  const options = () => ({ args: [nameOf(type), POINTER, U64], returns: U64, ptr: $sys.addressOfSymbol(0, "memmove") });
  return (passersOn[type] ??= functionInEngine(options(), "memmove"))(x, 0, 0);
}

/** Gives a number, a BigInt or a typed array for a value that foreign.h cannot pass as it is. */
function convert(x, type) {
  const isAddress = type === POINTER || type === CSTRING || type === FUNCTION;
  if (type <= U32 || type === F64 || type === F32) {
    if (typeof x === "bigint") return Number(x);
    if ($isObject(x)) return +x;
  } else if (isAddress || type >= BUFFER) {
    if (isAddress && Callback.is(x)) return Callback.addressOf(x);
    if (isHost(x)) return wordInEngine(x, type);
    const bytes = bytesOf(x, isAddress);
    if (bytes) return !isHost(bytes) && ($prelude.isDetached(x) || $prelude.isDetached(bytes)) ? 0 : bytes;
    if (!isAddress) throw new TypeError(`bun:ffi '${nameOf(type)}' argument must be a TypedArray or DataView`);
    if (x == null)
      throw new TypeError("bun:ffi: expected a callback (a JSCallback or an FFI function) but got undefined/null");
    if (typeof x === "string") throw new TypeError("To convert a string to a pointer, encode it as a buffer");
    const address = $isObject(x) && x.ptr;
    if (typeof address === "number" || typeof address === "bigint") return address;
  }
  throw new TypeError(`bun:ffi cannot convert argument to '${nameOf(type)}'`);
}

const nameOf = type => keys(TYPES).find(name => TYPES[name] === type);

function serve(request, x, a, b, c) {
  if (request === CONVERT) return convert(x, a);
  if (request === BYTES_OF) return bytesOf(x, true);
  if (request !== START) return engineMember(x)(a, b, c);
  const { eachTurn } = $prelude.hooks;
  $prelude.hooks.eachTurn = now => (eachTurn?.(now), $sys.foreign(END_TURN, serve, 0, 0, 0));
  return prepareOutings();
}

const newNative = (kind, name, length, a, b) =>
  fix(fix($sys.foreign(kind, serve, a, b, 0), "length", length), "name", name);

// Signatures

/** Reads each option once, also for the engine. */
function optionsIn(given) {
  if (!$isObject(given)) return given;
  const options = { __proto__: null };
  if (hasOwn(given, "args")) {
    const { args } = given;
    options.args = isList(args) ? [...$prelude.elementsOf(args)] : args;
  }
  options.threadsafe = $optionOf(given, "threadsafe");
  options.returns = $optionOf(given, "returns");
  options.ptr = $optionOf(given, "ptr");
  return options;
}

const typeOf = x =>
  typeof x === "string" ? TYPES[x] : typeof x === "number" && Object.is(x, x & 31) && x <= FUNCTION ? x : undefined;

/** The type of the result and those of the parameters, if they are valid. */
function signatureOf(options) {
  if (!$isObject(options)) return;
  const { returns, ptr } = options;
  const args = "args" in options ? options.args : [];
  const result = returns == null || returns === "" ? VOID : typeOf(returns);
  if (!isList(args) || args.length > MAX_PARAMETERS || !(result < BUFFER)) return;
  if ((typeof ptr === "bigint" || (typeof ptr === "number" && ptr)) && !(ptr >= 1 && ptr < 2 ** 53)) return;
  const signature = new Uint8Array(args.length + 1);
  signature[0] = result;
  for (let n = 0; n < args.length; n++) if ((signature[n + 1] = typeOf(args[n]) ?? VOID) === VOID) return;
  return signature;
}

const addressIn = ({ ptr }) => (typeof ptr === "number" || typeof ptr === "bigint" ? Math.trunc(Number(ptr)) : 0);

function newFunction(name, address, signature) {
  const f = newNative(NEW_FUNCTION, name, signature.length - 1, address, signature);
  return fix(fix(f, "ptr", address), "native", f);
}

// Libraries

const isPlainName = name => typeof name === "string" && !name.includes("\0") && name.isWellFormed();

function symbolsIn(given) {
  if (!$isObject(given)) return given;
  const symbols = { __proto__: null };
  for (const name of keys(given)) if (name) symbols[name] = optionsIn(given[name]);
  return symbols;
}

const areValid = (symbols, needsAddress) =>
  $isObject(symbols) &&
  keys(symbols).length > 0 &&
  keys(symbols).every(
    name => isPlainName(name) && signatureOf(symbols[name]) && (!needsAddress || addressIn(symbols[name])),
  );

const ofLoader = { __proto__: null };

/** The code that a library runs when it is opened or closed is called as any other is. */
const loaderFunction = (name, ...types) =>
  (ofLoader[name] ??= newFunction(name, $sys.addressOfSymbol(0, name), new Uint8Array(types)));

const closeHandle = handle => handle && loaderFunction("dlclose", VOID, POINTER)(handle);

class FFI {
  #handle;
  #symbols = {};

  constructor(symbols, handle, path) {
    this.#handle = handle;
    for (const name of keys(symbols)) {
      const address = addressIn(symbols[name]) || $sys.addressOfSymbol(handle, name);
      if (!address) throw (closeHandle(handle), invalidArgument(`Symbol "${name}" not found in "${path}"`));
      define(this.#symbols, name, newFunction(name, address, signatureOf(symbols[name])));
    }
  }

  close() {
    if (!$isObject(this) || !(#handle in this)) return apply(enginePrototype().close, this, []);
    const handle = this.#handle;
    this.#handle = 0;
    closeHandle(handle);
  }

  get symbols() {
    return $isObject(this) && #symbols in this ? this.#symbols : Reflect.get(enginePrototype(), "symbols", this);
  }
}

delete FFI.prototype.constructor;
for (const key of ["close", "symbols"])
  defineProperty(FFI.prototype, key, { __proto__: null, enumerable: true, configurable: false });
defineProperty(FFI.prototype, Symbol.toStringTag, { __proto__: null, value: "FFI", configurable: true });

const enginePrototype = () => Object.getPrototypeOf(linkInEngine({ any: { ptr: 1 } }));
const invalidArgument = message => require("./interfaces").codedTypeError("ERR_INVALID_ARG_TYPE", message);

function openLibrary(name, given) {
  const isUsual = isPlainName(name) && name && name.length < 1000 && !name.endsWith("/") && $isObject(given);
  const path = isUsual && $sys.pathOfLibrary(name);
  if (!path) return openInEngine(name, given);
  const symbols = symbolsIn(given);
  if (!areValid(symbols)) return openInEngine(name, symbols);
  // Looking these up clears the loader's error.
  const [open, lastError] = [loaderFunction("dlopen", POINTER, CSTRING, I32), loaderFunction("dlerror", CSTRING)];
  const handle = open(path, RTLD_LAZY) ?? open(require("node:path").resolve(path), RTLD_LAZY);
  if (handle) return new FFI(symbols, handle, path);
  const error = new Error(`Failed to open library "${path}": ${lastError() ?? "unknown error"}`);
  throw define(define(define(error, "code", "ERR_DLOPEN_FAILED"), "syscall", "dlopen"), "errno", 0);
}

function linkLibrary(given) {
  const symbols = symbolsIn(given);
  return areValid(symbols, true) ? new FFI(symbols, 0) : linkInEngine(symbols);
}

function makeFunction(given, name) {
  const options = optionsIn(given);
  const signature = signatureOf(options);
  if (!signature || !addressIn(options)) return functionInEngine(options, name);
  return newFunction(name, addressIn(options), signature);
}

// Callbacks

class Callback {
  /** The function, and this object while it is open. Its entry stays for as long as this list does. */
  #record;
  #index;
  #isThreadsafe;

  /** Undefined if there is no room for another. */
  static open(f, signature, isThreadsafe) {
    const callback = new Callback();
    const record = (callback.#record = [f, callback]);
    const index = (callback.#index = $sys.foreign(OPEN_ENTRY, serve, record, signature, isThreadsafe));
    if (index < 0) return;
    // Any callback may become the handler of a signal.
    if (!expectPosts(+isThreadsafe) && isThreadsafe) return $sys.foreign(CLOSE_ENTRY, serve, index, 0, 0);
    callback.#isThreadsafe = isThreadsafe;
    return fix(fix(callback, "ptr", $sys.addressOfEntry(index)), "threadsafe", isThreadsafe);
  }

  static is = x => $isObject(x) && #record in x;

  static addressOf(callback) {
    if (!callback.#record[1]) throw new TypeError("bun:ffi: the JSFFICallback has been closed");
    return callback.ptr;
  }

  static close(callback) {
    if (!Callback.is(callback)) return void (isHost(callback) && closeInEngine(callback));
    if (!callback.#record[1]) return;
    callback.#record[1] = undefined;
    $sys.foreign(CLOSE_ENTRY, serve, callback.#index, 0, 0);
    if (callback.#isThreadsafe) expectPosts(-1);
    $prelude.overwrite(callback, "ptr", null);
  }
}

function makeCallback(given, f) {
  if (typeof f !== "function") return callbackInEngine(given, f);
  const options = optionsIn(given);
  const signature = signatureOf(options);
  const isValid = signature && !signature.includes(BUFFER_LENGTH);
  return (isValid && Callback.open(f, signature, !!options.threadsafe)) || callbackInEngine(options, f);
}

// The members of Bun.FFI

/** A buffer of the static heap cannot have its bytes elsewhere. */
const leftToEngine = name =>
  fix({ [name]: (...args) => apply(engineMember(name), undefined, args) }[name], "length", 1);

const read = {};
for (const name of keys(READERS)) define(read, name, newNative(NEW_READER, name, 2, "read." + name, READERS[name]));

module.exports = {
  FFI: {
    dlopen: leftToEngine("dlopen"),
    toBuffer: leftToEngine("toBuffer"),
    toArrayBuffer: leftToEngine("toArrayBuffer"),
    CString: newNative(NEW_CSTRING, "CString", 3, "CString"),
    ptr: newNative(NEW_PTR, "ptr", 1, "ptr"),
    read,
  },
};

$provide("ffi.bind.ts:openLibrary", openLibrary);
$provide("ffi.bind.ts:linkLibrary", linkLibrary);
$provide("ffi.bind.ts:makeFunction", makeFunction);
$provide("ffi.bind.ts:makeCallback", makeCallback);
$provide("ffi.bind.ts:closeCallback", Callback.close);
// The engine has a module of its own, for the code that it runs.
$provideLazily("bun:ffi", () => {
  const exported = require("bun:ffi");
  return ($standsFor(exported.JSCallback, "bun:ffi.JSCallback"), exported);
});
