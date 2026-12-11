// Writes programs in which three threads race random operations on the same objects. Whatever the operations return or throw is
// fine. A crash, a hang, a garbage number or a lost write is a bug. It is JSTests/threads/resources/race-fuzzer.js of WebKit without
// eval: each round has its own helpers and one type of values, so that the compiler specializes it.
//
//   bun race-generator.mjs <kind,kind | all> <seed>... > races.js && bun compile races.js --outfile races && ./races [iterations]
//
// In the texts x is the object that the threads race on and y is the one before it. V() is a value, U(v) uses one, P() is a primitive,
// S() a string, K() and Q() are keys, I() is an index, N(n) a number below n and F a callback. $K is chosen once.
// A line that starts with + leaves alone what the threads store under their own keys and indices, which each one checks.

const lines = ([text]) =>
  text
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);

const onProperties = lines`
  + x.$K
  + x[K()]
  + x.$K = V()
  + x[K()] = V()
  + x.$K ??= V()
  { x.other = y; y.other = x; }
  + x.$K++
  + x.$K()
  + x["p" + N(200)] = V()
  + { for (let i = 0; i < 140; ++i) x["p" + i] = i; }
  + { for (let i = 0; i < 20; ++i) delete x["p" + N(140)]; }
  + { x.a = 1; x.b = V(); x.c = 2.5; x.d = V(); x.e = 5; x.f = 6; x.g = V(); x.h = 8; }
  + [x.a, x.b, x.c, x.d, x.e, x.f, x.g, x.h]
  + delete x.$K
  + delete x[K()]
  + "$K" in x
  + K() in x
  + Object.hasOwn(x, K())
  + Object.prototype.hasOwnProperty.call(x, K())
  + Object.prototype.propertyIsEnumerable.call(x, K())
  + Object.prototype.toString.call(x)
  + Object.prototype.__lookupGetter__.call(x, K())
  + Object.prototype.__defineGetter__.call(x, K(), F)
  + Object.defineProperty(x, K(), { get: F, set: F, configurable: true, enumerable: true })
  + Object.defineProperty(x, "$K", { get: F, configurable: true })
  + Object.defineProperty(x, "$K", { value: V(), writable: true, configurable: true, enumerable: true })
  + Object.defineProperty(x, K(), { value: V(), writable: !N(2), configurable: !!N(8), enumerable: !N(2) })
  + Object.defineProperties({ }, x)
  + Object.defineProperty({ }, "a", x)
  + Object.getOwnPropertyDescriptor(x, K())
  + Object.getOwnPropertyDescriptors(x)
  + Object.keys(x)
  + Object.values(x)
  + Object.entries(x)
  + Object.getOwnPropertyNames(x)
  + Object.getOwnPropertySymbols(x)
  + Reflect.ownKeys(x)
  + Reflect.get(x, K(), y)
  + Reflect.set({ }, K(), V(), x)
  + Object.assign({ }, x)
  + Object.assign({ }, x, y)
  + Object.assign(x, { a: V(), e: V(), h: V() })
  Object.assign(x, y)
  Object.assign(y, x)
  + ({ ...x })
  + ({ z: 1, ...x, ...y })
  + { const { a, b, ...rest } = x; return rest; }
  + { const all = []; for (const key in x) all.push(x[key], key in x, x.hasOwnProperty(key)); return all; }
  { for (const key in x) x[key] = V(); }
  + { for (const key in Object.create(x)) F(); }
  + JSON.stringify(x)
  + JSON.stringify([x, y], null, 1)
  + JSON.stringify(x, (key, value) => (F(), value))
  + Object.isFrozen(x) || Object.isSealed(x) || Object.isExtensible(x)
  N(4) || Object.freeze(x)
  N(4) || Object.seal(x)
  N(4) || Object.preventExtensions(x)
  + Object.getPrototypeOf(x)
  Object.setPrototypeOf(x, y)
  Object.setPrototypeOf(y, x)
  + Object.setPrototypeOf(x, Object.create(Object.getPrototypeOf(x)))
  + { const child = Object.create(x); let value; for (let i = 0; i < 6; ++i) value = child.$K; return value; }
  + { for (let i = 0; i < 3; ++i) Object.create(x).$K = V(); }
  + ({ __proto__: x, f() { super.$K = 1; return super.$K; } }).f()
  + new Stamp(x)
  + Stamp.use(x, V())
  + x + ""
  + +x
  + x == y
  + y instanceof x
  + new Proxy(x, { })[K()] = V()
  + Object.keys(new Proxy(y, x))
  + Atomics.add(x, "$K", 1)
  + Atomics.compareExchange(x, "$K", x.$K, V())
  + Atomics.load(x, K())
  + new WeakRef(x).deref()
  + { Promise.resolve(x); }
  N(8) || Thread.restrict(x)`;

const onElements = lines`
  + x[I()]
  + x.length
  + { const all = []; for (let i = 0; i < 40; ++i) all[i] = x[i]; return all; }
  + x[8 + I()] = V()
  + x[8 + I()] = N(9)
  + x[8 + I()] = 1.5
  { for (let i = 0; i < 40; ++i) x[i] = i; }
  { for (let i = 0; i < x.length && i < 40; ++i) x[i] = V(); }
  x[I()] = V()
  + x[8 + N(1500)] = V()
  { x[9] = y; y[9] = x; }
  + N(8) || (x[100001] = V(), x.length = 20)
  delete x[I()]
  + delete x[8 + I()]
  + I() in x
  x.length = I()
  + x.length = 8 + N(300)
  x.length = 0
  N(4) || Object.defineProperty(x, "length", { writable: false })
  + Object.defineProperty(x, 8 + I(), { get: F, set: F, configurable: true })
  + Object.defineProperty(x, 8 + I(), { value: V(), writable: !N(2), configurable: true, enumerable: true })
  + [].push.call(x, V())
  + { for (let i = 0; i < 30; ++i) [].push.call(x, i); }
  + [].push.call(x, 1.5, V(), 2)
  [].pop.call(x)
  [].shift.call(x)
  [].unshift.call(x, V())
  [].unshift.call(x, 1, 2, 3)
  [].splice.call(x, I(), I())
  [].splice.call(x, I(), N(3), V(), V())
  [].reverse.call(x)
  [].sort.call(x)
  [].sort.call(x, () => N(3) - 1)
  [].fill.call(x, V())
  [].copyWithin.call(x, I(), I())
  + [].slice.call(x, N(3))
  + [].concat(x)
  + [].concat.call(x, y)
  + [].concat.call(x, V(), y, x)
  + [].join.call(x, N(2) ? "" : "--")
  + [].toString.call(x)
  + [].indexOf.call(x, V())
  + [].lastIndexOf.call(x, V())
  + [].includes.call(x, V())
  + [].map.call(x, F)
  + [].filter.call(x, F)
  + [x, [y]].flat(2)
  + [].toSorted.call(x)
  + [].toReversed.call(x)
  + [].toSpliced.call(x, I(), 1, V())
  + [].with.call(x, N(3), V())
  + [...x]
  + [1, ...x, ...y]
  + Array.from(x)
  + Array.from(x, F)
  + Array.of(...x)
  + ((...all) => all).apply(null, x)
  + Reflect.construct(Array, x).length
  + { const [a, b, ...rest] = x; return [a, b, rest]; }
  + { const all = []; for (const value of x) all.push(value); return all; }
  + [...[].entries.call(x)]
  + new Set(x)
  + new Map([x, y])
  + Object.fromEntries([x, y])
  + Object.groupBy(x, P)
  + new Float64Array(x).length
  + Int32Array.from(x).length
  + new Uint8Array(400).set(x)
  + { Promise.all(x); }
  + String.raw({ raw: x }, 1)
  + { Math.sumPrecise(x); }
  + JSON.stringify({ a: 1 }, x)
  + Reflect.ownKeys(new Proxy({ }, { ownKeys: () => x }))
  + Atomics.exchange(x, 8 + I(), V())`;

const onIterators = lines`
  x.next(V())
  [x.next(), x.next(), x.next()]
  x.return(V())
  x.throw(V())
  [...x]
  { for (const value of x) return value; }
  { const [a, b] = x; return [a, b]; }
  Array.from(x)
  x.map(F).take(3).toArray()
  (function* () { yield* x; })().next()`;

// A Proxy refuses new prototypes, because a cycle through one is allowed and makes some built-in functions loop.
const kinds = {
  object: {
    lanes: "key",
    make: lines`
      ({ })
      ({ a: 1, b: V() })
      ({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 })
      ({ get a() { return F(); }, set a(value) { }, b: 1, value: 1 })
      { const o = { }; for (let i = 0; i < 7 + N(8); ++i) o["p" + i] = i; o.a = o.b = o.c = 1; return o; }
      { const o = { a: 1, b: 2 }; for (let i = 0; i < 140; ++i) o["p" + i] = i; return o; }
      { const o = { a: 1, b: 2, c: 3 }; for (let i = 0; i < 140; ++i) { o["p" + i] = i; delete o["p" + (i - 1)]; } return o; }
      Object.create(null)
      Object.create({ a: 1, get b() { return 2; }, __proto__: { c: 3 } })
      new (class { a = 1; #b = 2; c() { return this.#b; } })
      new Stamp({ })
      JSON.parse('{"a":1,"b":[1,2],"c":"x"}')
      new String("abc")
      new Proxy({ a: 1 }, { setPrototypeOf: () => false })`,
    operations: onProperties,
  },
  array: {
    lanes: "index",
    make: lines`
      []
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
      [1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5]
      ["a", "b", "c", "d", "e", "f", "g", "h", "i"]
      [V(), V(), , V(), S(), S()]
      new Array(I())
      Array.from({ length: N(200) }, (_, i) => i)
      Array.from({ length: N(200) }, (_, i) => i + 0.5)
      Array.from({ length: N(200) }, V)
      new Array(1200).fill(1)
      { const a = [1, 2, 3]; a[200000] = 1; a.length = 12; return a; }
      { const a = Array.from({ length: 150 }, P); a.a = a.b = 1; a.shift(); return a; }
      /(a)(?<b>b)/d.exec("ab")
      "a,b,c,d".split(",")
      Object.keys({ a: 1, b: 2, c: 3 })
      new (class extends Array { })(1, 2, 3)
      ({ 0: 1, 1: 2, length: 2, [Symbol.iterator]: [].values })`,
    operations: onElements,
  },
  arguments: {
    lanes: "index",
    make: lines`
      (function (a, b) { return arguments; })(1, V(), 3)
      (function (a, b) { arguments.a = () => a = b; return arguments; })(1, V(), 3)
      (function () { "use strict"; return arguments; })(1, V(), 3)`,
    operations: [
      ...onElements,
      ...lines`
      + x.callee
      + delete x.callee
      Object.defineProperty(x, N(3), { writable: false })`,
    ],
  },
  function: {
    lanes: "key",
    make: lines`
      function f(a, b) { this.a = a; this.b = b; }
      { let n = 0; return value => n = [n === value]; }
      class { a = 1; #b() { } static c() { } constructor() { this.#b(); } }
      class extends Stamp { constructor() { super({ }); } }
      class extends Map { }
      class extends Promise { }
      (function f(a) { this.a = a; }).bind({ }, 1).bind(null)
      async function f() { await 1; }
      async function* f() { yield 1; }
      Promise.withResolvers().resolve
      Proxy.revocable({ }, { }).revoke`,
    operations: lines`
      + x(V())
      + x.call({ }, V(), V())
      + x(V())()
      + x(1).next()
      + new x(F)
      + [new x, new x, new x]
      + Reflect.construct([Object, Array, Map, Error, Stamp][N(5)], [], x)
      + new (class extends x { })
      + x.prototype
      + x.prototype = V()
      + x.prototype.$K = V()
      + x.name
      + x.length
      + delete x.name
      + delete x.length
      + Object.defineProperty(x, N(2) ? "name" : "length", { value: P() })
      + x.toString()
      + x.bind({ }, 1).name
      + ({ }) instanceof x
      + [2, 1].sort(x)
      + "aa".replace(/a/g, x)
      + { Promise.resolve().then(x); }`,
  },
  string: {
    isPrimitive: true,
    make: lines`
      S()
      S() + S() + S()
      { let s = S(); for (let i = 0; i < 30; ++i) s = N(2) ? s + i : i + s; return s; }
      (S() + S()).slice(3, -2)
      "k" + N(1e6)
      "" + N(9) + N(9)
      '{"a":[1,2,"' + S() + '"],"k' + N(1e6) + '":1}'
      typeof y === "string" && y.length < 500 ? y + S() : S()
      typeof y === "string" && y.length > 8 ? y.substring(1) : S()
      [S(), S()].join()`,
    operations: lines`
      x[I()]
      x.charCodeAt(I())
      x === y
      x < y
      (x + y).at(-1)
      ("<" + x + ">").includes("><")
      same(x, [...x].join(""))
      same((x + "!").slice(0, -1), x)
      same(Object.keys({ [x]: 1 })[0], x)
      same(Symbol.for(x), Symbol.for(x.split("").join("")))
      same(JSON.parse(JSON.stringify(x)), x)
      same(new Set([x]).has(x.split("").join("")), true)
      x.slice(I(), -1)
      x in { }
      ({ })[x]
      Symbol(x).description
      JSON.parse(x)
      [x, y].join()
      [x, y].sort()
      [y, "a"].indexOf(x)
      { switch (x) { case "a": case "11": return 1; } }
      { +x; parseInt(x); Date.parse(x); }
      x.replace("a", y)
      x.replaceAll(/[a-c]/g, F)
      x.split(N(2) ? "a" : /b/)
      /(b+).*/.exec(x)
      x.startsWith("a") || x.endsWith("1") || x.indexOf("b")
      new RegExp(x).test(y)
      encodeURIComponent(x)
      new Error(x).message`,
  },
  primitive: {
    isPrimitive: true,
    make: lines`
      Symbol(S())
      Symbol.for(S())
      BigInt(N(1e9)) ** 7n`,
    operations: lines`
      x.description
      String(x)
      same(Reflect.ownKeys({ [x]: 1 })[0], typeof x === "symbol" ? x : String(x))
      new Set([x, y]).has(x)
      new WeakMap([[x, y]]).get(x)
      x * x % y`,
  },
  collection: {
    lanes: "entry",
    make: lines`
      new Map
      new Set
      new Map(Array.from({ length: I() }, (_, i) => [i, V()]))
      new Set(Array.from({ length: I() }, V))
      new WeakMap
      new WeakSet`,
    operations: lines`
      + x.set ? x.set(V(), V()) : x.add(V())
      + { for (let i = 0; i < 30; ++i) x.set ? x.set(i, i) : x.add(i); }
      + { for (let i = 0; i < 30; ++i) x.set ? x.set({ }, [i]) : x.add({ }); }
      + { for (let i = 0; i < 30; ++i) x.delete(i); }
      + x.get(V())
      + x.has(V())
      + x.delete(V())
      + x.getOrInsertComputed(V(), F)
      + x.size
      x.clear()
      + x.forEach(F)
      + [...x]
      + [...x.keys()]
      + Array.from(x)
      + Array.from(x.values())
      + { const all = []; for (const entry of x) all.push(entry); return all; }
      + (x.iterator ??= x.entries()).next()
      + new x.constructor(x)
      + Object.fromEntries(x)
      + [x.union(y), y.intersection(x), x.difference(y), y.symmetricDifference(x)]
      + [x.isSubsetOf(y), x.isSupersetOf(y), y.isDisjointFrom(x)]`,
  },
  iterator: {
    make: lines`
      Array.from({ length: I() }, V).entries()
      new Uint8Array(I()).values()
      new Map(Array.from({ length: I() }, (_, i) => [i, V()])).entries()
      new Set(Array.from({ length: I() }, V)).values()
      S()[Symbol.iterator]()
      S().matchAll(/./g)
      new Intl.Segmenter().segment(S())[Symbol.iterator]()
      (function* () { for (const a of [1, 2, 3]) { try { for (const key in { a, b: 2 }) yield [a, key, yield F()]; } finally { yield* "ab"; } } })()
      (function* () { let depth = 0; for (let i = 0; i < 20; ++i) { same(++depth, 1); F(); --depth; yield i; } })()
      [1, 2, 3, 4, 5, 6].values().map(F).flatMap(value => [value, value]).drop(1)
      Iterator.concat([1, 2], new Set([3, 4]))
      Iterator.from({ n: 9, next() { return { done: !(this.n-- > 0) }; } })`,
    operations: onIterators,
  },
  promise: {
    make: lines`
      Promise.withResolvers()
      (class extends Promise { }).withResolvers()
      { const d = Promise.withResolvers(); d.promise = (async promise => { for (const a of [1, 2]) await promise; return V(); })(d.promise); return d; }
      { const all = [0, 1, 2, 3].map(() => Promise.withResolvers()); return { promise: Promise[["all", "any", "race", "allSettled"][N(4)]](all.map(d => d.promise)), resolve: value => all[N(4)].resolve(value), reject: value => all[N(4)].reject(value) }; }
      { const d = { }; d.promise = Promise.resolve({ then(resolve, reject) { d.resolve = resolve; d.reject = reject; } }); drainMicrotasks(); return d; }`,
    operations: lines`
      x.resolve(V())
      (x.resolve(P()), drainMicrotasks())
      x.resolve(y.promise)
      (x.reject(V()), drainMicrotasks())
      x.promise.then(check, check)
      { let calls = 0; const once = () => same(++calls, 1); x.promise.then(once, once); }
      x.promise.finally(F)
      (async () => { try { check(await x.promise); } finally { new Error().stack; } })()
      Promise.all([x.promise, y.promise]).then(check)
      Promise.race([x.promise, y.promise]).then(check)
      Array.fromAsync([x.promise, y.promise])
      drainMicrotasks()`,
  },
  asyncGenerator: {
    make: lines`
      (async function* () { for (const a of [1, 2, 3]) { try { yield await a; } finally { yield F(); } } })()
      (async function* () { yield* [1, Promise.resolve(2)]; yield* (async function* () { yield 3; })(); })()
      (async function* () { let depth = 0; for (let i = 0; i < 20; ++i) { same(++depth, 1); await i; --depth; yield i; } })()`,
    operations: lines`
      x.next(V()).then(check)
      (x.next(), drainMicrotasks())
      x.return(V())
      x.throw(V())
      (async () => { for await (const value of x) check(value); })()
      (async function* () { yield* x; })().next()
      drainMicrotasks()`,
  },
  regExp: {
    lanes: "key",
    make: lines`
      /a(b)?/g
      new RegExp("(?<n>a+)(b*)|" + N(1e6), ["", "g", "y", "giu", "dg", "v"][N(6)])
      new RegExp("(?<=(a))(?:b|(c+))*?\\\\1|" + N(1e6), "g")
      new RegExp("ab" + N(9), "g")`,
    operations: lines`
      + x.exec(S())
      + x.test(S()) && [RegExp.$1, RegExp.lastMatch, RegExp.leftContext]
      + S().replace(x, F)
      + S().replace(x, "$1$<n>$&")
      + S().match(x)
      + S().matchAll(x).take(5).toArray()
      + S().split(x)
      + S().search(x)
      + x.lastIndex = V()
      + x.compile(["(a)(b)(c)?(d)?", "b", "(?<m>.)" + N(99)][N(3)], "g")
      + x.source + x.flags + x
      + new RegExp(x, "i").exec(S())
      + N(8) || Object.defineProperty(x, "lastIndex", { writable: false })`,
  },
  typedArray: {
    hasAnyBits: true,
    make: lines`
      new Uint8Array(I())
      new Float64Array(I())
      new Int32Array(2000)
      new BigInt64Array(I())
      new Uint16Array(new ArrayBuffer(256), 8, 20)
      new Uint8Array(new ArrayBuffer(8192, { maxByteLength: 20000 }))
      new Float32Array(new ArrayBuffer(8192, { maxByteLength: 20000 }), 4096, 20)
      new Int32Array(new SharedArrayBuffer(64, { maxByteLength: 20000 }))
      new DataView(new ArrayBuffer(64, { maxByteLength: 20000 }))`,
    operations: lines`
      x[x.length - 1]
      { for (let i = 0; i < 40; ++i) x[i] = N(99); }
      x[x.length - 1] = V()
      same(x.buffer, x.buffer)
      x.byteLength + x.byteOffset
      x.buffer.resize(N(3) * 4096)
      x.buffer.grow(x.buffer.byteLength + 64)
      N(4) || x.buffer.transfer(I())
      N(4) || x.buffer.transferToFixedLength()
      x.buffer.slice(I())
      x.subarray(I()).fill(1)
      new Uint8Array(x.buffer).reverse()
      new DataView(x.buffer).getFloat64(I())
      new Float32Array(x)
      x.set(y)
      x.slice()
      x.sort()
      x.copyWithin(1, 2)
      x.includes(77)
      [...x].length
      x.toBase64()
      Atomics.add(x, I(), 1)
      Atomics.notify(x, 0)`,
  },
  error: {
    lanes: "key",
    make: lines`
      new Error(S(), { cause: V() })
      new AggregateError([1, 2])
      { try { null.a; } catch (error) { return error; } }`,
    operations: lines`
      + x.stack
      + [x.line, x.column, x.sourceURL]
      + x.stack = V()
      + delete x.stack
      + Error.captureStackTrace(x)
      + String(x)
      + { try { throw x; } catch (error) { return error; } }`,
  },
  synchronization: {
    make: lines`
      ({ lock: new Lock, asyncLock: new Lock, condition: new Condition, local: new ThreadLocal, holders: 0, asyncHolders: 0, word: 0, words: new Int32Array(new SharedArrayBuffer(4)) })`,
    hasOnlyItsOperations: true,
    operations: lines`
      x.lock.hold(() => { same(++x.holders, 1); S(); --x.holders; })
      x.lock.hold(() => { throw V(); })
      x.lock.hold(() => { x.condition.notify(); x.condition.notifyAll(); })
      { x.asyncLock.asyncHold(async () => { same(++x.asyncHolders, 1); await 0; --x.asyncHolders; }); }
      { x.asyncLock.asyncHold().then(release => { same(x.asyncHolders, 0); release(); }); }
      { const value = x.local.value = { }; F(); return x.local.value === value; }
      N(4) || (x.thread = new Thread(value => [x.local.value = value, Thread.current.id], V()))
      N(4) || new Thread(() => new Thread(() => { throw x; }).join()).join()
      x.thread?.join()
      { x.thread?.asyncJoin().then(check); }
      Atomics.wait(x, "word", x.word, 0.1)
      Atomics.waitAsync(x, "word", x.word, 1)
      (Atomics.add(x, "word", 1), Atomics.notify(x, "word"))
      Atomics.wait(x.words, 0, 0, 0.1)
      Atomics.waitAsync(x.words, 0, 0, 1)
      Atomics.notify(x.words, 0)
      drainMicrotasks()`,
  },
};

const globalNames =
  lines`Array ArrayBuffer AggregateError BigInt Boolean DataView Date Error Float64Array Int32Array Intl Iterator JSON Map Math Number Object Promise Proxy RangeError Reflect RegExp Set String Symbol Uint8Array WeakMap WeakRef WeakSet`[0].split(
    " ",
  );

function randomFrom(seed) {
  let state = Math.imul(seed, 0x9e3779b1) | 1;
  return limit => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 1) % limit;
  };
}

const membersOf = holder =>
  Object.getOwnPropertyNames(holder).filter(
    name => /^[a-z]\w*$/i.test(name) && !/^(constructor|wait|waitAsync|compile|prepareStackTrace)$/.test(name),
  );

const callees = [];
for (const path of [
  ...globalNames,
  "Atomics",
  "Temporal",
  ...["Intl", "Temporal"].flatMap(name => membersOf(globalThis[name] ?? {}).map(member => `${name}.${member}`)),
]) {
  const holder = path.split(".").reduce((object, name) => object?.[name], globalThis) ?? {};
  if (typeof holder === "function") callees.push(`new ${path}`);
  if (path !== "Math")
    callees.push(
      ...membersOf(holder)
        .filter(name => typeof holder[name] === "function")
        .map(name => `${path}.${name}`),
    );
}
for (const receiver of [
  "[1, 2, 3]",
  "[1.5, , 'a']",
  "'aab1'",
  "/a/g",
  "new Set([1, 2])",
  "new Map([[1, 2]])",
  "new Float64Array(300)",
  "(() => { })",
  "new Intl.ListFormat()",
]) {
  const holder = Object.getPrototypeOf(eval(receiver));
  callees.push(
    ...membersOf(holder.BYTES_PER_ELEMENT ? Object.getPrototypeOf(holder) : holder).map(name => `${receiver}.${name}`),
  );
}

function callOfBuiltin(random) {
  const operands = Array.from({ length: 1 + random(3) }, () => ["V()", "I()", "F", "y", "x", "({ })"][random(6)]);
  operands[random(2) ? 0 : random(operands.length)] = "x";
  return `{ ${callees[random(callees.length)]}(${operands.join(", ")}); }`;
}

const onFields = lines`
  + x.a = V()
  + x.b = x.a
  + U(x.a) + U(x.b)
  + { x.i = (x.i + 1) & 63; x.d = x.i + 0.5; return x.d; }
  + { for (let i = 0; i < 20; ++i) x.d = (x.d + 0.5) % 64; }
  + x.s = x.s.length > 200 ? S() : x.s + "a"
  + { x.s = ""; for (let i = 0; i < 20; ++i) x.s += "ab"; }
  + { let t = 0; for (let i = 0; i < x.s.length && i < 300; ++i) t += x.s.charCodeAt(i) & 1; return t; }
  + x.s.length > 3 ? x.s[3] + x.s.slice(2) : x.s
  + x.n = N(2) ? null : { a: V(), n: N(3) ? x.n : null }
  + x.n ? U(x.n.a) : 0
  + { let t = 0; for (let i = 0; i < 30; ++i) if (x.n !== null) t += U(x.n.a); return t; }
  + { let t = 0; for (let p = x.n; p && p.n; p = p.n) { t += U(p.n.a); if (!N(4)) p.n = p.n.n; } return t; }
  + { x.n = { a: V(), n: null }; return U(x.n.a); }
  + { const o = { }; x.o = o; o.a = V(); o.b = V(); }
  + x.o = N(2) ? new A(V()) : new B(V())
  + new A(V(), self => x.o = self)
  + x.o instanceof B ? x.o.c.length + x.o.m() : U(x.o.a)
  + x.o.m()
  + x.l = N(2) ? [] : [V(), V(), V()]
  + x.l.length > 60 ? x.l.length = 0 : x.l.push(V())
  + x.l.length ? U(x.l.pop()) : 0
  + { let t = 0; for (let i = 0; i < x.l.length; ++i) t += U(x.l[i]); return t; }
  + { for (let i = 0; i < x.l.length; ++i) x.l[i] = V(); }
  + x.i < x.l.length ? U(x.l[x.i]) : 0
  + { const l = x.l = new Array(9); for (let i = 0; i < 9; ++i) l[i] = V(); }
  + x.t = new Int32Array(I())
  + { for (let i = 0; i < x.t.length; ++i) x.t[i] = x.t[i] + 1 & 63; return x.t[x.i]; }
  + x.u = [1, 2.5, "s", undefined, [V()], { a: V() }][N(6)]
  + typeof x.u === "string" ? x.u.length : typeof x.u === "number" ? x.u + 1 : Array.isArray(x.u) ? U(x.u[0]) : x.u?.a
  + { const v = V(); x.f = N(2) ? () => U(v) : N(2) ? function () { return 1; } : undefined; }
  + x.f ? x.f() : 0
  + U(x.late ??= V())
  + x.late = undefined`;
const fields = `a: V(), b: V(), i: 0, d: 0.5, s: "", n: null, o: new A(V()), l: [V()], t: new Int32Array(4), u: 1, f: () => 0`;
const assignments = prefix =>
  fields
    .split(/, (?=\w:)/)
    .map(f => prefix + f.replace(":", " =") + ";")
    .join(" ");
Object.assign(kinds, {
  record: {
    lanes: "key",
    make: [
      `({ ${fields} })`,
      `{ const o = { }; ${assignments("o.")} return o; }`,
      "new C",
      "new D",
      `class { ${assignments("static ")} }`,
      `Object.assign(() => 1, { ${fields} })`,
      `({ ...new C })`,
    ],
    prefix: `class C { ${assignments("")} } function D() { ${assignments("this.")} }`,
    operations: [
      ...onFields,
      ...lines`
      + N(9) || delete x.a
      + N(9) || (x.i = "1", x.d = V())
      + "late" in x ? U(x.late) : 0
      + { const { a, b, l } = x; return U(a) + U(b) + l.length; }
      + Atomics.exchange(x, "a", V())
      + Atomics.xor(x, "i", 1)`,
    ],
  },
  variables: {
    make: ["0"],
    prefix: assignments("let v_") + " let v_late;",
    hasOnlyItsOperations: true,
    operations: onFields.map(t => t.replace(/\bx\./g, "v_")),
  },
  list: {
    lanes: "index",
    make: lines`
      []
      [V(), V(), V(), V(), V(), V(), V(), V(), V()]
      new Array(12).fill(V())
      Array.from({ length: N(200) }, V)
      { const a = []; for (let i = I(); i--;) a.push(V()); return a; }
      { const a = new Array(20); for (let i = 0; i < 20; ++i) a[i] = V(); return a; }
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map(V)`,
    operations: [
      ...onElements.filter(t => /\.call\(x|\.\.\.x|x\.length =/.test(t)),
      ...Array(2)
        .fill(
          lines`
      + x.length < 300 && x.push(V())
      + { for (let i = 0; i < 30; ++i) x[x.length] = V(); }
      x.length ? U(x.pop()) : 0
      x.length ? U(x.shift()) : 0
      { let t = 0; while (x.length > 0) t += U(x.pop()); return t; }
      x.length = 0
      + U(x[x.length - 1]) + U(x.at(-1))
      + { let t = 0; for (let i = 0; i < x.length; ++i) t += U(x[i]); return t; }
      + { let t = 0; for (let i = 0, n = x.length; i < n; ++i) t += U(x[i]); return t; }
      + { let t = 0; for (let i = x.length; i--;) t += U(x[i]); return t; }
      + { let t = 0; for (const v of x) t += U(v); return t; }
      + { let t = 0; x.forEach(v => { t += U(v); }); return t; }
      + x.reduce((t, v) => t + U(v), 0)
      + x.map(v => U(v)).filter(v => v > 1)
      + x.find(v => U(v) === 7) ?? x.some(v => U(v) < 0) ?? x.findLastIndex(v => !v)
      + x.flatMap(v => [v, v])
      x.sort((a, b) => U(a) - U(b))
      { const v = V(); for (let i = 0; i < x.length; ++i) x[i] = v; }
      { for (let i = 0; i < y.length && i < 300; ++i) x[i] = y[i]; }
      { for (let i = 1; i < x.length; ++i) [x[i - 1], x[i]] = [x[i], x[i - 1]]; }
      + x.length + y.length < 200 && x.push(...y)
      + Math.max(0, ...x) > 0`,
        )
        .flat(),
    ],
  },
  table: {
    lanes: "entry",
    make: ["new Map", "new Map([[Q(), V()]])", "y ? new Map(y) : new Map"],
    operations: lines`
      + x.set(Q(), V()).size
      + { for (let i = 0; i < 30; ++i) x.set(Q(), V()); }
      + { for (let i = 0; i < 30; ++i) x.delete(Q()); }
      + { const k = Q(); return x.has(k) ? U(x.get(k)) : 0; }
      + { const k = Q(); let v = x.get(k); if (v === undefined) x.set(k, v = V()); return U(v); }
      + { const k = Q(); x.set(k, x.get(k) ?? V()); return U(x.get(k)); }
      + { let t = 0; for (const [k, v] of x) t += U(v); return t; }
      + { let t = 0; for (const k of x.keys()) t += U(x.get(k)); return t; }
      + { let t = 0; x.forEach(v => { t += U(v); }); return t; }
      + [...x.values()].map(U)
      + new Set(x.keys()).size
      x.delete(x.keys().next().value)
      x.clear()`,
  },
  dictionary: {
    lanes: "key",
    make: ["({ })", "Object.create(null)", "Object.fromEntries([[Q(), V()]])", "({ ...y })"],
    operations: lines`
      + x[Q()] = V()
      + { for (let i = 0; i < 30; ++i) x[Q()] = V(); }
      + { for (let i = 0; i < 30; ++i) delete x[Q()]; }
      + { const k = Q(); return k in x ? U(x[k]) : 0; }
      + U(x[Q()] ??= V())
      + { const k = Q(); x[k] = x[k] || V(); }
      + { let t = 0; for (const k in x) t += U(x[k]); return t; }
      + { let t = 0; for (const k of Object.keys(x)) t += U(x[k]); return t; }
      + { let t = 0; for (const [k, v] of Object.entries(x)) t += U(v); return t; }
      + Object.values(x).map(U)`,
  },
});
const any = [
  "N(3) ? P() : N(2) ? { a: N(9) } : N(2) ? [N(9)] : N(2) ? { valueOf: F, toString: F } : F.bind()",
  "typeof v === 'number' ? v : 1",
];
const types = [
  ["N(30)", "v"],
  ["N(30) + 0.5", "v"],
  ["S()", "v.length"],
  ["({ a: N(9), b: 0.5 })", "v.a + v.b"],
  ["[N(9), 2]", "v[1]"],
  ["N(3) ? { a: N(9) } : null", "v ? v.a : 0"],
  ["N(2) ? N(30) : N(4) ? 0.5 : S()", "typeof v === 'string' ? v.length : v"],
  any,
];

export const kindNames = Object.keys(kinds);

export function generateRaces(names, seeds) {
  let out = `import { drainMicrotasks } from "bun:jsc";\nprocess.on("unhandledRejection", () => { });\nconst iterations = +process.argv[2] || 3000;\n`;
  for (const seed of seeds) {
    const random = randomFrom(seed),
      pick = list => list[random(list.length)];
    const name = pick(names),
      kind = kinds[name],
      isTyped = /record|variables|list|table|dictionary/.test(name),
      lanes = random(4) ? undefined : kind.lanes;
    const [value, use] = isTyped || random(2) ? pick(types) : any;
    const fill = text =>
      text
        .replace(/^\+ /, "")
        .replaceAll("$K", pick(["a", "b", "c", "h"]))
        .replace(/\[\]\.(\w+)\.call\(x(?:, )?/g, (all, method) =>
          name === "list" || (name === "array" && random(3)) ? `x.${method}(` : all,
        );
    const from = list => fill(pick(list.filter(text => !lanes || text[0] === "+")));
    const maker = fill(pick(kind.make));
    const texts = Array.from({ length: 2 + random(/record|variables/.test(name) ? 16 : 5) }, () => {
      const choice = kind.hasOnlyItsOperations || kind.isPrimitive || lanes === "entry" ? 9 : random(isTyped ? 30 : 11);
      if (choice === 2 && !lanes && !kind.hasAnyBits) return callOfBuiltin(random);
      return from(choice > 1 ? kind.operations : lanes || random(4) ? onProperties : onElements);
    });
    const home = random(lanes || texts.join().includes("same(") ? 2 : 3),
      [X, Y] = [
        ["shared.x", "shared.y"],
        ["sharedX", "sharedY"],
        ["x", "y"],
      ][home];
    const description = `seed ${seed}, ${name}${lanes ? ", lanes" : ""}, in ${X}, V = ${value}: ${maker}\n${texts.map(t => "    " + t).join("\n")}`;
    const [store, isStored] = !lanes
      ? ["", "true"]
      : lanes === "entry"
        ? ["x.set ? x.set(lane, mark) : x.add(lane);", "x.set ? x.get(lane) === mark : x.has(lane)"]
        : lanes === "key"
          ? [
              "if (index === 0) x.lane0 = mark; else if (index === 1) x.lane1 = mark; else x.lane2 = mark;",
              "(index === 0 ? x.lane0 : index === 1 ? x.lane1 : x.lane2) === mark",
            ]
          : ["x[index + 4] = mark;", "x[index + 4] === mark"];
    const isFunction = random(2),
      all = texts.join() + maker,
      when = (word, text) => (all.includes(word) ? text : "");
    out += `
${isFunction ? "for (let twice = 2; twice--;) (() => " : ""}{
  console.error(${JSON.stringify(description)});
  const N = n => Math.floor(Math.random() * n), I = () => N(4) ? N(10) : N(40), S = () => "aabcd abb" + N(1000) + (N(4) ? " caab-cab" : " あab😀");
  const P = () => N(2) ? N(30) : N(2) ? N(30) + 0.5 : N(3) ? [undefined, null, true, -1, "", "a", 10n][N(7)] : S();
  const F = () => P(), V = () => ${value}, U = v => ${use}, Q = () => ${pick(["N(60)", '"k" + N(60)', 'N(2) ? N(30) : "k" + N(30)', "N(9) + ',' + N(9)"])};
  const K = () => ["a", "b", "c", "h", "d", "e", ${random(3) ? "" : `"value", "toJSON", "valueOf", "toString", "constructor", Symbol.toStringTag`}][N(6) + N(2) * N(7)] ?? "a";
  ${when("Stamp", "class Stamp extends (class { constructor(o) { return o; } }) { #a = 1; #b() { } static use(o, value) { o.#b(); o.#a = value; return #a in o && o.#a; } }")}
  ${kind.prefix ? "class A { #p = [1]; constructor(a, publish) { publish?.(this); this.a = a; } m() { return U(this.a) + this.#p[0]; } } class B extends A { c = S(); m() { return this.c.length; } }\n  " + kind.prefix : ""}
  let failure = "";
  const same = (a, b) => a === b || (failure ||= "not the same");
  const checkValue = v => { if (typeof v === "string") v.charCodeAt(0); ${kind.hasAnyBits ? "" : `else if (typeof v === "number" && v && isFinite(v) && (Math.abs(v) < 1e-300${isTyped ? " || Math.abs(v) > 3e6" : ""})) failure ||= "got " + v;`} };
  const check = v => { checkValue(v); if (Array.isArray(v)) { for (let i = 0; i < 40 && i < v.length; ++i) checkValue(v[i]); } else if (typeof v === "object" && v) checkValue(v.a); };
  const make = y => { const made = (() => ${maker})(); ${lanes === "index" ? "while (made.length < 8) [].push.call(made, V());" : ""} return made; };
  ${home ? `let ${X} = make(), ${Y} = make();` : "const shared = { x: make(), y: make() };"}
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const run = index => {
    const lane = ${name === "table" ? "100 + index" : "{ }"};
    Atomics.add(gate, 0, 1); Atomics.notify(gate, 0);
    for (let n; (n = Atomics.load(gate, 0)) < 3;) Atomics.wait(gate, 0, n);
    for (let i = 0, end = Date.now() + iterations / 40; i < iterations && (i & 15 || Date.now() < end); ++i) {
      ${home < 2 ? `const flips = !N(5), x = flips ? ${Y} : ${X}, y = flips ? ${X} : ${Y};` : ""}
      ${lanes ? `const mark = ${isTyped ? "V()" : "i & 15"}; ${store}` : ""}
      try {
        switch (N(${texts.length})) {
${texts.map((t, i) => `        case ${i}: check((() => ${t})()); break;`).join("\n")}
        }
      } catch { }
      ${lanes ? `if (!(${isStored})) failure ||= "a write was lost";` : ""}
      try { if (!N(${pick([2, 4, 12, 40])})) { ${Y} = x; ${X} = make(x); } } catch { }
    }
  };
  const a = new Thread(run, 1), b = new Thread(() => run(2));
  run(0); a.join(); b.join();
  if (failure) { console.error("Exception: " + failure); process.exit(3); }
}${isFunction ? ")();" : ""}
`;
  }
  return out.includes("drainMicrotasks(") ? out : out.replace(/^import.*/, "");
}

if (import.meta.main) {
  const [names, ...seeds] = process.argv.slice(2);
  await Bun.write(Bun.stdout, generateRaces(names === "all" ? kindNames : names.split(","), seeds.map(Number)));
}
