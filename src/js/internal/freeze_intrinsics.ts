// --frozen-intrinsics
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/freeze_intrinsics.js
const { defineProperty, freeze, getOwnPropertyDescriptor, getOwnPropertyDescriptors, getPrototypeOf, hasOwn } = Object;
const { ownKeys } = Reflect;

const constructors: any[] = [
  Object,
  Function,
  Boolean,
  Symbol,
  Error,
  AggregateError,
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
  Number,
  BigInt,
  Date,
  String,
  RegExp,
  Array,
  getPrototypeOf(Int8Array),
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float16Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
  Map,
  Set,
  WeakMap,
  WeakSet,
  ArrayBuffer,
  globalThis.SharedArrayBuffer,
  DataView,
  WeakRef,
  FinalizationRegistry,
  Iterator,
  Promise,
].filter(Boolean);

const generatorFunction = getPrototypeOf(function* () {});
const asyncGeneratorFunction = getPrototypeOf(async function* () {});
const prototypesWithoutGlobal = [
  getPrototypeOf(""[Symbol.iterator]()),
  getPrototypeOf("".matchAll(new RegExp("", "g"))),
  getPrototypeOf([][Symbol.iterator]()),
  getPrototypeOf(new Map()[Symbol.iterator]()),
  getPrototypeOf(new Set()[Symbol.iterator]()),
  getPrototypeOf([].values().drop(0)),
  getPrototypeOf(Iterator.from({ next() {} } as any)),
  getPrototypeOf(asyncGeneratorFunction.prototype),
  generatorFunction,
  generatorFunction.prototype,
  asyncGeneratorFunction,
  asyncGeneratorFunction.prototype,
  getPrototypeOf(async function () {}),
];

const namespaces = [globalThis.WebAssembly, Intl, (globalThis as any).Temporal].filter(Boolean);

// An assignment to an object fails if its prototype has a read-only property of that name. An accessor lets it through.
function enableDerivedOverrides(object) {
  const descriptors = getOwnPropertyDescriptors(object);
  for (const key of ownKeys(descriptors)) {
    const descriptor = descriptors[key as string];
    if (!hasOwn(descriptor, "value") || !descriptor.configurable) continue;
    const { value } = descriptor;
    const get = () => value;
    get.value = value;
    defineProperty(object, key, {
      __proto__: null,
      get,
      set(newValue) {
        if (object === this) {
          throw new TypeError(`Cannot assign to read only property '${String(key)}' of object '${object}'`);
        }
        if (hasOwn(this, key)) this[key] = newValue;
        else
          defineProperty(this, key, {
            __proto__: null,
            value: newValue,
            writable: true,
            enumerable: true,
            configurable: true,
          });
      },
      enumerable: descriptor.enumerable,
      configurable: true,
    });
  }
}

for (const { prototype } of constructors) enableDerivedOverrides(prototype);
for (const prototype of prototypesWithoutGlobal) enableDerivedOverrides(prototype);
for (const namespace of namespaces) {
  for (const key of ownKeys(namespace)) {
    const prototype = namespace[key]?.prototype;
    if (prototype) enableDerivedOverrides(prototype);
  }
}
// A preload can have replaced the global console.
const nodeConsole = require("node:console");
enableDerivedOverrides(nodeConsole.Console.prototype);

const reached = new Set<any>([
  ...constructors,
  ...prototypesWithoutGlobal,
  ...namespaces,
  getOwnPropertyDescriptor(Function.prototype, "caller")?.get,
  // oxlint-disable-next-line no-eval
  globalThis.eval,
  isFinite,
  isNaN,
  parseFloat,
  parseInt,
  decodeURI,
  decodeURIComponent,
  encodeURI,
  encodeURIComponent,
  escape,
  unescape,
  Math,
  Atomics,
  JSON,
  Reflect,
  Proxy,
  clearImmediate,
  clearInterval,
  clearTimeout,
  setImmediate,
  setInterval,
  setTimeout,
  console,
  nodeConsole,
]);
// The loop also visits what it adds.
for (const object of reached) {
  if (Object(object) !== object) continue;
  freeze(object);
  reached.add(getPrototypeOf(object));
  const descriptors = getOwnPropertyDescriptors(object);
  for (const key of ownKeys(descriptors)) {
    if ((object === console || object === nodeConsole) && (key === "_stdout" || key === "_stderr")) continue;
    const { value, get, set } = { __proto__: null, ...descriptors[key as string] } as PropertyDescriptor;
    reached.add(value).add(get).add(set);
  }
}

defineProperty(globalThis, "globalThis", { __proto__: null, configurable: false, writable: false, value: globalThis });

process.emitWarning("Frozen intristics is an experimental feature and might change at any time", "ExperimentalWarning");

export default {};
