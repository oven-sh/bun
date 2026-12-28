// The WebAssembly modules that src/wasm.ts has compiled. It adds a call of `embed` for each, and gives this file a scope of its own.

const TRAPS = [
  "",
  "Unreachable code should not be executed",
  "Out of bounds memory access",
  "Division by zero",
  "Integer overflow",
  "Out of bounds call_indirect",
  "call_indirect to a signature that does not match",
];
const MAX_PAGES = 8192;
const embedded = [];
const embed = (text, words, pages, maximum, segments, exportsFor) =>
  embedded.push({
    bytes: Uint8Array.fromBase64(text),
    words: new Int32Array(words),
    pages,
    maximum,
    segments: new Int32Array(segments),
    exportsFor,
  });

class RuntimeError extends Error {}
Object.defineProperty(RuntimeError.prototype, "name", hidden("RuntimeError"));
function startMemory({ module: { bytes, pages, segments } }) {
  "use rare";
  const memory = ($runtimeOnly(), new Uint8Array(pages << 16));
  for (let n = 0; n < segments.length; n += 3)
    memory.set(bytes.subarray(segments[n + 1], segments[n + 2]), segments[n]);
  return memory;
}
const memoryOf = state => (state.memory ??= startMemory(state));
function throwTrap(words) {
  const message = TRAPS[words[0]];
  words[0] = 0;
  throw message ? new RuntimeError(message) : newStackOverflow();
}
function run(entry, state) {
  const [{ words }, memory] = [state, memoryOf(state)];
  if ($is(words, "typed") && $is(memory, "typed")) $c_wasm_run(entry, words, memory);
  if (words[0]) throwTrap(words);
}
const wordAt = (s, at) =>
  $c_str_code(s, at) | ($c_str_code(s, at + 1) << 8) | ($c_str_code(s, at + 2) << 16) | ($c_str_code(s, at + 3) << 24);
function writeLong(words, at, x) {
  words[at] = wordAt(x.$$value, 0);
  words[at + 1] = wordAt(x.$$value, 4);
}
const readLong = (words, at) => (bigintOfInteger(words[at + 1] | 0) << 32n) | bigintOfInteger(words[at] >>> 0);

class Memory {
  constructor(state) {
    this.$$instance = state;
  }
  get buffer() {
    const state = this.$$instance;
    if (state.shown) return state.shown;
    const { buffer } = memoryOf(state);
    // Only "grow" may detach it.
    if (__open ? __mentions.detaches : __mentions.byteStreams) buffer.$$isMemory = true;
    return (state.shown = buffer);
  }
  grow(delta) {
    const [state, more] = [this.$$instance, Math.trunc(delta)];
    if (!(more >= 0 && more < 2 ** 32)) throwTypeError("Expect an integer argument in the range: [0, 2^32 - 1]");
    const pages = memoryOf(state).length >> 16;
    if (pages + more > Math.min(state.module.maximum, MAX_PAGES))
      throw new RangeError("WebAssembly.Memory.grow would exceed the memory's declared maximum size");
    if (!__open || !__mentions.transfer) return $unsupported("growing the memory of WebAssembly");
    state.shown = undefined;
    return ((state.memory = new Uint8Array(grownMemory(state.memory.buffer, (pages + more) << 16))), pages);
  }
}
class Global {
  constructor(words, at, isMutable) {
    this.$$global = { words, at, isMutable };
  }
  get value() {
    return this.$$global.words[this.$$global.at] | 0;
  }
  set value(x) {
    const { words, at, isMutable } = this.$$global;
    isMutable
      ? (words[at] = +x)
      : throwTypeError("WebAssembly.Global.prototype.value attempts to modify immutable global value");
  }
  valueOf() {
    return this.value;
  }
}
const positionOf = given => {
  const bytes = given instanceof ArrayBuffer ? new Uint8Array(given) : given;
  return bytes instanceof Uint8Array
    ? embedded.findIndex(m => m.bytes.length === bytes.length && m.bytes.every((byte, n) => byte === bytes[n]))
    : -1;
};
const isEmbedded = module => module?.$$embedded !== undefined;
const takes = imports => imports === undefined || Object(imports) === imports;
class Module {
  constructor(bytes, ...rest) {
    if ((this.$$embedded = positionOf(bytes)) < 0) return engine("new", Module, bytes, ...rest);
  }
}
class Instance {
  constructor(given, imports) {
    if (!isEmbedded(given)) return engine("new", Instance, given, imports);
    if (!takes(imports)) throwTypeError("second argument to WebAssembly.Instance must be undefined or an Object");
    const module = embedded[given.$$embedded];
    this.$$exports = Object.freeze(
      module.exportsFor({ module, words: int32sOf(module.words), memory: undefined, shown: undefined }),
    );
  }
  get exports() {
    return this.$$exports;
  }
}
for (const C of [Memory, Global, Module, Instance])
  Object.defineProperty(C.prototype, Symbol.toStringTag, { value: `WebAssembly.${C.name}`, configurable: true });
const inLaterTurn = make => afterTask().then(make);
function compile(bytes, ...rest) {
  if (positionOf(bytes) < 0) return forward(compile, undefined, bytes, ...rest);
  const module = new Module(bytes);
  return inLaterTurn(() => module);
}
function instantiate(given, imports, ...rest) {
  if (isEmbedded(given)) return inLaterTurn(() => new Instance(given, imports));
  if (positionOf(given) < 0) return forward(instantiate, undefined, given, imports, ...rest);
  const module = new Module(given);
  return inLaterTurn(() => ({ module, instance: new Instance(module, imports) }));
}
for (const f of [Module, Instance, compile, instantiate]) HOST[`WebAssembly.${f.name}`] = f;
