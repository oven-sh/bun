// The engine sends a built-in before static code has named it. Takes the paths of some, and prints those that do not arrive as themselves.
// Without any, it lists all.

const MODULES = {
  "node:assert": () => require("node:assert"),
  "node:buffer": () => require("node:buffer"),
  "node:crypto": () => require("node:crypto"),
  "node:events": () => require("node:events"),
  "node:fs": () => require("node:fs"),
  "node:fs/promises": () => require("node:fs/promises"),
  "node:module": () => require("node:module"),
  "node:os": () => require("node:os"),
  "node:path": () => require("node:path"),
  "node:path/win32": () => require("node:path/win32"),
  "node:perf_hooks": () => require("node:perf_hooks"),
  "node:string_decoder": () => require("node:string_decoder"),
  "node:timers": () => require("node:timers"),
  "node:timers/promises": () => require("node:timers/promises"),
  "node:tty": () => require("node:tty"),
  "node:url": () => require("node:url"),
  "node:util": () => require("node:util"),
  "node:util/types": () => require("node:util/types"),
  "node:zlib": () => require("node:zlib"),
};
const GLOBALS = {
  AbortController: () => AbortController,
  AbortSignal: () => AbortSignal,
  AggregateError: () => AggregateError,
  Array: () => Array,
  ArrayBuffer: () => ArrayBuffer,
  AsyncDisposableStack: () => AsyncDisposableStack,
  Atomics: () => Atomics,
  BigInt: () => BigInt,
  BigInt64Array: () => BigInt64Array,
  Boolean: () => Boolean,
  Buffer: () => Buffer,
  Bun: () => Bun,
  CustomEvent: () => CustomEvent,
  DOMException: () => DOMException,
  DataView: () => DataView,
  Date: () => Date,
  DisposableStack: () => DisposableStack,
  Error: () => Error,
  Event: () => Event,
  EventTarget: () => EventTarget,
  FinalizationRegistry: () => FinalizationRegistry,
  Float16Array: () => Float16Array,
  Float64Array: () => Float64Array,
  Function: () => Function,
  Int32Array: () => Int32Array,
  Intl: () => Intl,
  Iterator: () => Iterator,
  JSON: () => JSON,
  Map: () => Map,
  Math: () => Math,
  Number: () => Number,
  Object: () => Object,
  Promise: () => Promise,
  Proxy: () => Proxy,
  RangeError: () => RangeError,
  Reflect: () => Reflect,
  RegExp: () => RegExp,
  Set: () => Set,
  String: () => String,
  SuppressedError: () => SuppressedError,
  Symbol: () => Symbol,
  TextDecoder: () => TextDecoder,
  TextEncoder: () => TextEncoder,
  TypeError: () => TypeError,
  URL: () => URL,
  URLSearchParams: () => URLSearchParams,
  Uint8Array: () => Uint8Array,
  WeakMap: () => WeakMap,
  WeakRef: () => WeakRef,
  WeakSet: () => WeakSet,
  console: () => console,
  crypto: () => crypto,
  globalThis: () => globalThis,
  isNaN: () => isNaN,
  navigator: () => navigator,
  parseInt: () => parseInt,
  performance: () => performance,
  process: () => process,
  queueMicrotask: () => queueMicrotask,
  structuredClone: () => structuredClone,
};
const isObject = x => Object(x) === x;
const rootAt = name => (MODULES[name] ?? GLOBALS[name])();
const follow = (o, keys) => keys.reduce((o, key) => (key ? o[key] : Object.getPrototypeOf(o)), o);

function list(o, path, seen) {
  if (!isObject(o) || seen.has(o)) return;
  seen.add(o);
  // One without keys is only known once static code has used its module.
  if (Reflect.ownKeys(o).length) console.log(path);
  if (o === globalThis || o === Bun || o === Intl) return;
  for (const key of Object.getOwnPropertyNames(o))
    if (/^(prototype$|[A-Z])/.test(key)) list(Object.getOwnPropertyDescriptor(o, key).value, `${path}.${key}`, seen);
  list(Object.getPrototypeOf(o), `${path}.`, seen);
}

const paths = process.argv.slice(2);
const seen = new Set();
if (!paths.length) for (const name in { ...GLOBALS, ...MODULES }) list(rootAt(name), name, seen);
// These look up none of them.
if (process.env.AS_ARGUMENT) (process.stdout.write(""), (Error.stackTraceLimit = 20));
// Any text does.
if (process.env.EAGERLY) new Function("/* bun:jsc */")();

// So the engine is made to follow a path with nothing but its own functions, which an iterator calls one after the other.
const inEngine = (f, self, ...args) => require("node:perf_hooks").timerify(f).apply(self, args);
const bound = (f, self, ...args) => inEngine(Function.prototype.bind, f, self, ...args);
const getting = key => [bound(Array.prototype.with, [0, key], 0), bound(Reflect.apply, null, Reflect.get, null)];
for (const path of paths) {
  const [name, ...keys] = path.split(".");
  const steps = [
    MODULES[name]
      ? bound(process.getBuiltinModule, null, name)
      : bound(Reflect.get, null, globalThis, name, globalThis),
    ...keys.flatMap(key => (key ? getting(key) : Object.getPrototypeOf)),
  ];
  const map = (values, f) => inEngine(Iterator.prototype.map, values, f);
  const values = steps.reduce(map, inEngine(Array.prototype.values, [0]));
  const sent = process.env.AS_ARGUMENT ? map(values, o => [o]).next().value[0] : values.next().value;
  if (sent !== follow(rootAt(name), keys)) console.log(path);
}
