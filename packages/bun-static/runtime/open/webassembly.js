// WebAssembly for a program with the system library, in a scope of its own. static_tier/webassembly.h runs the modules that
// src/webassembly has described. The engine gets all others, and arguments that are unusual or wrong.
//
// Each memory, table, global and instance has a record, whose first slots are where webassembly.h expects them.

// prettier-ignore
const [TRAP, STOP, CONVERT, RESULTS, CATCH_UP, GROW_MEMORY, INIT_MEMORY, DROP_DATA, FUNCTION, GET, FILL, GROW_TABLE, COPY, INIT_TABLE, DROP_ELEMENTS] = Array(15).keys();
const KINDS = { __proto__: null, i32: "i", i64: "j", f32: "f", f64: "d", externref: "e", anyfunc: "a", funcref: "a" };
const TYPE_NAMES = { __proto__: null, i: "i32", j: "i64", f: "f32", d: "f64", e: "externref", a: "anyfunc" };
/** Each kind, and its byte in a module. */
const [LETTERS, TYPE_BYTES] = ["ijfdvae", "\x7f\x7e\x7d\x7c\x7b\x70\x6f"];
const [PAGE, MAX_PAGES, MAX_ELEMENTS] = [65536, 65536, 10_000_000];

const int = x => numberOnly(x) | 0;
const uint = x => numberOnly(x) >>> 0;
const codeOf = kind => textOnly(kind).charCodeAt(0) | 0;
const canRun = () => $c_sys_start_wasm(serve);
/** A file of find.ts, or an empty string. */
const textOfBuild = name => $c_wasm_read_text(bytesOf(`/$bunfs/root/.static-wasm/${name}.json`, "utf8"));
function toUint32(given) {
  const n = Math.trunc(+given);
  return n >= 0 && n < 2 ** 32 ? n >>> 0 : throwTypeError("Expect an integer argument in the range: [0, 2^32 - 1]");
}
/** Reading these members runs no code, so the engine may still read them again. */
function isDescriptor(o, ...keys) {
  if (!$is(o, "object") || isExotic(o) || ($prototypeOf(o) ?? Object.prototype) !== Object.prototype) return false;
  return keys.every(key => $c_dyn_flags(o, key) < ACCESSOR && $c_dyn_flags(Object.prototype, key) < 0);
}
const hasLimits = ({ address, initial, minimum, maximum }, most, mostEver) =>
  address === undefined &&
  minimum === undefined &&
  isUpTo(initial, most) &&
  (maximum === undefined || (Number.isInteger(maximum) && maximum >= initial && maximum <= mostEver));
const isWithin = (size, maximum, limits) => size >= limits.initial && maximum <= (limits.maximum ?? Infinity);
const limitsOf = (initial, { maximum }) => ({
  __proto__: null,
  initial,
  maximum: maximum < Infinity ? maximum : undefined,
});
/** The object for "new" to make, unless reading the prototype could run code. */
function objectFor(target) {
  if (!$is(target, "object") || isExotic(target) || !$hasOwn(target, "prototype")) return;
  const prototype = $c_dyn_flags(target, "prototype") < ACCESSOR && target.prototype;
  if ($is(prototype, "object")) return $create(prototype);
}
const constructInEngine = (C, target, args) =>
  target ? engine("construct", target, C, ...args) : forward(C, undefined);

for (const name of ["CompileError", "LinkError", "RuntimeError"]) {
  const E = function (message, options) {
    "use factory";
    return newError(E.prototype, message, options);
  };
  HOST["WebAssembly." + name] = Object.setPrototypeOf(E, Error);
  HOST[`WebAssembly.${name}.prototype`] = { name, message: "" };
  Object.defineProperty(E, "prototype", { writable: false });
}
const RuntimeError = HOST["WebAssembly.RuntimeError"];
function throwRuntimeError(message) {
  throw newError(
    RuntimeError.prototype,
    $c_word_error(textOnly(message) + QUOTES_CALLER, "", 0, +quotesSource()),
    undefined,
  );
}

// Functions

/** By their numbers, and the other way round. */
const [signatures, types] = [[], Object.create(null)];
const typeOf = signature =>
  (types[signature] ??= ($push(signatures, signature), $c_wasm_new_type(textOnly(signature))));
const typeAt = (instance, index) => int(instance.types[instance.module.functions[index]]);
const isOwnFunction = f => typeof f === "function" && $hasOwn(f, "$$wasmIndex");
const signatureInEngine = f => (typeof f === "function" && $is(f, "host") ? $c_wasm_signature(f.$$id | 0) : undefined);
/** The function of another instance that it has there, if any. */
const borrowedAt = ({ imports }, index) => index < imports.length && isOwnFunction(imports[index]) && imports[index];
/** As in JSC, a call of an imported function from JavaScript converts nothing. */
const callerOf =
  f =>
  (...args) =>
    f(...args);
const nameAt = ({ imports }, index) => (index < imports.length ? "" : "" + int(index));
function functionAt(instance, index) {
  "use shared";
  const known = instance.functions[index] ?? borrowedAt(instance, index);
  if (known) return known;
  const f =
    index < instance.imports.length
      ? $any(callerOf(instance.imports[index]))
      : $c_wasm_new_function(instance, int(index), typeAt(instance, index));
  $c_dyn_put(f, "length", textOnly(signatures[typeAt(instance, index)]).indexOf(":"), UNLISTED | READ_ONLY);
  $c_dyn_put(f, "name", nameAt(instance, index), UNLISTED | READ_ONLY);
  [f.$$wasmInstance, f.$$wasmIndex] = [instance, index];
  return (instance.functions[index] = makeSlot(f, makeRealFunction));
}
function checkFunction(f) {
  if (f === null || isOwnFunction(f) || signatureInEngine(f) !== undefined) return f;
  return throwTypeError("Argument value did not match the reference type");
}

// An adapter is a module that exports its only import. That is how Emscripten gets a function of JavaScript into a table,
// and how a function gets from here to the engine, or back.

const [ADAPTER_START, ADAPTER_END] = ["\0asm\x01\0\0\0\x01", "\x02\x07\x01\x01e\x01f\0\0\x07\x05\x01\x01f\0\0"];
const adapters = Object.create(null);
const adapterFor = signature =>
  (adapters[signature] ??= $any({
    number: -1,
    types: [signature],
    imports: [{ module: "e", name: "f", kind: "function", index: 0 }],
    functions: [0],
    tables: [],
    memories: [],
    globals: [],
    exports: [{ name: "f", kind: "function", index: 0 }],
    start: null,
    elements: [],
    data: [],
  }));
function adapterIn(bytes) {
  const text = $c_str_of_units(new Uint16Array(bytes));
  if (!text.startsWith(ADAPTER_START) || !text.endsWith(ADAPTER_END)) return;
  let [at, signature] = [ADAPTER_START.length, ""];
  const end = text.length - ADAPTER_END.length;
  const byte = () => text.charCodeAt(at++);
  const number = (low = byte()) => (low < 128 ? low : low - 128 + 128 * byte());
  if (number() !== end - at || byte() !== 1 || byte() !== 0x60) return;
  for (const separator of [":", ""]) {
    for (let n = number(); n > 0; n--) {
      const kind = at < end ? TYPE_BYTES.indexOf(text[at++]) : -1;
      if (kind < 0) return;
      signature += LETTERS[kind];
    }
    signature += separator;
  }
  if (at === end) return adapterFor(signature);
}
const encoded = n => String.fromCharCode(128 | (n % 128), n >> 7);
const counted = text => encoded(text.length) + text;
function bytesOfAdapter(signature, end = ADAPTER_END) {
  const vector = kinds => counted(kinds.split("").reduce((all, kind) => all + TYPE_BYTES[LETTERS.indexOf(kind)], ""));
  const type = "\x01\x60" + textOnly(signature).split(":").map(vector).join("");
  return bytesOf(ADAPTER_START + counted(type) + end, "latin1");
}
/** This one exports a function that calls the import, since the engine does not keep the identity of a mere import. */
function bytesOfCaller(signature) {
  let body = "\0";
  for (let n = 0; signature[n] !== ":"; n++) body += "\x20" + encoded(n);
  const sections = "\x02\x07\x01\x01e\x01f\0\0\x03\x02\x01\0\x07\x05\x01\x01f\0\x01\x0a";
  return bytesOfAdapter(signature, sections + counted("\x01" + counted(body + "\x10\0\x0b")));
}
const callers = Object.create(null);
function makeRealFunction() {
  const signature = signatures[typeAt(this.$$wasmInstance, this.$$wasmIndex)];
  const module = (callers[signature] ??= engine("new", Module, bytesOfCaller(signature)));
  const { f } = engine("new", Instance, module, { e: { f: (...args) => this(...args) } }).exports;
  return Object.defineProperty(f, "name", { __proto__: null, value: nameAt(this.$$wasmInstance, this.$$wasmIndex) });
}
/** An instance whose only function is this one of the engine. */
function instanceFor(f) {
  const instance = newInstance(adapterFor(signatureInEngine(f)), { function: [f], table: [], memory: [], global: [] });
  return ((instance.functions[0] = f), instance);
}

// Memories

function newMemory({ initial, maximum }) {
  if ($c_wasm_is_engine_due()) engine("collect");
  const memory = $any({
    address: 0,
    buffer: undefined,
    bytes: undefined,
    maximum: maximum ?? Infinity,
    // The array that owns the bytes of all its buffers so far, and its number of pages.
    window: undefined,
    room: -1,
    object: undefined,
    real: undefined,
    // Once the engine has had to make a buffer, it makes all further ones.
    hasRealBuffers: false,
  });
  return $c_wasm_new_memory(memory, int(initial), int(maximum ?? -1)) && memory;
}
const adoptMemory = (o, memory) => ((o.$$wasmMemory = memory), (memory.object = makeSlot(o, makeRealMemory)));
const memoryIn = o => $is(o, "object") && $hasOwn(o, "$$wasmMemory") && o.$$wasmMemory;
function makeRealMemory() {
  const memory = this.$$wasmMemory;
  memory.real = engine("wasmMemory", memory.address) ?? throwTooLong();
  return adoptReal(memory.real, this, Memory.prototype);
}
function Memory(...args) {
  "use factory";
  const [o, descriptor] = [objectFor(new.target), args.length ? args[0] : undefined];
  const memory =
    o &&
    isDescriptor(descriptor, "address", "initial", "minimum", "maximum", "shared") &&
    hasLimits(descriptor, MAX_PAGES, MAX_PAGES) &&
    !descriptor.shared &&
    canRun() &&
    // For a module of the engine, a memory of its own takes less.
    textOfBuild("memories") &&
    newMemory(descriptor);
  return memory ? adoptMemory(o, memory) : constructInEngine(Memory, new.target, args);
}
function widenWindow(memory, room) {
  const window = $typed("Bytes", 0);
  return $c_wasm_open_window(memory, window, int(room)) && (setWindow(memory, window, room), true);
}
function setWindow(memory, window, room) {
  if (memory.window) $c_wasm_leave_window(memory.window);
  [memory.window, memory.room] = [window, room];
}
/** Unless only the engine has room for it. */
function newBuffer(memory) {
  "use shared";
  const [pages, most] = [$c_wasm_pages(memory), MAX_BYTES / PAGE];
  // What has grown once is likely to go on.
  const room = $max(memory.window ? $min(2 * pages, most) : pages, 1);
  memory.hasRealBuffers ||= pages > most || (pages > memory.room && !widenWindow(memory, room));
  if (memory.hasRealBuffers) return setWindow(memory, undefined, -1);
  const [buffer, bytes] = [$create(ArrayBuffer.prototype), $typed("Bytes", 0)];
  [buffer.$$bytes, bytes.$$window] = [bytes, memory.window];
  buffer.$$latestOfMemory = () => $call(getBuffer, memory.object);
  // So that webassembly.h does not allocate when it sets this.
  buffer.$$detached = false;
  return ($c_wasm_show_memory(memory, memory.window, bytes), (memory.bytes = bytes), (memory.buffer = buffer));
}
/** For the instruction, which gives -1 instead of an error. */
function growInEngine(grow, ...args) {
  try {
    return forward(grow, ...args);
  } catch {
    return -1;
  }
}
const growMemory = (memory, pages) =>
  memory.real ? growInEngine(MEMORY.grow, memory.real, pages) : $c_wasm_grow_memory(memory, uint(pages));
const MEMORY = {
  grow(delta) {
    const memory = memoryIn(this);
    if (!memory) return forward(MEMORY.grow, this, delta);
    const pages = toUint32(delta);
    const before = growMemory(memory, pages);
    if (before >= 0) return before;
    const wanted = $c_wasm_pages(memory) + pages;
    if (wanted > MAX_PAGES) return forward(MEMORY.grow, this, pages);
    if (wanted <= memory.maximum) throwTooLong();
    throw new RangeError("WebAssembly.Memory.grow would exceed the memory's declared maximum size");
  },
  get buffer() {
    const memory = memoryIn(this);
    return (memory && (memory.buffer ?? newBuffer(memory))) || forward(getBuffer, this);
  },
  toFixedLengthBuffer() {
    const memory = memoryIn(this);
    return !memory || memory.hasRealBuffers ? forward(MEMORY.toFixedLengthBuffer, this) : $call(getBuffer, this);
  },
  toResizableBuffer() {
    const [buffer, memory] = [forward(MEMORY.toResizableBuffer, this), memoryIn(this)];
    // That detaches the buffer that it has had.
    if (memory) ($c_wasm_grow_memory(memory, 0), (memory.hasRealBuffers = true));
    return buffer;
  },
};
const getBuffer = Object.getOwnPropertyDescriptor(MEMORY, "buffer").get;

// Tables. Once the engine has its version of one, that has the elements, and the one here only follows it.

function newTable({ kind, initial, maximum }) {
  const table = $any({
    address: 0,
    values: [],
    kind,
    maximum: maximum ?? Infinity,
    object: undefined,
    real: undefined,
  });
  $c_wasm_new_table(table, +(kind === "a"), initial === maximum ? int(initial) : 0);
  return ($c_wasm_grow_table(table, int(initial)), table);
}
const adoptTable = (o, table) => ((o.$$wasmTable = table), (table.object = makeSlot(o, makeRealTable)));
const tableIn = o => $is(o, "object") && $hasOwn(o, "$$wasmTable") && o.$$wasmTable;
function makeRealTable() {
  const table = this.$$wasmTable;
  const descriptor = Object.assign(limitsOf(sizeOf(table), table), { element: TYPE_NAMES[table.kind] });
  // It may be one of its own elements.
  const real = linkReal(this, engine("new", Table, descriptor, null));
  try {
    for (let at = 0; at < sizeOf(table); at++)
      if (elementAt(table, at) !== null) forward(TABLE.set, real, at, elementAt(table, at));
    ($c_wasm_share_table(table, int(real.$$id)), (table.real = real));
  } finally {
    this.$$real = table.real;
  }
  return adoptReal(real, this, Table.prototype);
}
function Table(...args) {
  "use factory";
  const o = objectFor(new.target);
  const [descriptor, given] = [args.length ? args[0] : undefined, args.length > 1 ? args[1] : undefined];
  const isUsual =
    o &&
    isDescriptor(descriptor, "address", "element", "initial", "minimum", "maximum") &&
    hasLimits(descriptor, MAX_ELEMENTS, 2 ** 32 - 1) &&
    typeof descriptor.element === "string";
  const kind = isUsual && KINDS[descriptor.element];
  if (!(kind === "e" || (kind === "a" && (args.length < 2 || given === null || isOwnFunction(given)))) || !canRun())
    return constructInEngine(Table, new.target, args);
  const table = newTable({ kind, initial: descriptor.initial, maximum: descriptor.maximum });
  if (kind === "e" || given) fill(table, 0, sizeOf(table), given);
  return adoptTable(o, table);
}
const sizeOf = table => numberOnly(table.real ? forward(getLength, table.real) : table.values.length);
function elementAt(table, at) {
  "use shared";
  if (table.real) return forward(TABLE.get, table.real, at);
  const value = $c_wasm_element(table, uint(at));
  return table.kind === "e" || value === null ? value : functionAt(value, $c_wasm_function_index(table, uint(at)));
}
function setHere(table, at, value) {
  "use shared";
  if (table.kind === "e" || value === null) return $c_wasm_set_element(table, uint(at), value, 0, 0);
  const [instance, index] = isOwnFunction(value) ? [value.$$wasmInstance, value.$$wasmIndex] : [instanceFor(value), 0];
  $c_wasm_set_element(table, uint(at), instance, int(index), typeAt(instance, index));
}
const setElement = (table, at, value) =>
  void (table.real ? forward(TABLE.set, table.real, at, value) : setHere(table, at, value));
function fill(table, from, count, value) {
  if (from + count > sizeOf(table)) return false;
  for (let n = 0; n < count; n++) setElement(table, from + n, value);
  return true;
}
function growTable(table, count, value) {
  if (table.real) return growInEngine(TABLE.grow, table.real, count, value);
  const before = sizeOf(table);
  if (before + count > MAX_ELEMENTS || before + count > table.maximum) return -1;
  return ($c_wasm_grow_table(table, int(before + count)), fill(table, before, count, value), before);
}
function copyElements(table, to, other, from, count) {
  if (to + count > sizeOf(table) || from + count > sizeOf(other)) return false;
  for (let done = 0; done < count; done++) {
    const n = to <= from ? done : count - 1 - done;
    setElement(table, to + n, elementAt(other, from + n));
  }
  return true;
}
function initTable(instance, segment, table, to, from, count) {
  const items = instance.elements[segment]?.items ?? [];
  if (to + count > sizeOf(table) || from + count > items.length) return false;
  for (let n = 0; n < count; n++) {
    const index = items[from + n];
    // Most functions never need an object.
    if (index === null || table.real || borrowedAt(instance, index))
      setElement(table, to + n, index === null ? null : functionAt(instance, index));
    else $c_wasm_set_element(table, uint(to + n), instance, int(index), typeAt(instance, index));
  }
  return true;
}
function followEngine(table) {
  for (let at = 0; (at = $c_wasm_next_change(table, at | 0)) >= 0; at++) {
    if (at >= table.values.length) $c_wasm_grow_table(table, (at + 1) | 0);
    setHere(table, at, elementAt(table, at));
  }
}
const elementFrom = ({ kind }, rest) =>
  kind === "e" ? (rest.length ? rest[0] : undefined) : rest.length ? checkFunction(rest[0]) : null;
function positionIn(table, given, method) {
  const at = toUint32(given);
  if (at < sizeOf(table)) return at;
  throw new RangeError(`WebAssembly.Table.prototype.${method} expects an integer less than the length of the table`);
}
const TABLE = {
  get length() {
    return tableIn(this) ? sizeOf(this.$$wasmTable) : forward(getLength, this);
  },
  grow(delta, ...rest) {
    const table = tableIn(this);
    if (!table || table.real) return forward(TABLE.grow, table ? table.real : this, delta, ...rest);
    const before = growTable(table, toUint32(delta), elementFrom(table, rest));
    if (before < 0) throw new RangeError("WebAssembly.Table.prototype.grow could not grow the table");
    return before;
  },
  get(at) {
    const table = tableIn(this);
    if (!table || table.real) return forward(TABLE.get, table ? table.real : this, at);
    return elementAt(table, positionIn(table, at, "get"));
  },
  set(at, ...rest) {
    const table = tableIn(this);
    if (!table || table.real) return forward(TABLE.set, table ? table.real : this, at, ...rest);
    setElement(table, positionIn(table, at, "set"), elementFrom(table, rest));
  },
};
const getLength = Object.getOwnPropertyDescriptor(TABLE, "length").get;

// Globals, of numbers only

const isNumeric = kind => kind === "i" || kind === "j" || kind === "f" || kind === "d";
// Null, undefined and symbols fail as a number does.
const converted = (kind, value) =>
  kind === "j" ? toBigInt(typeof value === "symbol" ? 0 : (value ?? 0)) : kind === "a" ? checkFunction(value) : +value;
/** The value may be given as a BigInt of its bits. */
function newGlobal({ kind, isMutable }, value) {
  const global = $any({ address: 0, kind, isMutable, object: undefined, real: undefined });
  $c_wasm_new_global(global);
  return ($c_wasm_set_global(global, codeOf(typeof value === "bigint" ? "j" : kind), value), global);
}
const adoptGlobal = (o, global) => ((o.$$wasmGlobal = global), (global.object = makeSlot(o, makeRealGlobal)));
const globalIn = o => $is(o, "object") && $hasOwn(o, "$$wasmGlobal") && o.$$wasmGlobal;
function makeRealGlobal() {
  const global = this.$$wasmGlobal;
  const real = engine("new", Global, { __proto__: null, value: TYPE_NAMES[global.kind], mutable: global.isMutable });
  ($c_wasm_share_global(global, int(real.$$id)), (global.real = real));
  return adoptReal(real, this, Global.prototype);
}
function Global(...args) {
  "use factory";
  const o = objectFor(new.target);
  const [descriptor, given] = [args.length ? args[0] : undefined, args.length > 1 ? args[1] : undefined];
  const isUsual = o && isDescriptor(descriptor, "mutable", "value") && typeof descriptor.value === "string";
  const kind = isUsual && KINDS[descriptor.value];
  if (!isNumeric(kind) || !canRun()) return constructInEngine(Global, new.target, args);
  const type = { kind, isMutable: !!descriptor.mutable };
  return adoptGlobal(o, newGlobal(type, given === undefined ? 0n : converted(kind, given)));
}
const valueIn = global => $c_wasm_global(global, codeOf(global.kind));
const GLOBAL = {
  valueOf() {
    return globalIn(this) ? valueIn(this.$$wasmGlobal) : forward(GLOBAL.valueOf, this);
  },
  get value() {
    return globalIn(this) ? valueIn(this.$$wasmGlobal) : forward(getValue, this);
  },
  set value(given) {
    const global = globalIn(this);
    if (!global) forward(setValue, this, given);
    else if (global.isMutable) $c_wasm_set_global(global, codeOf(global.kind), converted(global.kind, given));
    else throwTypeError("WebAssembly.Global.prototype.value attempts to modify immutable global value");
  },
};
const { get: getValue, set: setValue } = Object.getOwnPropertyDescriptor(GLOBAL, "value");

// Modules

/** Those of each size that has any. */
const descriptions = Object.create(null);
function descriptionsOf(size) {
  const text = descriptions[size] ? "" : textOfBuild(size);
  return text ? (descriptions[size] = JSON.parse(text)) : descriptions[size];
}
function bytesFrom(source) {
  if ($is(source, "host")) {
    const view = engine("isAnyArrayBuffer", source) ? source.byteLength && engine("new", Uint8Array, source) : source;
    const size = view ? $c_host_view_size(int(view.$$id), 0) : -1;
    if (!descriptionsOf(size)) return;
    const copy = new Uint8Array(size);
    return ($c_host_view_copy(int(view.$$id), copy), copy);
  }
  if (!$is(source, "object")) return;
  if ($is(source, "typed")) return source;
  return $hasOwn(source, "$$view") ? source.$$view : $hasOwn(source, "$$bytes") ? source.$$bytes : undefined;
}
/** Its description, if the build has seen exactly these bytes. That has no types if only the engine can run it. */
function findModule(source) {
  "use shared";
  const bytes = canRun() && bytesFrom(source);
  if (!$is(bytes, "typed")) return;
  const size = bytes.length * (bytes.$$size || 1);
  for (const module of listOnly(descriptionsOf(size) ?? [])) {
    const number = $c_wasm_find_module(
      bytes,
      int(size),
      bytesOf(textOnly(module.path), "utf8"),
      bytesOf(textOnly(module.digest), "hex"),
    );
    if (number >= 0) return ((module.number = number), module);
  }
  // So it has no more parameters than a function may have.
  if (bytes.$$kindOfArray === "Uint8Array" && bytes.length < 1000) return adapterIn(bytes);
}
const adoptModule = (o, module) => ((o.$$wasmModule = module), makeSlot(o, makeRealModule));
const moduleIn = o => $is(o, "object") && $hasOwn(o, "$$wasmModule") && o.$$wasmModule;
function makeRealModule() {
  const { number, size, types } = this.$$wasmModule;
  if (number < 0) return engine("new", Module, bytesOfAdapter(types[0]));
  const bytes = new Uint8Array(uint(size));
  return ($c_wasm_read_source(bytes, int(number)), engine("new", Module, bytes));
}
const moduleToRun = (source, options) => {
  const module = options === undefined && findModule(source);
  return module && module.types && module;
};
function Module(source, options) {
  "use factory";
  const o = objectFor(new.target);
  const module = o && moduleToRun(source, options);
  return module ? adoptModule(o, module) : constructInEngine(Module, new.target, [source, options]);
}
const MODULE = {
  imports(o) {
    if (!moduleIn(o)) return forward(MODULE.imports, this, o);
    // The program may have replaced `map`, which would get the description.
    const list = [];
    for (const { module, name, kind } of listOnly(o.$$wasmModule.imports)) $push(list, { module, name, kind });
    return list;
  },
  exports(o) {
    if (!moduleIn(o)) return forward(MODULE.exports, this, o);
    const list = [];
    for (const { name, kind } of listOnly(o.$$wasmModule.exports)) $push(list, { name, kind });
    return list;
  },
};

// Instances

/** The function or the record for an import, if it is one of ours and has the right type. */
function importFrom(value, module, { kind, index }) {
  if (kind === "function")
    return isOwnFunction(value)
      ? typeAt(value.$$wasmInstance, value.$$wasmIndex) === typeOf(module.types[module.functions[index]]) && value
      : typeof value === "function" && signatureInEngine(value) === undefined && value;
  const [memory, table, global] = [memoryIn(value), tableIn(value), globalIn(value)];
  if (kind === "memory")
    return memory && isWithin($c_wasm_pages(memory), memory.maximum, module.memories[index]) && memory;
  const type = (kind === "table" ? module.tables : module.globals)[index];
  if (kind === "table")
    return table && !table.real && table.kind === type.kind && isWithin(sizeOf(table), table.maximum, type) && table;
  if (global) return global.kind === type.kind && global.isMutable === type.isMutable && global;
  return !type.isMutable && typeof value === (type.kind === "j" ? "bigint" : "number") && newGlobal(type, value);
}
/** Imports for the engine, which does not read again what has been read. */
function importsAfter(read, given, module) {
  if (!$is(given, "object")) return given;
  const imports = $create(null);
  for (const { module: name } of listOnly(module.imports))
    $c_dyn_put_accessor(imports, textOnly(name), () => (read.length ? $shift(read) : given[name]), undefined, 0);
  return imports;
}
/** Returns the imports of each kind, with the instance's own memory. Or nothing, if that is for the engine. */
function link(module, given, read) {
  "use shared";
  if (given === undefined ? module.imports.length : !$is(given, "object")) return;
  const found = $any({ function: [], table: [], memory: [], global: [] });
  for (const wanted of listOnly(module.imports)) {
    const from = given[wanted.module];
    if (!$is(from, "object")) return void $push(read, from);
    const value = from[wanted.name];
    $push(read, { __proto__: null, [wanted.name]: value });
    const imported = importFrom(value, module, wanted);
    if (!imported) return;
    $push(listOnly(found[wanted.kind]), imported);
  }
  if (found.memory.length === module.memories.length) return found;
  const memory = newMemory(module.memories[0]);
  return memory ? ($push(listOnly(found.memory), memory), found) : undefined;
}
/** From the number of a global, or else the digits of the bits. */
const bitsOf = (constant, { globals }) =>
  typeof constant === "string" ? BigInt(constant) : $c_wasm_global(globals[constant], codeOf("j"));
const offsetOf = ({ offset }, { globals }) => uint(typeof offset === "string" ? +offset : valueIn(globals[offset]));
function newInstance(module, found) {
  "use shared";
  const [imports, tables, globals] = [listOnly(found.function), listOnly(found.table), listOnly(found.global)];
  const instance = $any({
    address: 0,
    imports,
    types: [],
    module,
    functions: $create(null),
    memory: found.memory.length ? found.memory[0] : undefined,
    tables,
    globals,
    // Null once it has been dropped.
    elements: tail(listOnly(module.elements), 0),
    data: tail(listOnly(module.data), 0),
  });
  for (const signature of listOnly(module.types)) $push(listOnly(instance.types), typeOf(signature));
  while (tables.length < module.tables.length) $push(tables, newTable(module.tables[tables.length]));
  for (const type of tail(listOnly(module.globals), globals.length))
    $push(globals, newGlobal(type, bitsOf(type.initial, instance)));
  $c_wasm_new_instance(instance, int(module.number), imports.length, globals.length, tables.length);
  for (let n = 0; n < imports.length; n++) {
    const f = borrowedAt(instance, n);
    const [owner, index] = f ? [f.$$wasmInstance, f.$$wasmIndex] : [instance, n];
    $c_wasm_link_function(instance, n, owner, int(index), typeAt(instance, n));
  }
  if (instance.memory) $c_wasm_link(instance, 0, instance.memory);
  for (let n = 0; n < tables.length; n++) {
    $c_wasm_link(instance, n, tables[n]);
    // The engine may have got it since the imports were read.
    if (tables[n].real) $c_wasm_share_table(tables[n], int(tables[n].real.$$id));
  }
  for (let n = 0; n < globals.length; n++)
    module.globals[n].isShared ? $c_wasm_link(instance, n, globals[n]) : $c_wasm_copy_global(instance, n, globals[n]);
  return instance;
}
function initMemory({ memory, module, data }, segment, to, from, count) {
  const { start, size } = data[segment] ?? { start: 0, size: 0 };
  return (
    from + count <= size && $c_wasm_init_memory(memory, uint(to), int(module.number), uint(start + from), uint(count))
  );
}
function exportAt(instance, { kind, index }) {
  if (kind === "function") return functionAt(instance, index);
  const record = kind === "memory" ? instance.memory : (kind === "table" ? instance.tables : instance.globals)[index];
  if (record.object) return record.object;
  if (kind === "memory") return adoptMemory($create(Memory.prototype), record);
  return kind === "table"
    ? adoptTable($create(Table.prototype), record)
    : adoptGlobal($create(Global.prototype), record);
}
function startInstance(o, module, found) {
  "use shared";
  const [instance, exports] = [newInstance(module, found), $create(null)];
  for (const wanted of listOnly(module.exports)) exports[wanted.name] = exportAt(instance, wanted);
  for (let n = 0; n < module.elements.length; n++) {
    const segment = module.elements[n];
    if (segment.offset === null) continue;
    if (!initTable(instance, n, instance.tables[segment.table], offsetOf(segment, instance), 0, segment.items.length))
      throwRuntimeError("Element is trying to set an out of bounds table index");
    instance.elements[n] = null;
  }
  for (let n = 0; n < module.data.length; n++) {
    if (module.data[n].offset === null) continue;
    const [offset, { size }] = [offsetOf(module.data[n], instance), module.data[n]];
    const room = $c_wasm_pages(instance.memory) * PAGE;
    if (!initMemory(instance, n, offset, 0, size))
      throwRuntimeError(
        `Invalid data segment initialization: segment of ${size} bytes memory of ${room} bytes, at offset ${offset}, ` +
          (size > room ? "segment is too big" : "segment writes outside of memory"),
      );
    instance.data[n] = null;
  }
  if (module.data.length) $c_wasm_leave_source(int(module.number));
  if (module.start !== null) functionAt(instance, module.start)();
  return ((o.$$wasmExports = Object.freeze(exports)), o);
}
function Instance(given, imports) {
  "use factory";
  const o = objectFor(new.target);
  const [module, read] = [o && moduleIn(given), []];
  const found = module && link(module, imports, read);
  if (found) return startInstance(o, module, found);
  return constructInEngine(Instance, new.target, [given, module ? importsAfter(read, imports, module) : imports]);
}
const INSTANCE = {
  get exports() {
    return $is(this, "object") && $hasOwn(this, "$$wasmExports") ? this.$$wasmExports : forward(getExports, this);
  },
};
const getExports = Object.getOwnPropertyDescriptor(INSTANCE, "exports").get;

/** The engine would compile on another thread. */
const inLaterTurn = (reject, step) =>
  SYSTEM.soon(() => {
    if (isInDisposedGraph()) return;
    try {
      step();
    } catch (error) {
      reject(error);
    }
  }, undefined);
function instantiateSoon(given, imports, resolve, reject) {
  const [module, read] = [given.$$wasmModule, []];
  const found = link(module, imports, read);
  if (found) return inLaterTurn(reject, () => resolve(startInstance($create(Instance.prototype), module, found)));
  const promise = forward(NAMESPACE.instantiate, undefined, given, importsAfter(read, imports, module));
  $call(Promise.prototype.then, ownPromise(promise), resolve, reject);
}
function copyOfChunk(chunk) {
  const isView = ArrayBuffer.isView(chunk);
  const buffer = isView ? chunk.buffer : chunk;
  if (!isView && !(chunk instanceof ArrayBuffer || chunk instanceof SharedArrayBuffer))
    throwTypeError("chunk must be an ArrayBufferView or an ArrayBuffer");
  if (buffer.detached) throwTypeError("Underlying ArrayBuffer has been detached from the view or out-of-bounds");
  return new Uint8Array(buffer, isView ? chunk.byteOffset : 0, chunk.byteLength).slice();
}
const readAll = (reader, chunks) =>
  new Promise(resolve => resolve(reader ? reader.read() : { done: true })).then(({ done, value }) =>
    done ? Buffer.concat(chunks) : (chunks.push(copyOfChunk(value)), readAll(reader, chunks)),
  );
/** Calls back with the bytes of a static response, or else with the response, which is for the engine. */
const whenRead = (source, take, leave) =>
  $call(Promise.prototype.then, new Promise(resolve => resolve(source)), response => {
    const isUsual = $is(response, "object") && $prototypeOf(response) === globalThis.Response.prototype;
    if (!isUsual || !response.ok || response.bodyUsed) return leave(response);
    const type = response.headers.get("content-type") || null;
    if (type?.toLowerCase() === "application/wasm") return readAll(response.body?.getReader(), []).then(take);
    throw new CodedTypeError(`WebAssembly response has unsupported MIME type '${type}'`, "ERR_WEBASSEMBLY_RESPONSE");
  });
const NAMESPACE = {
  compileStreaming(source, options) {
    return whenRead(
      source,
      bytes => NAMESPACE.compile(bytes, options),
      response => forward(NAMESPACE.compileStreaming, undefined, response, options),
    );
  },
  instantiateStreaming(source, imports, options) {
    if (imports !== undefined && !$is(imports, "object"))
      return forward(NAMESPACE.instantiateStreaming, undefined, source, imports, options);
    return whenRead(
      source,
      bytes => NAMESPACE.instantiate(bytes, imports, options),
      response => forward(NAMESPACE.instantiateStreaming, undefined, response, imports, options),
    );
  },
  compile(source, options) {
    const module = moduleToRun(source, options);
    if (!module) return forward(NAMESPACE.compile, undefined, source, options);
    return new Promise((resolve, reject) =>
      inLaterTurn(reject, () => resolve(adoptModule($create(Module.prototype), module))),
    );
  },
  instantiate(source, imports, options) {
    const found =
      (imports === undefined || $is(imports, "object")) && (moduleIn(source) || moduleToRun(source, options));
    if (!found) return forward(NAMESPACE.instantiate, undefined, source, imports, options);
    if (moduleIn(source)) return new Promise((resolve, reject) => instantiateSoon(source, imports, resolve, reject));
    const module = adoptModule($create(Module.prototype), found);
    return new Promise((resolve, reject) =>
      inLaterTurn(reject, () => instantiateSoon(module, imports, instance => resolve({ module, instance }), reject)),
    );
  },
  validate(source, options) {
    return (options === undefined && !!findModule(source)) || forward(NAMESPACE.validate, undefined, source, options);
  },
};

/** For webassembly.h. An instruction comes with its instance, a value, and numbers. */
function serve(request, subject, value, ...numbers) {
  const number = n => (n < numbers.length ? numberOnly(numbers[n]) : 0);
  const [a, b, c, d] = [number(0), number(1), number(2), number(3)];
  switch (request) {
    case TRAP:
      return value ? throwTypeError(subject) : throwRuntimeError(subject);
    case STOP:
      return stopIfAsked();
    case CONVERT:
      return converted(String.fromCharCode(int(subject)), value);
    case RESULTS: {
      const results = [...subject];
      return results.length === value ? results : throwTypeError("Incorrect number of values returned to Wasm from JS");
    }
    case CATCH_UP:
      for (const table of listOnly(subject)) followEngine(table);
      return;
    case GROW_MEMORY:
      return growMemory(subject.memory, a);
    case INIT_MEMORY:
      return initMemory(subject, a, b, c, d);
    case DROP_DATA:
      return (subject.data[a] = null);
    case FUNCTION:
      return functionAt(subject, a);
    case GET:
      return elementAt(subject.tables[a], b);
    case FILL:
      return fill(subject.tables[a], b, c, value);
    case GROW_TABLE:
      return growTable(subject.tables[a], b, value);
    case COPY:
      return copyElements(subject.tables[a], b, subject.tables[value], c, d);
    case INIT_TABLE:
      return initTable(subject, value, subject.tables[a], b, c, d);
    case DROP_ELEMENTS:
      return (subject.elements[a] = null);
  }
}

Object.assign(Module, MODULE);
for (const f of [Memory, Table, Global, Module, Instance, ...Object.values(NAMESPACE)])
  HOST[`WebAssembly.${f.name}`] = f;
const tagged = (o, value) => Object.defineProperty(o, Symbol.toStringTag, { value, configurable: true });
HOST.WebAssembly = tagged({}, "WebAssembly");
for (const [C, members] of [
  [Memory, MEMORY],
  [Table, TABLE],
  [Global, GLOBAL],
  [Module, {}],
  [Instance, INSTANCE],
]) {
  HOST[`WebAssembly.${C.name}.prototype`] = tagged(members, `WebAssembly.${C.name}`);
  Object.defineProperty(C, "prototype", { writable: false });
}
