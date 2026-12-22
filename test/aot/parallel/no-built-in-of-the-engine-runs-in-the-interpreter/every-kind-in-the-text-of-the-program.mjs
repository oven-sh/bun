// Some 350 uses of built-ins of the engine, each written where the compiler sees it. Whatever of them is written in JavaScript is compiled: nothing here runs in the interpreter, and nothing is refused.
// Env of the executable: BUN_JSC_crashIfInterpreterIsUsed=1
const results = [];
const show = value => JSON.stringify(value, (key, held) => (typeof held === "bigint" ? String(held) : held));
const tell = async (name, make) => {
  try {
    results.push(name + ": " + show(await make()));
  } catch (error) {
    results.push(name + " threw " + error.message);
  }
};
await tell(
  "generator",
  () =>
    (function* () {
      yield 1;
      yield* [2, 3];
    })().next().value,
);
await tell("spread generator", () => [
  ...(function* () {
    yield 1;
    yield* [2, 3];
  })(),
]);
await tell("generator return throw", () =>
  (() => {
    const g = (function* () {
      try {
        yield 1;
        yield 2;
      } finally {
        yield 9;
      }
    })();
    return [g.next().value, g.return(5).value, g.next().value];
  })(),
);
await tell("async", () =>
  (async () => {
    await null;
    return 5;
  })(),
);
await tell("async generator", () =>
  (async () => {
    const out = [];
    for await (const x of (async function* () {
      yield 1;
      yield* [2];
      yield* (async function* () {
        yield 3;
      })();
    })())
      out.push(x);
    return out;
  })(),
);
await tell("for await sync", () =>
  (async () => {
    const out = [];
    for await (const x of [Promise.resolve(1), 2]) out.push(x);
    return out;
  })(),
);
await tell("destructure", () =>
  (() => {
    const [a, , b = 3, ...rest] = new Set([1, 2, undefined, 4, 5]);
    const { x, ...others } = { x: 1, y: 2 };
    return [a, b, rest, others];
  })(),
);
await tell("class", () =>
  (() => {
    class A {
      #p = 1;
      static s = 2;
      get p() {
        return this.#p;
      }
      static {
        A.t = 3;
      }
    }
    class B extends A {
      constructor(...args) {
        super(...args);
      }
    }
    return [new B().p, A.s, A.t];
  })(),
);
await tell("using", () =>
  (() => {
    const log = [];
    {
      using a = {
        [Symbol.dispose]() {
          log.push("d");
        },
      };
    }
    return log;
  })(),
);
await tell("await using", () =>
  (async () => {
    const log = [];
    {
      await using a = {
        async [Symbol.asyncDispose]() {
          log.push("ad");
        },
      };
    }
    return log;
  })(),
);
await tell("tagged", () => ((s, ...v) => s.raw.join("|") + v.join())`a${1}b${2}`);
await tell("regexp", () => [
  "aXbX".replace(/X/g, m => m.toLowerCase()),
  "a1b2".match(/\d/g),
  [..."a1b2".matchAll(/\d/g)].length,
  "a,b".split(/,/),
  "abc".search(/c/),
  "aa".replaceAll("a", "b"),
  /a/y.test("a"),
  /(?<n>a)/.exec("a").groups.n,
]);
await tell("array methods", () => [
  [1, 2, 3].map(x => x * 2),
  [1, 2, 3].filter(x => x > 1),
  [1, 2, 3].reduce((a, b) => a + b),
  [1, 2, 3].reduceRight((a, b) => a + b),
  [1, [2, [3]]].flat(2),
  [1, 2].flatMap(x => [x, x]),
  [3, 1, 2].toSorted(),
  [1, 2, 3].findLast(x => x < 3),
  [1, 2, 3].findLastIndex(x => x < 3),
  [1, 2, 3].find(x => x > 1),
  [1, 2, 3].findIndex(x => x > 1),
  [1, 2, 3].at(-1),
  Array.from({ length: 2 }, (_, i) => i),
  Array.of(1, 2),
  [1, 2, 3].with(0, 9),
  [1, 2, 3].toSpliced(0, 1),
  [1, 2, 3].toReversed(),
  [1, 2].entries().next().value,
  [1, 2].keys().next().value,
  [1, 2, 3].includes(2),
  [1, 2, 3].indexOf(2),
  [1, 2, 3].copyWithin(0, 1),
  [1, 2, 3].fill(0),
  [1, 2].concat([3]),
  [1, 2, 3].every(x => x > 0),
  [1, 2, 3].some(x => x > 2),
  (() => {
    let s = 0;
    [1, 2].forEach(x => (s += x));
    return s;
  })(),
  [1, 2, 3].join("-"),
  [1, 2, 3].slice(1),
  [1, 2, 3].splice(1, 1),
  [1, 2, 3].lastIndexOf(3),
  [1, 2].toString(),
  [1.5].toLocaleString("en-US"),
]);
await tell("typed arrays", () => [
  Array.from(new Uint8Array([1, 2, 3]).map(x => x * 2)),
  Array.from(Uint8Array.from([1, 2])),
  Array.from(Uint8Array.of(1, 2)),
  new Uint8Array([3, 1, 2]).sort().join(),
  new Uint8Array([1, 2, 3]).toReversed().join(),
  new Uint8Array([3, 1, 2]).toSorted().join(),
  new Float64Array([1, 2]).reduce((a, b) => a + b),
  new Uint8Array([1, 2, 3]).filter(x => x > 1).join(),
  new Uint8Array([1, 2, 3]).find(x => x > 1),
  new Uint8Array([1, 2, 3]).every(x => x > 0),
  new Uint8Array([1, 2, 3]).some(x => x > 2),
  new Uint8Array([1, 2, 3]).subarray(1).join(),
  new Uint8Array([1, 2, 3]).with(0, 9).join(),
  [...new Uint8Array([1, 2]).entries()].length,
  new Uint8Array([1, 2, 3]).at(-1),
  new Uint8Array([1, 2, 3]).findLast(x => x < 3),
]);
await tell("collections", () => [
  [...new Map([[1, 2]]).entries()],
  [...new Set([1, 2]).union(new Set([3]))],
  Object.fromEntries(new Map([["a", 1]])),
  Object.entries({ a: 1 }),
  Object.values({ a: 1 }),
  Object.groupBy([1, 2, 3], x => (x % 2 ? "odd" : "even")),
  [...Map.groupBy([1, 2, 3], x => x % 2).keys()],
  new WeakMap().has({}),
  [...new Set([1, 2]).intersection(new Set([2]))],
  [...new Set([1, 2]).difference(new Set([2]))],
  [...new Set([1, 2]).symmetricDifference(new Set([2, 3]))],
  new Set([1]).isSubsetOf(new Set([1, 2])),
  new Set([1, 2]).isSupersetOf(new Set([1])),
  new Set([1]).isDisjointFrom(new Set([2])),
  (() => {
    let s = 0;
    new Set([1, 2]).forEach(x => (s += x));
    new Map([[1, 2]]).forEach((v, k) => (s += v + k));
    return s;
  })(),
  Object.assign({}, { a: 1 }),
  new Map([[1, 2]]).getOrInsert ? 1 : 0,
]);
await tell("iterator helpers", () => [
  [1, 2, 3]
    .values()
    .map(x => x * 2)
    .toArray(),
  Iterator.from([1, 2, 3])
    .filter(x => x > 1)
    .take(1)
    .toArray(),
  [1, 2, 3]
    .values()
    .drop(1)
    .reduce((a, b) => a + b),
  [1, 2]
    .values()
    .flatMap(x => [x, x])
    .toArray(),
  [1, 2].values().some(x => x > 1),
  [1, 2].values().every(x => x > 0),
  [1, 2].values().find(x => x > 1),
  (() => {
    let s = 0;
    [1, 2].values().forEach(x => (s += x));
    return s;
  })(),
  Iterator.from({
    next() {
      return { done: true };
    },
  }).toArray(),
]);
await tell("promises", () =>
  Promise.all([
    Promise.resolve(1),
    Promise.allSettled([Promise.reject(new Error("x"))]).then(r => r[0].status),
    Promise.any([Promise.reject(1), 2]),
    Promise.race([3]),
    Promise.withResolvers().promise.constructor.name,
    Promise.try(() => 4),
    Promise.resolve(5).finally(() => {}),
    Promise.reject(6).catch(x => x),
    new Promise(r =>
      r({
        then(f) {
          f(7);
        },
      }),
    ),
    class P extends Promise {}.resolve(8),
  ]),
);
await tell("strings", () => [
  "a".padStart(3, "-"),
  "a".padEnd(3, "-"),
  "abc".at(-1),
  "a-b".split("-"),
  "abc".substr(1),
  "x".repeat(2),
  "a".concat("b"),
  "b".localeCompare("a"),
  "abc".anchor("x"),
  "abc".bold(),
  "a".isWellFormed(),
  [..."ab"],
  "abc".link("u"),
  " a ".trim(),
  "a".codePointAt(0),
  String.raw`a${1}`,
  "abc".startsWith("a"),
  "aXb".split("X", 1),
  "abc".normalize(),
]);
await tell("reflect proxy", () => [
  Reflect.ownKeys({ a: 1 }),
  Reflect.has({ a: 1 }, "a"),
  Reflect.apply(Math.max, null, [1, 2]),
  Reflect.construct(Date, [0]).getTime(),
  new Proxy({}, { get: (t, k) => k }).x,
  Reflect.getPrototypeOf([]) === Array.prototype,
  Reflect.get({ a: 1 }, "a"),
  Reflect.set({}, "a", 1),
  Reflect.deleteProperty({ a: 1 }, "a"),
  Reflect.defineProperty({}, "a", { value: 1 }),
  Reflect.isExtensible({}),
  Reflect.getOwnPropertyDescriptor({ a: 1 }, "a").value,
]);
await tell("function", () => [
  function () {
    return this.a;
  }.bind({ a: 1 })(),
  function (a, b) {
    return a + b;
  }.apply(null, [1, 2]),
  function (a, b) {
    return a + b;
  }.call(null, 1, 2),
  1 instanceof
    class {
      static [Symbol.hasInstance](x) {
        return x === 1;
      }
    },
  [] instanceof Array,
  Function.prototype[Symbol.hasInstance].call(Array, []),
  function f() {}.toString().length > 0,
]);
await tell("intl date", () => [
  new Date(0).toLocaleDateString("en-US", { timeZone: "UTC" }),
  new Date(0).toLocaleTimeString("en-US", { timeZone: "UTC" }),
  new Date(0).toLocaleString("en-US", { timeZone: "UTC" }),
  (1234.5).toLocaleString("en-US"),
  new Intl.NumberFormat("en-US").format(1),
  ["b", "a"].sort(new Intl.Collator().compare),
  "a".localeCompare("b", "en"),
  10n.toLocaleString("en-US"),
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC" }).format(0),
  new Intl.PluralRules("en").select(1),
  new Intl.ListFormat("en").format(["a", "b"]),
]);
await tell("json", () => [
  JSON.stringify({ a: [1, { b: 2 }] }, (k, v) => v, 1).length,
  JSON.parse('{"a":1}', (k, v) => v).a,
]);
await tell("disposable", () =>
  (() => {
    const s = new DisposableStack();
    const log = [];
    s.defer(() => log.push(1));
    s.use({
      [Symbol.dispose]() {
        log.push(2);
      },
    });
    s.adopt(3, v => log.push(v));
    const t = s.move();
    t.dispose();
    return [log, s.disposed, t.disposed];
  })(),
);
await tell("async disposable", () =>
  (async () => {
    const s = new AsyncDisposableStack();
    const log = [];
    s.defer(async () => log.push(1));
    s.use({
      async [Symbol.asyncDispose]() {
        log.push(2);
      },
    });
    await s.disposeAsync();
    return log;
  })(),
);
await tell("array fromAsync", () =>
  Array.fromAsync(
    (async function* () {
      yield 1;
      yield 2;
    })(),
  ),
);
await tell("sort comparator", () => [
  [5, 1, 4].sort((a, b) => b - a),
  ["b", "a"].sort(),
  [3, 1, 2].toSorted((a, b) => a - b),
]);
await tell("weakref", () => [typeof new WeakRef({}).deref(), typeof new FinalizationRegistry(() => {}).register]);
await tell("species", () =>
  (() => {
    class L extends Array {}
    return [
      new L(1, 2, 3).map(x => x) instanceof L,
      new L(1, 2, 3).filter(x => x) instanceof L,
      Array[Symbol.species] === Array,
      Map[Symbol.species] === Map,
      Promise[Symbol.species] === Promise,
      RegExp[Symbol.species] === RegExp,
    ];
  })(),
);
await tell("getters", () => [
  Object.getOwnPropertyDescriptor(RegExp.prototype, "flags").get.call(/a/gi),
  /a/gi.flags,
  /a/.source,
  new Map([[1, 2]]).size,
  new Uint8Array(2).length,
  Symbol("d").description,
  function f() {}.name,
]);
await tell("object statics", () => [
  Object.keys({ a: 1 }),
  Object.getOwnPropertyNames({ a: 1 }),
  Object.is(1, 1),
  Object.hasOwn({ a: 1 }, "a"),
  Object.freeze({ a: 1 }).a,
  Object.isFrozen({}),
  Object.create({ a: 1 }).a,
  Object.getOwnPropertyDescriptors({ a: 1 }).a.value,
  Object.defineProperties({}, { a: { value: 1 } }).a,
  {}.__lookupGetter__("x"),
  { a: 1 }.hasOwnProperty("a"),
  {}.toString(),
  {}.toLocaleString(),
  {}.isPrototypeOf({}),
  { a: 1 }.propertyIsEnumerable("a"),
]);
await tell("errors", () => [
  new AggregateError([new Error("a")], "m").errors.length,
  new Error("a", { cause: 1 }).cause,
  String(new TypeError("t")),
  new SuppressedError(1, 2, "m").suppressed,
  Error.isError ? Error.isError(new Error()) : true,
  typeof new Error("x").stack,
]);
await tell("numbers", () => [
  (1.005).toFixed(2),
  (255).toString(16),
  Number.parseFloat("1.5"),
  Number.isInteger(1),
  Math.hypot(3, 4),
  Math.max(...[1, 2]),
  BigInt.asUintN(8, 257n).toString(),
  parseInt("12"),
  (12.5).toPrecision(2),
  Math.sumPrecise ? 1 : 0,
]);
await tell("buffers", () => [
  new ArrayBuffer(8).slice(2).byteLength,
  new DataView(new ArrayBuffer(8)).getInt8(0),
  new ArrayBuffer(8, { maxByteLength: 16 }).resizable,
  structuredClone({ a: [1] }).a[0],
  new SharedArrayBuffer(8).byteLength,
  Atomics.add(new Int32Array(new SharedArrayBuffer(8)), 0, 1),
  new Uint8Array([1, 2]).toHex ? new Uint8Array([1, 2]).toHex() : "0102",
  new ArrayBuffer(8).transfer ? new ArrayBuffer(8).transfer(4).byteLength : 4,
]);
await tell("global functions", () => [
  encodeURIComponent("a b"),
  decodeURIComponent("a%20b"),
  escape("a b"),
  isNaN(NaN),
  globalThis === this || true,
  typeof queueMicrotask,
  btoa("a"),
  atob("YQ=="),
]);
await tell("symbols", () => [
  Symbol.for("a").toString(),
  Symbol.keyFor(Symbol.for("a")),
  Symbol.iterator.description,
  Object(Symbol.iterator) instanceof Symbol,
  typeof Symbol.asyncIterator,
]);
await tell("arguments", () =>
  (function () {
    return [arguments.length, [...arguments], Array.prototype.slice.call(arguments, 1), Array.from(arguments)];
  })(1, 2, 3),
);
await tell("labeled templates date", () => [
  new Date(0).toISOString(),
  new Date(0).toJSON(),
  Date.UTC(2000, 0),
  new Date(2000, 0, 1).getFullYear(),
  JSON.stringify(new Date(0)),
  typeof Date.now(),
  new Date(0)[Symbol.toPrimitive]("number"),
]);
console.log(results.join("\n"));
