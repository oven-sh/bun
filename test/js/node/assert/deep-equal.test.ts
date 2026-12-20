// Deep-equality matrix for node:assert and node:util.
// Expectations come from the documented semantics of assert.deepStrictEqual/deepEqual,
// cross-checked against Node.js. Cases Bun gets wrong today are marked `test.failing`.
import { describe, expect, test } from "bun:test";
import assert from "node:assert";
import { createPrivateKey, createPublicKey, createSecretKey, generateKeyPairSync } from "node:crypto";
import util from "node:util";

type Thunk = () => unknown;

interface Case {
  name: string;
  /** Thunks so that every test gets freshly constructed operands. */
  a: Thunk;
  b: Thunk;
  /** Whether assert.deepStrictEqual(a, b) should succeed. */
  strict: boolean;
  /** Whether assert.deepEqual(a, b) should succeed. */
  loose: boolean;
}

const sym = Symbol("shared");
const sharedArrayBuffer = new ArrayBuffer(4);

function float64WithNaNPayload(bits: bigint) {
  const arr = new Float64Array(1);
  new BigUint64Array(arr.buffer)[0] = bits;
  return arr;
}

class WithPrototypeGetter {
  get a() {
    return 1;
  }
}

class WithValue {
  a = 1;
}

const sharedConstructor = function sharedConstructor() {};
const sharedPrototype = { p: 1 };

function anonymousClassInstance() {
  return new (class {
    a = 1;
  })();
}

function sameNameClassInstance() {
  return new (class Shared {
    a = 1;
  })();
}

function nonEnumerable() {
  const object = {};
  Object.defineProperty(object, "hidden", { value: 1, enumerable: false });
  return object;
}

function withHiddenProperty<T extends object>(object: T, key: PropertyKey, value: unknown): T {
  return Object.defineProperty(object, key, { value, writable: true, configurable: true });
}

function withOwnConstructor(prototype: object | null, constructor: unknown) {
  return Object.create(prototype, { constructor: { value: constructor } });
}

function seventyProperties<T extends Record<string, unknown>>(object: T): T {
  for (let i = 0; i < 70; i++) (object as Record<string, unknown>)["k" + i] = i;
  return object;
}

function dictionaryMode<T extends Record<string, unknown>>(object: T): T {
  for (let i = 0; i < 5; i++) {
    (object as Record<string, unknown>)["t" + i] = 1;
    delete (object as Record<string, unknown>)["t" + i];
  }
  return object;
}

function withExtraProperty<T extends object>(value: T): T {
  return Object.assign(value, { extra: 1 });
}

function selfReferencingObject() {
  const object: Record<string, unknown> = {};
  object.self = object;
  return object;
}

function selfReferencingArray() {
  const array: unknown[] = [];
  array.push(array);
  return array;
}

function argumentsObject(...values: unknown[]) {
  return (
    function () {
      // eslint-disable-next-line prefer-rest-params
      return arguments;
    } as (...args: unknown[]) => IArguments
  )(...values);
}

const ecKeys = [generateKeyPairSync("ec", { namedCurve: "P-256" }), generateKeyPairSync("ec", { namedCurve: "P-256" })];
const rsaPublicKey = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey;
const secretCryptoKey = (
  fill: number,
  algorithm: any = "AES-GCM",
  extractable = true,
  usages: KeyUsage[] = ["encrypt"],
) => createSecretKey(Buffer.alloc(16, fill)).toCryptoKey(algorithm, extractable, usages);

const cases: Case[] = [
  // Loose mode compares primitives with ==, strict mode with Object.is.
  { name: "0 and -0", a: () => 0, b: () => -0, strict: false, loose: true },
  { name: "NaN and NaN", a: () => NaN, b: () => NaN, strict: true, loose: true },
  { name: "[0] and [-0]", a: () => [0], b: () => [-0], strict: false, loose: true },
  { name: "'1' and 1", a: () => "1", b: () => 1, strict: false, loose: true },
  { name: "['1'] and [1]", a: () => ["1"], b: () => [1], strict: false, loose: true },
  {
    name: "'+00000000' and false",
    a: () => "+00000000",
    b: () => false,
    strict: false,
    loose: true,
  },
  { name: "'' and false", a: () => "", b: () => false, strict: false, loose: true },
  {
    name: "null and undefined",
    a: () => null,
    b: () => undefined,
    strict: false,
    loose: true,
  },
  {
    name: "{ a: -0 } and { a: 0 }",
    a: () => ({ a: -0 }),
    b: () => ({ a: 0 }),
    strict: false,
    loose: true,
  },
  { name: "1n and 1", a: () => 1n, b: () => 1, strict: false, loose: true },
  { name: "new String('a') and 'a'", a: () => new String("a"), b: () => "a", strict: false, loose: false },
  { name: "two boxed equal strings", a: () => new String("a"), b: () => new String("a"), strict: true, loose: true },
  { name: "two boxed equal numbers", a: () => new Number(1), b: () => new Number(1), strict: true, loose: true },
  { name: "boxed -0 and boxed 0", a: () => new Number(-0), b: () => new Number(0), strict: false, loose: false },
  { name: "two boxed booleans", a: () => new Boolean(true), b: () => new Boolean(true), strict: true, loose: true },
  {
    name: "two boxed symbols",
    a: () => Object(Symbol.iterator),
    b: () => Object(Symbol.iterator),
    strict: true,
    loose: true,
  },
  { name: "two boxed bigints", a: () => Object(1n), b: () => Object(1n), strict: true, loose: true },
  {
    name: "two boxed symbols wrapping distinct symbols",
    a: () => Object(Symbol("s")),
    b: () => Object(Symbol("s")),
    strict: false,
    loose: false,
  },
  { name: "two boxed unequal bigints", a: () => Object(1n), b: () => Object(2n), strict: false, loose: false },
  {
    name: "a boxed string with an extra own property",
    a: () => withExtraProperty(new String("test")),
    b: () => new String("test"),
    strict: false,
    loose: false,
  },
  {
    name: "a boxed string with an out-of-range indexed own property",
    a: () => {
      const boxed = new String("ab");
      (boxed as any)[5] = "x";
      return boxed;
    },
    b: () => new String("ab"),
    strict: false,
    loose: false,
  },

  // Undefined-valued and missing properties. Both modes compare own key counts.
  {
    name: "{} and { a: undefined }",
    a: () => ({}),
    b: () => ({ a: undefined }),
    strict: false,
    loose: false,
  },
  {
    name: "{ a: undefined } and { b: undefined }",
    a: () => ({ a: undefined }),
    b: () => ({ b: undefined }),
    strict: false,
    loose: false,
  },
  {
    name: "{ a: { b: undefined } } and { a: {} }",
    a: () => ({ a: { b: undefined } }),
    b: () => ({ a: {} }),
    strict: false,
    loose: false,
  },
  {
    name: "[1] and [1, undefined]",
    a: () => [1],
    b: () => [1, undefined],
    strict: false,
    loose: false,
  },
  {
    name: "a hole and an explicit undefined",
    a: () => [, 1],
    b: () => [undefined, 1],
    strict: false,
    loose: false,
  },

  // Prototypes.
  {
    name: "a null-prototype object and {}",
    a: () => Object.create(null),
    b: () => ({}),
    strict: false,
    loose: true,
  },
  {
    name: "two null-prototype objects with the same keys",
    a: () => Object.assign(Object.create(null), { a: 1 }),
    b: () => Object.assign(Object.create(null), { a: 1 }),
    strict: true,
    loose: true,
  },
  {
    name: "a class instance and an object literal",
    a: () =>
      new (class Foo {
        a = 1;
      })(),
    b: () => ({ a: 1 }),
    strict: false,
    loose: true,
  },
  {
    name: "instances of two differently named classes",
    a: () =>
      new (class A {
        a = 1;
      })(),
    b: () =>
      new (class B {
        a = 1;
      })(),
    strict: false,
    loose: true,
  },
  {
    name: "instances of two distinct anonymous classes",
    a: anonymousClassInstance,
    b: anonymousClassInstance,
    strict: false,
    loose: true,
  },
  {
    name: "instances of two distinct identically named classes",
    a: sameNameClassInstance,
    b: sameNameClassInstance,
    strict: false,
    loose: true,
  },
  {
    name: "an Array subclass instance and an array",
    a: () => new (class extends Array {})(),
    b: () => [],
    strict: false,
    loose: true,
  },
  {
    name: "[] and Object.create(Array.prototype)",
    a: () => [],
    b: () => Object.create(Array.prototype),
    strict: false,
    loose: false,
  },
  // Strict mode compares the inherited constructor, not the [[Prototype]]
  // itself: an object with a plain-object prototype chain still equals {}.
  {
    name: "Object.create({ x: 1 }) and {}",
    a: () => Object.create({ x: 1 }),
    b: () => ({}),
    strict: true,
    loose: true,
  },
  {
    name: "{} and Object.create({ x: 1 })",
    a: () => ({}),
    b: () => Object.create({ x: 1 }),
    strict: true,
    loose: true,
  },
  {
    name: "two objects with different non-null prototypes",
    a: () => Object.create({ x: 1 }),
    b: () => Object.create({ z: 2 }),
    strict: true,
    loose: true,
  },
  {
    name: "nested objects whose prototypes differ",
    a: () => ({ a: { ns: Object.create({ inherited: 1 }) } }),
    b: () => ({ a: { ns: {} } }),
    strict: true,
    loose: true,
  },
  {
    name: "a class instance and an object inheriting the same prototype",
    a: () => new WithValue(),
    b: () => Object.assign(Object.create(WithValue.prototype), { a: 1 }),
    strict: true,
    loose: true,
  },
  {
    name: "a Map subclass instance and a Map",
    a: () => new (class extends Map {})(),
    b: () => new Map(),
    strict: false,
    loose: true,
  },
  // An own "constructor" property only short-circuits the prototype
  // comparison when its value is a well-known built-in constructor.
  {
    name: "own constructor: Object on objects with different prototypes",
    a: () => Object.create({ q: 1 }, { constructor: { value: Object } }),
    b: () => Object.create({ w: 2 }, { constructor: { value: Object } }),
    strict: true,
    loose: true,
  },
  {
    name: "own constructor: a user function on objects with different prototypes",
    a: () => Object.create({ q: 1 }, { constructor: { value: sharedConstructor } }),
    b: () => Object.create({ w: 2 }, { constructor: { value: sharedConstructor } }),
    strict: false,
    loose: true,
  },
  {
    name: "own constructor: a user function on objects with the same prototype",
    a: () => Object.create(sharedPrototype, { constructor: { value: sharedConstructor } }),
    b: () => Object.create(sharedPrototype, { constructor: { value: sharedConstructor } }),
    strict: true,
    loose: true,
  },
  {
    name: "own constructor: different non-enumerable user functions on objects with the same prototype",
    a: () => Object.create(sharedPrototype, { constructor: { value: function A() {} } }),
    b: () => Object.create(sharedPrototype, { constructor: { value: function B() {} } }),
    strict: true,
    loose: true,
  },
  {
    name: "a Proxy of {} and {}",
    a: () => new Proxy({}, {}),
    b: () => ({}),
    strict: true,
    loose: true,
  },
  {
    name: "a Proxy of { a: 1 } and { a: 1 }",
    a: () => new Proxy({ a: 1 }, {}),
    b: () => ({ a: 1 }),
    strict: true,
    loose: true,
  },
  {
    name: "{ a: 1 } and a Proxy of { a: 2 }",
    a: () => ({ a: 1 }),
    b: () => new Proxy({ a: 2 }, {}),
    strict: false,
    loose: false,
  },
  {
    name: "a Proxy of a class instance and another instance of that class",
    a: () => new Proxy(new WithValue(), {}),
    b: () => new WithValue(),
    strict: true,
    loose: true,
  },
  {
    name: "a Proxy whose getPrototypeOf trap returns null and a null-prototype object",
    a: () => new Proxy({}, { getPrototypeOf: () => null }),
    b: () => Object.create(null),
    strict: false,
    loose: true,
  },
  {
    name: "a Proxy with an own constructor: Object and an object with another prototype and the same own constructor",
    a: () => new Proxy({ constructor: Object }, {}),
    b: () => Object.create({ z: 1 }, { constructor: { value: Object, enumerable: true } }),
    strict: true,
    loose: true,
  },
  {
    name: "own constructor: Uint8Array on objects with different prototypes",
    a: () => withOwnConstructor({ q: 1 }, Uint8Array),
    b: () => withOwnConstructor({ w: 2 }, Uint8Array),
    strict: true,
    loose: true,
  },
  {
    name: "own constructor: Buffer on objects with different prototypes",
    a: () => withOwnConstructor({ q: 1 }, Buffer),
    b: () => withOwnConstructor({ w: 2 }, Buffer),
    strict: true,
    loose: true,
  },
  {
    name: "own constructor: DataView on objects with different prototypes",
    a: () => withOwnConstructor({ q: 1 }, DataView),
    b: () => withOwnConstructor({ w: 2 }, DataView),
    strict: true,
    loose: true,
  },
  {
    name: "own constructor: TypeError on objects with different prototypes",
    a: () => withOwnConstructor({ q: 1 }, TypeError),
    b: () => withOwnConstructor({ w: 2 }, TypeError),
    strict: false,
    loose: true,
  },
  {
    name: "own non-enumerable constructor: Object and Array on the same structure",
    a: () => withHiddenProperty({}, "constructor", Object),
    b: () => withHiddenProperty({}, "constructor", Array),
    strict: false,
    loose: true,
  },
  {
    name: "objects with different prototypes whose inherited constructor is undefined",
    a: () => Object.create(withOwnConstructor(null, undefined)),
    b: () => Object.create(withOwnConstructor(null, undefined)),
    strict: false,
    loose: true,
  },
  {
    name: "Object.setPrototypeOf([], null) and []",
    a: () => Object.setPrototypeOf([], null),
    b: () => [],
    strict: false,
    loose: true,
  },
  {
    name: "{} and Object.create(Object.create(Object.prototype))",
    a: () => ({}),
    b: () => Object.create(Object.create(Object.prototype)),
    strict: true,
    loose: true,
  },
  {
    name: "{} and an object whose prototype has a getter",
    a: () => ({}),
    b: () =>
      Object.create({
        get g() {
          return 1;
        },
      }),
    strict: true,
    loose: true,
  },
  {
    name: "{} and an object inheriting Symbol.toStringTag",
    a: () => ({}),
    b: () => Object.create({ [Symbol.toStringTag]: "X" }),
    strict: false,
    loose: false,
  },
  {
    name: "Object.create({ x: 1 }) and { x: 1 }",
    a: () => Object.create({ x: 1 }),
    b: () => ({ x: 1 }),
    strict: false,
    loose: false,
  },
  {
    name: "70-property objects, one with an inherited enumerable property",
    a: () => seventyProperties({}),
    b: () => seventyProperties(Object.create({ inherited: 1 })),
    strict: true,
    loose: true,
  },
  {
    name: "a dictionary-mode object and one with an inherited enumerable property",
    a: () => dictionaryMode({ x: 1, y: 2 }),
    b: () => Object.assign(Object.create({ inherited: 1 }), { x: 1, y: 2 }),
    strict: true,
    loose: true,
  },
  {
    name: "{ x: 1 } and an object with a non-enumerable x",
    a: () => ({ x: 1 }),
    b: () => withHiddenProperty({}, "x", 1),
    strict: false,
    loose: false,
  },
  {
    name: "an object with a non-enumerable x and { x: 1 }",
    a: () => withHiddenProperty({}, "x", 1),
    b: () => ({ x: 1 }),
    strict: false,
    loose: false,
  },
  {
    name: "{ x: 1, y: 2 } and { x: 1 } with a non-enumerable y",
    a: () => ({ x: 1, y: 2 }),
    b: () => withHiddenProperty({ x: 1 }, "y", 2),
    strict: false,
    loose: false,
  },
  {
    name: "{ x: undefined } and an object with a non-enumerable x",
    a: () => ({ x: undefined }),
    b: () => withHiddenProperty({}, "x", 1),
    strict: false,
    loose: false,
  },
  {
    name: "an own __proto__ and another key",
    a: () => JSON.parse('{"a":1,"__proto__":{}}'),
    b: () => ({ a: 1, b: 2 }),
    strict: false,
    loose: false,
  },
  {
    name: "{ a: 2 } and a Proxy of { a: 1 } whose get trap returns 2",
    a: () => ({ a: 2 }),
    b: () => new Proxy({ a: 1 }, { get: (target, key) => (key === "a" ? 2 : Reflect.get(target, key)) }),
    strict: true,
    loose: true,
  },
  {
    name: "a Date and a Date subclass instance with the same time",
    a: () => new Date(0),
    b: () => new (class extends Date {})(0),
    strict: false,
    loose: true,
  },
  {
    name: "a boxed string and a null-prototype boxed string",
    a: () => new String("a"),
    b: () => Object.setPrototypeOf(new String("a"), null),
    strict: false,
    loose: true,
  },
  {
    name: "new Number(1) and Object.create(Number.prototype)",
    a: () => new Number(1),
    b: () => Object.create(Number.prototype),
    strict: false,
    loose: false,
  },
  {
    name: "an Error and a plain object inheriting Error.prototype with the same message",
    a: () => new Error("a"),
    b: () => withHiddenProperty(withHiddenProperty(Object.create(Error.prototype), "message", "a"), "stack", ""),
    strict: false,
    loose: false,
  },
  {
    name: "two pending Promises",
    a: () => new Promise(() => {}),
    b: () => new Promise(() => {}),
    strict: false,
    loose: false,
  },

  // Symbol keys: compared in strict mode, ignored in loose mode.
  {
    name: "{ [sym]: 1 } and {}",
    a: () => ({ [sym]: 1 }),
    b: () => ({}),
    strict: false,
    loose: true,
  },
  {
    name: "two objects sharing a symbol key",
    a: () => ({ [sym]: 1 }),
    b: () => ({ [sym]: 1 }),
    strict: true,
    loose: true,
  },
  {
    name: "an enumerable symbol key and a non-enumerable one",
    a: () => ({ [sym]: 1 }),
    b: () => Object.defineProperty({}, sym, { value: 1, enumerable: false }),
    strict: false,
    loose: true,
  },
  {
    name: "[1] and an array with a symbol key",
    a: () => [1],
    b: () => Object.assign([1], { [sym]: 1 }),
    strict: false,
    loose: true,
  },
  {
    name: "typed arrays differing only in a symbol property",
    a: () => Object.assign(new Uint8Array([1]), { [sym]: true }),
    b: () => Object.assign(new Uint8Array([1]), { [sym]: false }),
    strict: false,
    loose: true,
  },
  {
    name: "distinct symbols with the same description",
    a: () => ({ [Symbol("s")]: 1 }),
    b: () => ({ [Symbol("s")]: 1 }),
    strict: false,
    loose: true,
  },

  // Only own enumerable properties participate.
  { name: "a non-enumerable own property and {}", a: nonEnumerable, b: () => ({}), strict: true, loose: true },
  {
    name: "a getter and a data property",
    a: () => ({
      get a() {
        return 1;
      },
    }),
    b: () => ({ a: 1 }),
    strict: true,
    loose: true,
  },
  {
    name: "instances whose only property is a prototype getter",
    a: () => new WithPrototypeGetter(),
    b: () => new WithPrototypeGetter(),
    strict: true,
    loose: true,
  },
  {
    name: "a frozen and a non-frozen object",
    a: () => Object.freeze({ a: 1 }),
    b: () => ({ a: 1 }),
    strict: true,
    loose: true,
  },

  // Date.
  { name: "two equal dates", a: () => new Date(0), b: () => new Date(0), strict: true, loose: true },
  { name: "two different dates", a: () => new Date(0), b: () => new Date(1), strict: false, loose: false },
  {
    name: "a date with an extra own property",
    a: () => withExtraProperty(new Date(0)),
    b: () => new Date(0),
    strict: false,
    loose: false,
  },

  // RegExp.
  { name: "two equal regexps", a: () => /a/g, b: () => /a/g, strict: true, loose: true },
  { name: "regexps with different flags", a: () => /a/g, b: () => /a/i, strict: false, loose: false },
  {
    name: "regexps with different lastIndex",
    a: () => Object.assign(/a/g, { lastIndex: 3 }),
    b: () => /a/g,
    strict: false,
    loose: false,
  },

  // Error.
  {
    name: "two errors with the same message",
    a: () => new Error("x"),
    b: () => new Error("x"),
    strict: true,
    loose: true,
  },
  {
    name: "errors with different messages",
    a: () => new Error("x"),
    b: () => new Error("y"),
    strict: false,
    loose: false,
  },
  {
    name: "an Error and a TypeError",
    a: () => new Error("x"),
    b: () => new TypeError("x"),
    strict: false,
    loose: false,
  },
  {
    name: "an error with an extra own property",
    a: () => withExtraProperty(new Error("x")),
    b: () => new Error("x"),
    strict: false,
    loose: false,
  },
  {
    name: "errors with different causes",
    a: () => new Error("x", { cause: 1 }),
    b: () => new Error("x", { cause: 2 }),
    strict: false,
    loose: false,
  },
  {
    name: "an error with an enumerable name and one with an extra own property",
    a: () => Object.assign(new Error("x"), { name: "Error" }),
    b: () => withExtraProperty(new Error("x")),
    strict: false,
    loose: false,
  },
  {
    name: "an error with an enumerable cause and one with a non-enumerable cause and an extra own property",
    a: () => Object.assign(new Error("x"), { cause: 1 }),
    b: () => withExtraProperty(new Error("x", { cause: 1 })),
    strict: false,
    loose: false,
  },
  {
    name: "an error with an enumerable stack and one with an extra own property",
    a: () => Object.defineProperty(new Error("x"), "stack", { value: "", enumerable: true }),
    b: () => withExtraProperty(new Error("x")),
    strict: false,
    loose: false,
  },
  {
    name: "an error with a non-enumerable cause and one with an enumerable cause",
    a: () => new Error("x", { cause: 1 }),
    b: () => Object.assign(new Error("x"), { cause: 1 }),
    strict: false,
    loose: false,
  },

  // Map and Set.
  {
    name: "maps with different insertion order",
    a: () =>
      new Map([
        [1, 1],
        [2, 2],
      ]),
    b: () =>
      new Map([
        [2, 2],
        [1, 1],
      ]),
    strict: true,
    loose: true,
  },
  { name: "maps keyed by NaN", a: () => new Map([[NaN, 1]]), b: () => new Map([[NaN, 1]]), strict: true, loose: true },
  {
    name: "maps keyed by -0 and 0",
    a: () => new Map([[-0, 1]]),
    b: () => new Map([[0, 1]]),
    strict: true,
    loose: true,
  },
  {
    name: "maps keyed by deep-equal objects",
    a: () => new Map([[{ a: 1 }, 1]]),
    b: () => new Map([[{ a: 1 }, 1]]),
    strict: true,
    loose: true,
  },
  {
    name: "maps keyed by different objects",
    a: () => new Map([[{ a: 1 }, 1]]),
    b: () => new Map([[{ a: 2 }, 1]]),
    strict: false,
    loose: false,
  },
  { name: "maps of different size", a: () => new Map([[1, 1]]), b: () => new Map(), strict: false, loose: false },
  {
    name: "a map with an extra own property",
    a: () => withExtraProperty(new Map()),
    b: () => new Map(),
    strict: false,
    loose: false,
  },
  {
    name: "sets holding deep-equal objects",
    a: () => new Set([{ a: 1 }]),
    b: () => new Set([{ a: 1 }]),
    strict: true,
    loose: true,
  },
  { name: "sets holding -0 and 0", a: () => new Set([-0]), b: () => new Set([0]), strict: true, loose: true },
  { name: "sets holding NaN", a: () => new Set([NaN]), b: () => new Set([NaN]), strict: true, loose: true },

  // "WeakMap and WeakSet instances are not compared structurally. They are only
  // equal if they reference the same object." -- nodejs.org/api/assert.html
  {
    name: "two empty WeakMaps",
    a: () => new WeakMap(),
    b: () => new WeakMap(),
    strict: false,
    loose: false,
  },
  {
    name: "two empty WeakSets",
    a: () => new WeakSet(),
    b: () => new WeakSet(),
    strict: false,
    loose: false,
  },
  {
    name: "a WeakMap and a WeakSet",
    a: () => new WeakMap(),
    b: () => new WeakSet(),
    strict: false,
    loose: false,
  },

  // Typed arrays and buffers.
  {
    name: "a Uint8Array and an Int8Array with the same bytes",
    a: () => new Uint8Array([1]),
    b: () => new Int8Array([1]),
    strict: false,
    loose: false,
  },
  {
    name: "two equal Uint8Arrays",
    a: () => new Uint8Array([1, 2]),
    b: () => new Uint8Array([1, 2]),
    strict: true,
    loose: true,
  },
  {
    name: "Float64Arrays holding NaN",
    a: () => new Float64Array([NaN]),
    b: () => new Float64Array([NaN]),
    strict: true,
    loose: false,
  },
  {
    name: "Float64Arrays holding -0 and 0",
    a: () => new Float64Array([-0]),
    b: () => new Float64Array([0]),
    strict: false,
    loose: true,
  },
  {
    name: "ArrayBuffers of the same length",
    a: () => new ArrayBuffer(2),
    b: () => new ArrayBuffer(2),
    strict: true,
    loose: true,
  },
  {
    name: "ArrayBuffers of different length",
    a: () => new ArrayBuffer(2),
    b: () => new ArrayBuffer(3),
    strict: false,
    loose: false,
  },
  {
    name: "DataViews of the same length",
    a: () => new DataView(new ArrayBuffer(2)),
    b: () => new DataView(new ArrayBuffer(2)),
    strict: true,
    loose: true,
  },
  {
    name: "a DataView with an extra own string-named property",
    a: () => withExtraProperty(new DataView(new ArrayBuffer(2))),
    b: () => new DataView(new ArrayBuffer(2)),
    strict: false,
    loose: false,
  },
  {
    // node's DataView compare uses getOwnNonIndexProperties; an integer-index
    // own property is ignored, like on typed arrays.
    name: "a DataView with an extra integer-index own property",
    a: () => Object.assign(new DataView(new ArrayBuffer(2)), { 0: 1 }),
    b: () => new DataView(new ArrayBuffer(2)),
    strict: true,
    loose: true,
  },
  {
    name: "a Buffer and a Uint8Array with the same bytes",
    a: () => Buffer.from([1]),
    b: () => new Uint8Array([1]),
    strict: false,
    loose: true,
  },
  {
    name: "a typed array with an extra own property",
    a: () => withExtraProperty(new Uint8Array([1])),
    b: () => new Uint8Array([1]),
    strict: false,
    loose: false,
  },
  {
    name: "an empty typed array with an extra own property",
    a: () => withExtraProperty(new Uint8Array(0)),
    b: () => new Uint8Array(0),
    strict: false,
    loose: false,
  },
  {
    name: "two views over the same ArrayBuffer, one with an extra own property",
    a: () => withExtraProperty(new Uint8Array(sharedArrayBuffer)),
    b: () => new Uint8Array(sharedArrayBuffer),
    strict: false,
    loose: false,
  },
  {
    // Strict mode compares the bytes; the property walk would see both as NaN and accept them.
    name: "Float64Arrays with distinct NaN payloads and an extra own property",
    a: () => withExtraProperty(float64WithNaNPayload(0x7ff8000000000001n)),
    b: () => withExtraProperty(float64WithNaNPayload(0x7ff8000000000002n)),
    strict: false,
    loose: false,
  },

  // Arrays.
  { name: "[1] and { 0: 1 }", a: () => [1], b: () => ({ 0: 1 }), strict: false, loose: false },
  {
    name: "an array with an extra own property",
    a: () => withExtraProperty([1]),
    b: () => [1],
    strict: false,
    loose: false,
  },
  { name: "arrays of different length", a: () => [1, 2], b: () => [1], strict: false, loose: false },
  { name: "'a' and ['a']", a: () => "a", b: () => ["a"], strict: false, loose: false },

  // Cycles.
  {
    name: "two self-referencing objects",
    a: selfReferencingObject,
    b: selfReferencingObject,
    strict: true,
    loose: true,
  },
  { name: "two self-referencing arrays", a: selfReferencingArray, b: selfReferencingArray, strict: true, loose: true },
  {
    name: "a cycle and a finitely nested object",
    a: selfReferencingObject,
    b: () => ({ self: { self: {} } }),
    strict: false,
    loose: false,
  },

  // Miscellaneous.
  {
    name: "different Symbol.toStringTag values",
    a: () => ({ [Symbol.toStringTag]: "a" }),
    b: () => ({ [Symbol.toStringTag]: "b" }),
    strict: false,
    loose: false,
  },
  {
    name: "two references to the same function",
    a: () => globalThis.isNaN,
    b: () => globalThis.isNaN,
    strict: true,
    loose: true,
  },
  {
    name: "two distinct functions with the same source",
    a: () => () => {},
    b: () => () => {},
    strict: false,
    loose: false,
  },
  { name: "an arguments object and an array", a: () => argumentsObject(1), b: () => [1], strict: false, loose: false },
  {
    name: "two equal arguments objects",
    a: () => argumentsObject(1),
    b: () => argumentsObject(1),
    strict: true,
    loose: true,
  },
  {
    name: "secret KeyObjects with the same bytes",
    a: () => createSecretKey(Buffer.alloc(16, 1)),
    b: () => createSecretKey(Buffer.alloc(16, 1)),
    strict: true,
    loose: true,
  },
  {
    name: "secret KeyObjects with different bytes",
    a: () => createSecretKey(Buffer.alloc(16, 1)),
    b: () => createSecretKey(Buffer.alloc(16, 2)),
    strict: false,
    loose: false,
  },
  {
    name: "objects holding different secret KeyObjects",
    a: () => ({ key: createSecretKey(Buffer.alloc(16, 1)) }),
    b: () => ({ key: createSecretKey(Buffer.alloc(16, 2)) }),
    strict: false,
    loose: false,
  },
  {
    name: "the public KeyObjects of two key pairs",
    a: () => ecKeys[0].publicKey,
    b: () => ecKeys[1].publicKey,
    strict: false,
    loose: false,
  },
  {
    name: "the private KeyObjects of two key pairs",
    a: () => ecKeys[0].privateKey,
    b: () => ecKeys[1].privateKey,
    strict: false,
    loose: false,
  },
  {
    name: "the public and private KeyObjects of one key pair",
    a: () => ecKeys[0].publicKey,
    b: () => ecKeys[0].privateKey,
    strict: false,
    loose: false,
  },
  {
    name: "two public KeyObjects made from one private key",
    a: () => createPublicKey(ecKeys[0].privateKey),
    b: () => createPublicKey(ecKeys[0].privateKey),
    strict: true,
    loose: true,
  },
  {
    name: "public KeyObjects imported twice from the same bytes",
    a: () => createPublicKey(ecKeys[0].publicKey.export({ type: "spki", format: "pem" })),
    b: () => createPublicKey(ecKeys[0].publicKey.export({ type: "spki", format: "pem" })),
    strict: true,
    loose: true,
  },
  {
    name: "private KeyObjects imported twice from the same bytes",
    a: () => createPrivateKey(ecKeys[0].privateKey.export({ type: "pkcs8", format: "pem" })),
    b: () => createPrivateKey(ecKeys[0].privateKey.export({ type: "pkcs8", format: "pem" })),
    strict: true,
    loose: true,
  },
  {
    name: "a KeyObject and an empty object",
    a: () => createSecretKey(Buffer.alloc(16, 1)),
    b: () => ({}),
    strict: false,
    loose: false,
  },
  {
    name: "CryptoKeys with the same bytes",
    a: () => secretCryptoKey(1),
    b: () => secretCryptoKey(1),
    strict: true,
    loose: true,
  },
  {
    name: "CryptoKeys with different bytes",
    a: () => secretCryptoKey(1),
    b: () => secretCryptoKey(2),
    strict: false,
    loose: false,
  },
  {
    name: "CryptoKeys that differ in extractable",
    a: () => secretCryptoKey(1),
    b: () => secretCryptoKey(1, "AES-GCM", false),
    strict: false,
    loose: false,
  },
  {
    name: "CryptoKeys that differ in usages",
    a: () => secretCryptoKey(1),
    b: () => secretCryptoKey(1, "AES-GCM", true, ["encrypt", "decrypt"]),
    strict: false,
    loose: false,
  },
  {
    name: "CryptoKeys that differ in algorithm",
    a: () => secretCryptoKey(1),
    b: () => secretCryptoKey(1, "AES-CBC"),
    strict: false,
    loose: false,
  },
  {
    name: "HMAC CryptoKeys that differ in hash",
    a: () => secretCryptoKey(1, { name: "HMAC", hash: "SHA-256" }, true, ["sign"]),
    b: () => secretCryptoKey(1, { name: "HMAC", hash: "SHA-512" }, true, ["sign"]),
    strict: false,
    loose: false,
  },
  {
    name: "RSA CryptoKeys that differ in hash",
    a: () => rsaPublicKey.toCryptoKey({ name: "RSA-PSS", hash: "SHA-256" }, true, ["verify"]),
    b: () => rsaPublicKey.toCryptoKey({ name: "RSA-PSS", hash: "SHA-512" }, true, ["verify"]),
    strict: false,
    loose: false,
  },
  {
    name: "CryptoKeys with the same bytes and different own properties",
    a: () => Object.assign(secretCryptoKey(1), { own: 1 }),
    b: () => Object.assign(secretCryptoKey(1), { own: 2 }),
    strict: false,
    loose: false,
  },
  {
    name: "a CryptoKey and an empty object",
    a: () => secretCryptoKey(1),
    b: () => ({}),
    strict: false,
    loose: false,
  },
  {
    name: "a KeyObject and a CryptoKey with the same bytes",
    a: () => createSecretKey(Buffer.alloc(16, 1)),
    b: () => secretCryptoKey(1),
    strict: false,
    loose: false,
  },
];

function caught(fn: () => void): (Error & { code?: string }) | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error as Error & { code?: string };
  }
}

function describeMatrix(
  suite: string,
  mode: "strict" | "loose",
  equal: (actual: unknown, expected: unknown) => void,
  notEqual: (actual: unknown, expected: unknown) => void,
) {
  describe(suite, () => {
    for (const testCase of cases) {
      const expected = testCase[mode];
      const label = `${expected ? "accepts" : "rejects"} ${testCase.name}`;
      test(label, () => {
        const error = caught(() => equal(testCase.a(), testCase.b()));
        if (expected) {
          expect(error?.message ?? null).toBeNull();
        } else {
          expect(error?.code).toBe("ERR_ASSERTION");
        }
        expect(caught(() => notEqual(testCase.a(), testCase.b())) === null).toBe(!expected);
      });
    }
  });
}

describeMatrix("assert.deepStrictEqual", "strict", assert.deepStrictEqual, assert.notDeepStrictEqual);
describeMatrix("assert.deepEqual", "loose", assert.deepEqual, assert.notDeepEqual);

describe("arrays that start with identical elements", () => {
  test.each<[string, unknown[], unknown[], boolean]>([
    ["integers", [1, 2, 3], [1, 2, 4], false],
    ["zeros", [0.5, 0], [0.5, -0], false],
    ["a hole and undefined", ["a", , 1], ["a", undefined, 1], false],
    ["a hole and NaN", [0.5, , 1], [0.5, NaN, 1], false],
    ["a hole and a zero with its bits", [, ,].fill(1, 1), [0, 0.5].fill(1, 1), false],
    ["equal objects after a hole", [1, , {}], [1, , {}], true],
    ["different objects after a hole", [1, , { a: 1 }], [1, , { a: 2 }], false],
    ["a property", [1, , 2], Object.assign([1, , 2], { a: 1 }), false],
    ["a property behind a proxy", [1], new Proxy(Object.assign([1], { a: 1 }), {}), false],
    ["integers stored as doubles", [1, 1], [0.5, 0.5].fill(1), true],
  ])("%s", (_, actual, expected, isEqual) => {
    expect([util.isDeepStrictEqual(actual, expected), util.isDeepStrictEqual(expected, actual)]).toEqual([
      isEqual,
      isEqual,
    ]);
    const comparePartially = () => assert.partialDeepStrictEqual(actual, expected);
    if (isEqual) comparePartially();
    else expect(comparePartially).toThrow(assert.AssertionError);
  });

  test("holes that inherit different values", () => {
    const [actual, expected] = [7, 8].map(inherited => Object.setPrototypeOf([1, , 2], [0, inherited]));
    expect(() => assert.partialDeepStrictEqual(actual, expected)).toThrow(assert.AssertionError);
  });
});

describe("util.isDeepStrictEqual", () => {
  for (const testCase of cases) {
    const label = `${testCase.name} is ${testCase.strict ? "" : "not "}deep-strict-equal`;
    test(label, () => {
      expect(util.isDeepStrictEqual(testCase.a(), testCase.b())).toBe(testCase.strict);
    });
  }

  test("never throws on exotic input", () => {
    expect(util.isDeepStrictEqual(undefined, undefined)).toBe(true);
    expect(util.isDeepStrictEqual(null, undefined)).toBe(false);
    expect(util.isDeepStrictEqual(Object.create(null), Object.create(null))).toBe(true);
  });

  test("reads an array's own symbol-keyed getter once per side", () => {
    const s = Symbol("k");
    let calls = 0;
    const make = () => {
      const a = [1];
      Object.defineProperty(a, s, { enumerable: true, get: () => (calls++, 42) });
      return a;
    };
    expect(util.isDeepStrictEqual(make(), make())).toBe(true);
    expect(calls).toBe(2);
  });

  // The third argument was added in Node v26.
  describe("skipPrototype", () => {
    class Foo {
      declare value: unknown;
      constructor(value) {
        this.value = value;
      }
    }
    class Bar {
      declare value: unknown;
      constructor(value) {
        this.value = value;
      }
    }

    test("ignores differing constructors when set", () => {
      expect(util.isDeepStrictEqual(new Foo(42), new Bar(42))).toBe(false);
      expect(util.isDeepStrictEqual(new Foo(42), new Bar(42), true as any)).toBe(true);
    });

    test("still compares values", () => {
      expect(util.isDeepStrictEqual(new Foo(42), new Bar(99), true as any)).toBe(false);
    });

    test.each([
      ["object property", () => ({ inner: new Foo(1) }), () => ({ inner: new Bar(1) })],
      ["array element", () => [new Foo(1)], () => [new Bar(1)]],
      ["Map value", () => new Map([["k", new Foo(1)]]), () => new Map([["k", new Bar(1)]])],
      ["Set element", () => new Set([new Foo(1)]), () => new Set([new Bar(1)])],
      ["Error cause", () => new Error("e", { cause: new Foo(1) }), () => new Error("e", { cause: new Bar(1) })],
    ])("propagates through %s", (_name, makeA, makeB) => {
      expect(util.isDeepStrictEqual(makeA(), makeB())).toBe(false);
      expect(util.isDeepStrictEqual(makeA(), makeB(), true as any)).toBe(true);
    });

    test("still compares Object.prototype.toString tags", () => {
      expect(util.isDeepStrictEqual(argumentsObject(1), { 0: 1 }, true as any)).toBe(false);
      expect(util.isDeepStrictEqual(argumentsObject(1), argumentsObject(1), true as any)).toBe(true);
      expect(util.isDeepStrictEqual(Object.create({ [Symbol.toStringTag]: "X" }), {}, true as any)).toBe(false);
    });

    test("ignores the boxed-primitive subclass distinction", () => {
      class S extends String {}
      expect(util.isDeepStrictEqual(new String("a"), new S("a"))).toBe(false);
      expect(util.isDeepStrictEqual(new String("a"), new S("a"), true as any)).toBe(true);
    });

    test("does not leak into assert.deepStrictEqual", () => {
      expect(() => assert.deepStrictEqual(new Foo(42), new Bar(42))).toThrow();
    });
  });
});

test("a Symbol.toStringTag getter that replaces the one of typed arrays runs", () => {
  class Tagged extends Uint8Array {
    get [Symbol.toStringTag](): never {
      throw new Error("from the getter");
    }
  }
  expect(() => assert.deepEqual(new Tagged(1), new Tagged(1))).toThrow("from the getter");
  expect(() => assert.deepStrictEqual(new Tagged(1), new Tagged(1))).toThrow("from the getter");
});

test("views are compared by their type, not by a custom Symbol.toStringTag", () => {
  const tagged = (view: object) => Object.defineProperty(view, Symbol.toStringTag, { value: "Tagged" });
  for (const compare of [assert.deepEqual, assert.deepStrictEqual] as ((a: object, b: object) => void)[]) {
    compare(tagged(Uint8Array.of(1)), Uint8Array.of(1));
    compare(new DataView(new ArrayBuffer(1)), tagged(new DataView(new ArrayBuffer(1))));
    expect(() => compare(tagged(Uint8Array.of(1)), Uint8Array.of(2))).toThrow(assert.AssertionError);
    expect(() => compare(tagged(Uint8Array.of(1)), tagged(Int8Array.of(1)))).toThrow(assert.AssertionError);
    for (const prototype of [null, tagged({})]) {
      expect(() => compare(Uint8Array.of(1), Object.setPrototypeOf(Uint8Array.of(1), prototype))).toThrow(
        assert.AssertionError,
      );
    }
  }
});

describe("detached ArrayBuffer", () => {
  function detached() {
    const buf = new ArrayBuffer(4);
    buf.transfer();
    return buf;
  }

  const table: Array<[string, Thunk, Thunk]> = [
    ["two distinct detached ArrayBuffers", detached, detached],
    ["a detached ArrayBuffer and a zero-length ArrayBuffer", detached, () => new ArrayBuffer(0)],
    ["a zero-length ArrayBuffer and a detached ArrayBuffer", () => new ArrayBuffer(0), detached],
    ["nested detached ArrayBuffers", () => ({ x: detached() }), () => ({ x: detached() })],
  ];

  for (const [label, a, b] of table) {
    test(`throws TypeError on ${label}`, () => {
      expect(() => assert.deepStrictEqual(a(), b())).toThrow(TypeError);
      expect(() => assert.deepEqual(a(), b())).toThrow(TypeError);
      expect(() => assert.notDeepStrictEqual(a(), b())).toThrow(TypeError);
      expect(() => assert.notDeepEqual(a(), b())).toThrow(TypeError);
      expect(() => util.isDeepStrictEqual(a(), b())).toThrow(TypeError);
    });
  }

  test("deepStrictEqual throws Node's DataView TypeError on a detached view", () => {
    const detachedView = () => {
      const ab = new ArrayBuffer(4);
      const dv = new DataView(ab);
      structuredClone(ab, { transfer: [ab] });
      return dv;
    };
    const error = caught(() => assert.deepStrictEqual(detachedView(), new DataView(new ArrayBuffer(0))));
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.message).toBe(
      "Cannot perform get DataView.prototype.byteLength on a detached or out-of-bounds ArrayBuffer",
    );
    expect(() => util.isDeepStrictEqual(detachedView(), new DataView(new ArrayBuffer(0)))).toThrow(TypeError);
    // Bun.deepEquals keeps its own-properties DataView surface: no throw.
    expect(Bun.deepEquals(detachedView(), new DataView(new ArrayBuffer(0)), true)).toBe(true);
  });

  test("assert.partialDeepStrictEqual throws TypeError on a detached ArrayBuffer", () => {
    expect(() => assert.partialDeepStrictEqual(detached(), new ArrayBuffer(0))).toThrow(TypeError);
  });

  test("assert.partialDeepStrictEqual checks own properties on a KeyObject after equals()", () => {
    const crypto = require("node:crypto");
    const key = crypto.createSecretKey(Buffer.from("secret"));
    const key2 = crypto.createSecretKey(Buffer.from("secret"));
    Object.assign(key2, { x: 1 });
    // expected has {x:1} that actual lacks: node throws ERR_ASSERTION.
    expect(() => assert.partialDeepStrictEqual(key, key2)).toThrow(assert.AssertionError);
    // subset direction: extra own prop on actual is fine.
    expect(() =>
      assert.partialDeepStrictEqual(Object.assign(key, { x: 1 }), crypto.createSecretKey(Buffer.from("secret"))),
    ).not.toThrow();
  });

  test("assert.partialDeepStrictEqual compares CryptoKeys by what they hold, then by own properties", () => {
    const partial = (actual: unknown, expected: unknown) => {
      const error = caught(() => assert.partialDeepStrictEqual(actual, expected));
      return error ? error.code : "equal";
    };
    expect({
      same: partial(secretCryptoKey(1), secretCryptoKey(1)),
      otherBytes: partial(secretCryptoKey(1), secretCryptoKey(2)),
      nestedOtherBytes: partial({ key: secretCryptoKey(1) }, { key: secretCryptoKey(2) }),
      otherExtractable: partial(secretCryptoKey(1), secretCryptoKey(1, "AES-GCM", false)),
      // Unlike arrays, usages are not compared as a subset.
      fewerUsages: partial(secretCryptoKey(1, "AES-GCM", true, ["encrypt", "decrypt"]), secretCryptoKey(1)),
      extraOwnPropertyOnActual: partial(Object.assign(secretCryptoKey(1), { own: 1 }), secretCryptoKey(1)),
      extraOwnPropertyOnExpected: partial(secretCryptoKey(1), Object.assign(secretCryptoKey(1), { own: 1 })),
    }).toEqual({
      same: "equal",
      otherBytes: "ERR_ASSERTION",
      nestedOtherBytes: "ERR_ASSERTION",
      otherExtractable: "ERR_ASSERTION",
      fewerUsages: "ERR_ASSERTION",
      extraOwnPropertyOnActual: "equal",
      extraOwnPropertyOnExpected: "ERR_ASSERTION",
    });
  });

  test("error matches Node's message", () => {
    const error = caught(() => assert.deepStrictEqual(detached(), new ArrayBuffer(0)));
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.message).toBe("Cannot perform Construct on a detached ArrayBuffer");
  });

  test("reference-identical detached ArrayBuffer short-circuits as equal", () => {
    const buf = detached();
    expect(() => assert.deepStrictEqual(buf, buf)).not.toThrow();
    expect(util.isDeepStrictEqual(buf, buf)).toBe(true);
  });

  test("detached ArrayBuffer vs non-zero-length ArrayBuffer is an ordinary mismatch", () => {
    const error = caught(() => assert.deepStrictEqual(detached(), new ArrayBuffer(4)));
    expect(error?.code).toBe("ERR_ASSERTION");
  });

  // Node v26 passes typed-array views directly to Buffer.compare (no re-wrap over
  // .buffer), so a detached view compares as zero-length. Node v22 and earlier threw.
  test("a detached typed-array view is comparable as zero-length", () => {
    function detachedView() {
      const buf = new ArrayBuffer(4);
      const view = new Uint8Array(buf);
      buf.transfer();
      return view;
    }
    expect(() => assert.deepStrictEqual(detachedView(), detachedView())).not.toThrow();
    expect(() => assert.deepStrictEqual(detachedView(), new Uint8Array(0))).not.toThrow();
  });

  test.each([Uint8Array, Float64Array])("partialDeepStrictEqual takes a detached %p as zero-length", View => {
    function detachedView() {
      const view = new View(1);
      view.buffer.transfer();
      return view;
    }
    assert.partialDeepStrictEqual(detachedView(), detachedView());
    assert.partialDeepStrictEqual(detachedView(), new View(0));
    assert.partialDeepStrictEqual(new View(0), detachedView());
    for (const expected of [new View(1), new Int8Array(0), withExtraProperty(new View(0))]) {
      assert.throws(() => assert.partialDeepStrictEqual(detachedView(), expected), { code: "ERR_ASSERTION" });
    }
    assert.throws(() => assert.partialDeepStrictEqual(new View(1), detachedView()), {
      name: "TypeError",
      message: "Cannot perform Construct on a detached ArrayBuffer",
    });
  });

  test.each([
    ["partialDeepStrictEqual", "transfer"],
    ["partialDeepStrictEqual", "resize"],
    ["deepStrictEqual", "resize"],
  ] as const)("%s throws Node's DataView TypeError after %s()", (compare, shrink) => {
    const buffer = new ArrayBuffer(16, { maxByteLength: 16 });
    const view = new DataView(buffer, 8, 1);
    buffer[shrink](4);
    const error = {
      name: "TypeError",
      message: "Cannot perform get DataView.prototype.byteLength on a detached or out-of-bounds ArrayBuffer",
    };
    for (const length of [0, 8]) {
      const other = new DataView(new ArrayBuffer(length));
      assert.throws(() => assert[compare](view, other), error);
      assert.throws(() => assert[compare](other, view), error);
    }
  });
});

describe("AssertionError", () => {
  test("deepStrictEqual reports actual, expected and operator", () => {
    const error = caught(() => assert.deepStrictEqual({ a: 1 }, { a: 2 })) as any;
    expect(error).not.toBeNull();
    expect(error.name).toBe("AssertionError");
    expect(error.code).toBe("ERR_ASSERTION");
    expect(error.operator).toBe("deepStrictEqual");
    expect(error.actual).toEqual({ a: 1 });
    expect(error.expected).toEqual({ a: 2 });
    expect(error.generatedMessage).toBe(true);
  });

  test("notDeepStrictEqual reports its own operator", () => {
    const error = caught(() => assert.notDeepStrictEqual({ a: 1 }, { a: 1 })) as any;
    expect(error.operator).toBe("notDeepStrictEqual");
    expect(error.code).toBe("ERR_ASSERTION");
  });

  test("a string message is used instead of generating one", () => {
    const error = caught(() => assert.deepStrictEqual(1, 2, "nope")) as any;
    expect(error.message.startsWith("nope")).toBe(true);
    expect(error.generatedMessage).toBe(false);
  });

  test("an Error message is thrown as-is", () => {
    const custom = new RangeError("custom");
    const error = caught(() => assert.deepStrictEqual(1, 2, custom));
    expect(error).toBe(custom);
  });
});

describe.each(["deepStrictEqual", "deepEqual", "partialDeepStrictEqual"] as const)("%s", method => {
  function isEqual(actual: unknown, expected: unknown) {
    const unequal = new Error();
    try {
      assert[method](actual, expected, unequal);
      return true;
    } catch (error) {
      if (error !== unequal) throw error;
      return false;
    }
  }

  test("a cycle that closes at another place", () => {
    function tree(pickParent: (root: object, kid: object) => object) {
      const root: any = { name: "root", kids: [{ name: "kid" }] };
      root.kids[0].parent = pickParent(root, root.kids[0]);
      return root;
    }
    const toRoot = (root: object) => root;
    const toKid = (_: object, kid: object) => kid;
    expect([
      isEqual(tree(toRoot), tree(toRoot)),
      isEqual(tree(toKid), tree(toKid)),
      isEqual(tree(toRoot), tree(toKid)),
      isEqual(tree(toKid), tree(toRoot)),
    ]).toEqual([true, true, method === "partialDeepStrictEqual", method === "partialDeepStrictEqual"]);
  });
});

test.each(["deepStrictEqual", "deepEqual"] as const)("%s compares the items that are not enumerable", method => {
  const hide = (array: unknown[], index: number, value: unknown) =>
    Object.defineProperty(array, index, { value, enumerable: false });
  const behindGetter = (value: unknown) => hide(Object.defineProperty([0, 0], 0, { get: () => 1 }), 1, value);
  const inProxy = (value: unknown) => new Proxy(hide([0], 0, value), {});
  assert[method](behindGetter(1), behindGetter(1));
  assert[method](inProxy(1), inProxy(1));
  expect(() => assert[method](behindGetter(1), behindGetter(2))).toThrow(assert.AssertionError);
  expect(() => assert[method](inProxy(1), inProxy(2))).toThrow(assert.AssertionError);
  expect(() => assert[method]([, ,], hide([, ,], 0, 1))).toThrow(assert.AssertionError);
});

test("partialDeepStrictEqual pairs the entries that are in the same order", () => {
  assert.partialDeepStrictEqual(new Set([{}, [], [1]]), new Set([[], [1]]));
  assert.partialDeepStrictEqual(new Map([{}, [], [1]].map(key => [key, 0])), new Map([[], [1]].map(key => [key, 0])));
});

test("partialDeepStrictEqual accepts a cycle when both sides come back", () => {
  function pair(pickBackReference: (first: object, second: object) => object) {
    const first: any = { name: "a" };
    const second: any = { name: "a", next: first };
    first.next = second;
    second.back = pickBackReference(first, second);
    first.back = first;
    return first;
  }
  assert.partialDeepStrictEqual(
    pair(first => first),
    pair((_, second) => second),
  );

  const loop: any = {};
  loop.a = loop.b = loop;
  expect(() => assert.partialDeepStrictEqual(loop, { a: { b: { a: {} } } })).toThrow(assert.AssertionError);
});

test("partialDeepStrictEqual gives an entry the first one that contains it", () => {
  const actual = () => [{ a: 1 }, { a: 1, b: 2 }, { c: 1 }];
  const expected = () => [{ c: 1 }, { a: 1 }, { a: 1, b: 2 }];
  assert.partialDeepStrictEqual(new Set(actual()), new Set(expected()));
  assert.partialDeepStrictEqual(new Map(actual().map(key => [key, 0])), new Map(expected().map(key => [key, 0])));
});

test("deepEqual stops at a Map key that nothing can match", () => {
  let reads = 0;
  const map = (key: string) =>
    new Map<string, unknown>([
      [key, 1],
      [
        "last",
        {
          get x() {
            return ++reads;
          },
        },
      ],
    ]);
  assert.notDeepEqual(map("a"), map("b"));
  expect(reads).toBe(0);
});

test("deepEqual matches a string key with a number or a function", () => {
  for (const [text, other] of [
    ["0x1", 1],
    ["", false],
    ["a", Object.assign(() => {}, { toString: () => "a" })],
  ]) {
    assert.deepEqual(
      new Map([
        [text, 1],
        ["z", 1],
      ]),
      new Map([
        ["z", 1],
        [other, 1],
      ]),
    );
    assert.deepEqual(new Set([text, "z"]), new Set(["z", other]));
  }
});

describe("maps whose keys start in the same order", () => {
  const mapOf = (object: object) => new Map<string, unknown>(JSON.parse(JSON.stringify(Object.entries(object))));

  test("are compared by key", () => {
    const first = mapOf({ one: 1, two: 2, six: 6 });
    expect(util.isDeepStrictEqual(first, mapOf({ one: 1, two: 2, six: 6 }))).toBe(true);
    expect(util.isDeepStrictEqual(first, mapOf({ one: 1, six: 6, two: 2 }))).toBe(true);
    expect(util.isDeepStrictEqual(first, mapOf({ one: 1, six: 2, two: 6 }))).toBe(false);
    expect(util.isDeepStrictEqual(first, mapOf({ one: 1, two: 2, ten: 6 }))).toBe(false);
  });

  test.each<[string, (map: Map<string, unknown>) => void]>([
    ["nothing else", () => {}],
    ["delete()", map => map.delete("two")],
    ["clear()", map => map.clear()],
    [
      "growing",
      map => {
        for (let i = 0; i < 100; i++) map.set(`${i}`, i);
        for (let i = 0; i < 100; i++) map.delete(`${i}`);
      },
    ],
  ])("see a value that a getter sets after %s", (_, change) => {
    for (const value of [2, 3]) {
      const second = mapOf({ one: {}, two: 5 - value });
      second.set("one", {
        get a() {
          change(second);
          second.set("two", value);
          return 1;
        },
      });
      expect(util.isDeepStrictEqual(mapOf({ one: { a: 1 }, two: 2 }), second)).toBe(value === 2);
    }
  });
});
