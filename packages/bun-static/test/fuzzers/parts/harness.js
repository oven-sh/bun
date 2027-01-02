// The start of each generated program. Its one argument is a file with a plan, which says what to run on which inputs.

var trace = "";
var isQuiet = false;
var hook;
var known = new Map();
var cases = [];
var random = 1;
var garbage;
var hasChanged = false;
var startsEngine = false;
var isTraining = false;

function below(n) {
  random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
  return (random >>> 8) % n;
}
function seedWith(a, b) {
  random = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b)) >>> 0;
  random ^= random >>> 15;
  below(2);
}
/** Runs no code of the program, except for traps. An object that comes twice has a number. */
function show(x, depth) {
  if (typeof x === "string") return JSON.stringify(x);
  if (typeof x === "bigint") return x + "n";
  if (x === null || (typeof x !== "object" && typeof x !== "function")) return Object.is(x, -0) ? "-0" : String(x);
  if (x === globalThis) return "global";
  if (known.has(x)) return "#" + known.get(x);
  known.set(x, known.size);
  if (typeof x === "function") return "function";
  if (x instanceof Error) return x.name;
  if (x instanceof RegExp || x instanceof Promise) return "special";
  if (depth > 2) return "...";
  let text = Array.isArray(x) ? "[" : "{";
  const proto = Object.getPrototypeOf(x);
  if (proto === Map.prototype || proto === Set.prototype)
    try {
      proto.forEach.call(x, (v, k) => (text += show(k, depth + 1) + "=>" + show(v, depth + 1) + ","));
    } catch {}
  const keys = Reflect.ownKeys(x);
  for (let n = 0; n < keys.length && n < 140; n++) {
    if (keys[n] === "callee" || keys[n] === "length" || keys[n] === Symbol.iterator) continue;
    const d = Object.getOwnPropertyDescriptor(x, keys[n]);
    text += String(keys[n]) + (d.enumerable ? "" : "!e") + (d.configurable ? "" : "!c");
    text += Object.hasOwn(d, "value") ? (d.writable ? ":" : "!w:") + show(d.value, depth + 1) : ":" + !d.get + !d.set;
    text += ",";
  }
  return text + (Array.isArray(x) ? x.length + "]" : "}");
}
function log(x) {
  if (isQuiet) return x;
  isQuiet = true;
  try {
    trace += show(x, 0) + " ";
  } finally {
    isQuiet = false;
  }
  return x;
}
function caught(e) {
  return e instanceof Error ? (e.message === "Maximum call stack size exceeded." ? "overflow" : e.name) : e;
}
/** Enough for the pool to be settled, and for freed cells to be used again. */
function churn(x) {
  if (!isQuiet) for (let n = 0; n < 1100; n++) garbage = [{ n }, "g" + n, () => n];
  return x;
}
function setHook(f) {
  hook = f;
}
/** What a getter, a trap or a conversion of an input does. */
function note(text, x) {
  if (isQuiet) return x;
  // A promise that adopts another does not look at its value again.
  if (text === "get then") return x;
  // `concat` first asks whether an object has this, even if it inherits from a proxy.
  if (text.endsWith("(Symbol.isConcatSpreadable)")) return x;
  // Inside `with`, the engines look up the targets of a pattern late, and the bundler writes `void 0` as a name.
  if (text.startsWith("has v") || text === "has undefined") return x;
  trace += text + " ";
  const f = hook;
  hook = undefined;
  if (f) f();
  return x;
}
const tools = { log, note, setHook, churn };
const mark = Symbol("mark");
class Base {
  a = 1;
  b = "base";
  constructor(x) {
    this.c = [1, 2];
    this.e = x;
  }
  get d() {
    return this;
  }
  get g() {
    return this.a;
  }
  set g(x) {
    this.a = x;
  }
  m(x) {
    return this.a + x;
  }
  static s(x) {
    return x;
  }
}
class Derived extends Base {
  m(x) {
    return super.m(x) * 2;
  }
}
class Returner {
  constructor(x) {
    return x;
  }
}
class List extends Array {}
class Table extends Map {
  get(k) {
    return note("get", super.get(k));
  }
}
function method(x) {
  return this.a;
}
const fresh = text => (text + below(3)).slice(0, -1);
const numbers = () => Array.from({ length: below(6) }, () => below(7));
const record = () => ({ a: below(9), b: "b" + below(3), c: numbers(), d: { a: below(4), b: "in" }, g: 4, m: method });
const table = () => new Map(numbers().map(n => [n, "v" + n]));
const changed = (x, f) => (f(x), x);
const converted = x => ({ valueOf: () => note("valueOf", x), toString: () => note("toString", x) });
const accessor = (o, key, x) =>
  Object.defineProperty(o, key, {
    get: () => note("get " + String(key), x),
    set: y => void (x = note("set " + String(key), y)),
    enumerable: true,
    configurable: true,
  });
function watched(x) {
  const traps = {};
  for (const name of ["get", "set", "has", "deleteProperty", "defineProperty"])
    traps[name] = (...args) => (note(name + " " + String(args[1])), Reflect[name](...args));
  return new Proxy(x, traps);
}
function stepper(close, failsAt) {
  let n = 0;
  const next = () => {
    if (note("next", n) === failsAt) throw "next";
    return { done: n > 2, value: n++ };
  };
  return { [Symbol.iterator]: () => note("iterator", { next, return: close }) };
}
function* counter(n) {
  try {
    while (n--) log(yield n);
  } finally {
    note("finally");
  }
}
function listOf() {
  return arguments;
}
const oneOf = (...list) => list[below(list.length)];
/** The first two of each kind are ordinary. */
const INPUTS = {
  int: [
    () => below(5),
    () => below(200) - 50,
    () => oneOf(2 ** 31 - 1, -(2 ** 31), 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 1, 255, 256, 65536, -1),
    () => oneOf(-0, 0.5, NaN, "1", true, null),
    () => converted(below(3)),
  ],
  num: [
    () => below(20),
    () => below(64) / 8 - 3,
    () => oneOf(-0, NaN, Infinity, -Infinity, 2 ** 53, 2 ** 62, 2 ** 63, -(2 ** 63), 2 ** 64 + 4096, 1e21, 5e-324),
    () => new Float64Array(new Uint32Array([0x70000010, oneOf(-1, 0xfff7ffff, 0x7fffffff)]).buffer)[0],
    () => converted(1.5),
    () => oneOf(new Number(2), "2", undefined),
    () => (hasChanged ? 0 : oneOf(3n, 0n, -(2n ** 70n))),
  ],
  str: [
    () => oneOf("a", "b", "c", "abc", ""),
    () => fresh(oneOf("a", "b", "abc", "a,b,c", "hello world", "")),
    () =>
      fresh(
        oneOf(
          "\xe9",
          "a\u3042b",
          "a\u{1f600}",
          "\ud83d",
          "0",
          "1",
          "-0",
          "1e3",
          "length",
          "NaN",
          "undefined",
          "g",
          "m",
        ),
      ),
    () => ("\u3042" + oneOf("a", "b", "abc", "")).slice(1),
    () => "ab,".repeat(14 + below(3)).slice(1),
    () => oneOf(new String("ab"), converted("a"), mark),
  ],
  bool: [
    () => !below(2),
    () => true,
    () => false,
    () => oneOf(null, undefined),
    () => oneOf(0, 1, "", fresh(""), hasChanged ? NaN : 0n),
  ],
  arr: [
    numbers,
    () => [below(9), below(9), below(9)],
    () => [],
    () => [record(), record()],
    () => [fresh("abc"), "b", [1, [2]], 1.5, null, undefined],
    () => [1, , 3, , ,],
    () => oneOf(Object.freeze, Object.seal, Object.preventExtensions)([1, , 3]),
    () => List.from(numbers()),
    () => accessor([1, 2, 3], 1, 7),
    () => Object.defineProperty([1, 2, 3], oneOf("length", 1), { writable: false }),
    () => Object.setPrototypeOf([1, , 3], oneOf([7, 8, 9, 10], null, record())),
    () => changed(numbers(), a => (a[oneOf("map", "push", "some", "includes", "forEach")] = f => ((a.e = f), [5]))),
    () => changed(numbers(), a => (a[Symbol.iterator] = () => counter(2))),
    () => changed(numbers(), a => (a[oneOf("a", "constructor")] = List)),
    () => changed([0, 1, 2, 3], a => a.shift()),
    () => watched([1, 2, 3]),
    () => listOf(1, 2, 3),
    () => ({ 0: 1, 1: 2, length: 2, __proto__: Array.prototype }),
    () => /(a)(x)?/.exec("ba"),
  ],
  obj: [
    record,
    () => new Base(below(3)),
    () => new Derived("x"),
    () => ({ m: method, g: 1, d: record(), c: [3], b: "r", a: 2, e: 5 }),
    () => ({ ...record(), m: x => x, e: fresh("abc") }),
    () => oneOf({}, { a: 1 }, { b: "x" }, { a: 1, b: "x" }),
    () => Object.create(record()),
    () => Object.setPrototypeOf(record(), oneOf(null, { e: 9 }, accessor({}, "e", 3), watched({ e: 1 }))),
    () => oneOf(Object.freeze, Object.seal, Object.preventExtensions)(record()),
    () => accessor(record(), oneOf("a", "b", "e", "g"), 5),
    () => accessor(new Base(), "m", method),
    () => Object.defineProperty(record(), "a", oneOf({ writable: false }, { enumerable: false })),
    () => changed(record(), o => delete o[oneOf("a", "b", "m")]),
    () => changed(record(), o => Array.from({ length: oneOf(3, 40, 130) }, (_, n) => (o["k" + n] = n))),
    () => ({ 1: "one", 0: 0, [mark]: 2, ...record() }),
    () =>
      Object.assign(
        oneOf([], () => 1, new Map(), new Uint8Array(1), new Number(1)),
        record(),
      ),
    () => JSON.parse('{"a":1,"b":"abc","c":[1],"d":{"a":2},"g":3}'),
    () => watched(record()),
  ],
  fn: [
    () => x => x,
    (n = below(4)) =>
      (x, y) =>
        n + x,
    () =>
      (...all) =>
        log(all).length,
    () =>
      function () {
        return log([this, ...arguments]);
      },
    () => x => note("call", x),
    () => x => {
      throw x;
    },
    () => method.bind(record(), 1),
    () => oneOf(String, Boolean, Number, Math.max, Array.isArray, Object.is, Base),
    () => new Proxy(x => x, { apply: (f, self, args) => log(args)[0] }),
    () =>
      Object.assign(x => x, { apply: (self, list) => log([list?.length, list?.[0]]), call: (self, x) => log(self) }),
  ],
  map: [
    table,
    () =>
      new Map([
        ["a", record()],
        [fresh("abc"), 2],
        [1, [1]],
      ]),
    () => new Table(table()),
    () => changed(table(), m => (m.delete(1), m.delete(2), m.set(NaN, 1))),
    () => changed(table(), m => (m[oneOf("get", "has", "entries", Symbol.iterator)] = () => ["ab", [1, 2]].values())),
    () => oneOf(new Set(numbers()), new WeakMap(), Object.create(Map.prototype), [[1, 2], "ab", [3]]),
  ],
  typed: [
    () => new Uint8Array([1, 2, 200, 4, 5]),
    () => new Int32Array([1, -2, 3, 2 ** 31, 5]),
    () => new Uint32Array([1, -2, 3, 4]),
    () => new Uint16Array([1, -2, 3, 4]),
    () => new (oneOf(Int8Array, Int16Array, Uint8ClampedArray, Float32Array, Float64Array))([1.5, -2, 300]),
    () => new Uint8Array([1, 2, 3, 4, 5, 6]).subarray(1, 4),
    () => changed(new Uint8Array(4), t => t.buffer.transfer()),
    () => new Uint8Array(startsEngine ? new ArrayBuffer(4, { maxByteLength: 16 }) : 0),
    () => new (startsEngine ? BigInt64Array : Float64Array)(3),
  ],
  iter: [
    numbers,
    () => counter(below(4)),
    () => stepper(() => note("return", {})),
    () =>
      stepper(
        oneOf(
          undefined,
          null,
          1,
          () => 1,
          () => {
            throw "return";
          },
        ),
      ),
    () => stepper(() => note("return", {}), below(3)),
    () => oneOf(new Set(numbers()), table(), "a\u{1f600}b", new Uint8Array(2)),
    () => oneOf(numbers(), table(), new Set(numbers()))[oneOf("keys", "values", "entries")](),
    () => changed([1, 2, 3].values(), i => (i.return = () => note("return", {}))),
  ],
  promise: [
    () => Promise.resolve(below(5)),
    () => below(5),
    () => Promise.resolve().then().then(record),
    () => changed(Promise.reject("rejected"), p => p.catch(caught)),
    () => ({ then: f => f(note("then", 3)) }),
    () => changed(Promise.resolve(1), p => (p.then = f => f(note("own then", 2)))),
  ],
};
const each = (...values) => values.map(x => () => x);
const six = () => ({ a: 1, b: [2], c: 3, d: 4, f: 5, g: 6 });
const filling = o => ((o.a = [7]), (o.b = 8), (o.c = 9), (o.d = 10), (o.f = 11), (o.g = 12), o);
const withGetter = (get, m = get) => Object.defineProperty({ a: 1, b: 2, m }, "g", { get, configurable: true });
function other() {
  return this.b;
}
/** For guesses.ts. */
// prettier-ignore
const NEIGHBORS = {
  atom: [...each("ab", "ba", null, true, "", "\u3042", undefined, 0, -0, NaN, 1, mark), () => fresh("ab"), () => fresh("ba"), () => fresh(""), () => fresh("\u3042"), () => ({}), () => ["ab"], () => new Proxy([], {})],
  text: [...each("ab", "ba", "a", "\u3042b", "\u{1f600}", "a\u{1f600}", "\ud83da", "\uffff", ""), () => fresh("ab"), () => fresh("\u3042ab").slice(1), () => new String("ab"), () => ["a", "b"]],
  index: each(0, 1, 2, 4, 37, -0, -1, 0.5, NaN, 2 ** 32, 2 ** 32 + 1, "1", "0", "length", undefined),
  record: [
    six, () => filling({}), () => filling({ a: 0 }), () => ({ ...six() }), () => JSON.parse(JSON.stringify(six())), () => filling(Object.create({ e: 1, z: 2 })), () => filling(Object.create(null)),
    () => changed(six(), o => ((o.z = 1), delete o.z, filling(o))), () => changed(six(), o => (o.e = 1)), () => Object.freeze(six()), () => filling([]), () => filling(() => 1), () => accessor(six(), "b", 3),
  ],
  scattered: [
    ...["c", "d", "f", "g", "m", "z"].map(key => () => ({ a: 1, b: 2, [key]: 3 })), ...[1, 2, 3, 4, 5, 6].map(n => () => changed({ a: n, b: 0, c: 0, d: 0 }, o => delete o.c)),
    () => ({}), () => ({ a: 4 }), () => ({ b: 5, a: 6 }), () => ({ e: 7 }), () => changed({ a: 1, b: 2 }, o => delete o.b), () => accessor({ a: 1 }, "b", 8), () => "ab", () => [1, 2],
    () => Object.assign(Object.create({ e: 9 }), { a: 1, b: 2, c: 3 }), () => watched({ a: 1, b: 2 }),
    () => changed(Object.create(null), o => ((o.q = 1), (o.b = 2))), () => changed(Object.create({ b: 3 }), o => (o.q = 1)),
  ],
  getter: [
    () => withGetter(method), (n = below(3)) => withGetter(() => n), () => withGetter(other), (n = below(3)) => withGetter(() => -n), () => withGetter(undefined, 1),
    () => ({ a: 1, get g() { return this.a; }, m: method }), () => ({ a: 1, get g() { return 2; }, m: other }), () => ({ a: 1, set g(x) {}, m: Base }),
    () => new Base(), () => new Derived(), () => Object.create(withGetter(other)), () => ({ a: 1, b: 2, m: method, g: 3 }), () => withGetter(method.bind({ a: 5 })),
  ],
  list: [
    () => [1, 2, 3], () => new Array(40), () => [{}, [], {}], () => [], () => [undefined], () => [1, , 3], () => changed([1, 2], l => (l[3e9] = 1)), () => changed([1], l => (l.length = 3e9)),
    () => Object.freeze([1, 2]), () => accessor([1, 2], 2, 3), () => listOf(1, 2), () => new Uint8Array(3), () => Object.setPrototypeOf([1, , 3], [4, 5, 6, 7]),
  ],
  callee: [() => (...all) => all, () => (a, b) => [a, b], () => Array.of.bind(Array, 0), () => Object.assign(() => 0, { apply: (self, list) => [list.length, list[0]] })],
};
function neighbor(family, first, count) {
  const all = NEIGHBORS[family];
  return all[(first + below(isTraining || below(2) ? count : all.length)) % all.length]();
}
const KINDS = Object.keys(INPUTS);
/** Training mostly has one way to make each argument. The test has that too, so that guesses both hold and fail. */
function input(kind, place, round, surprise) {
  seedWith(place, -2);
  if (!INPUTS[kind]) kind = KINDS[below(KINDS.length)];
  const ways = [below(below(4) ? 2 : 99), below(99), below(99)].slice(0, below(5) ? 1 : 3);
  seedWith(place, round);
  let way = ways[below(ways.length)];
  if (below(100) < surprise) {
    way = below(999);
    if (!below(5)) kind = KINDS[below(KINDS.length)];
  }
  return INPUTS[kind][way % INPUTS[kind].length]();
}
function replace(holder, key) {
  const original = holder[key];
  holder[key] = function (a, b) {
    return Reflect.apply(original, note("own " + String(key), this), arguments);
  };
}
const hidden = (o, key, value) => Object.defineProperty(o, key, { value, writable: true, configurable: true });
/** Changes to built-ins, which a sealed program cannot make. */
const CHANGES = [
  () => {
    hidden(Array.prototype, 1, "inherited");
    Object.defineProperty(Array.prototype, 37, {
      set(x) {
        const value = x === mark ? "set" : x;
        Object.defineProperty(this, 37, { value, writable: true, enumerable: true, configurable: true });
      },
    });
  },
  () => hidden(Array.prototype, "e", 6) && hidden(String.prototype, "a", 7) && hidden(Number.prototype, "m", method),
  () => replace(Object.getPrototypeOf([][Symbol.iterator]()), "next"),
  () => hidden(Object.getPrototypeOf([][Symbol.iterator]()), "return", () => note("return", {})),
  () => replace(Object.getPrototypeOf(new Map()[Symbol.iterator]()), "next"),
  () => (replace(Function.prototype, "apply"), replace(Function.prototype, "call")),
  () => replace(Array.prototype, Symbol.iterator),
  () => hidden(Object.prototype, "e", 8) && hidden(Object.prototype, 17, "inherited"),
  () => ["push", "slice", "map", "some", "includes"].forEach(key => replace(Array.prototype, key)),
  () => (replace(Math, "max"), replace(Object, "keys"), replace(String.prototype, "charCodeAt")),
];
function test(seed, rounds, kinds, isAsync, run, usesLibrary) {
  cases.push({ seed, rounds, kinds, isAsync, run, usesLibrary });
}
if (String(Object) !== "source") Function.prototype.toString = () => "source";
async function main(plan, print, isSpoiled) {
  Error.prototype.toString = () => "error";
  process.on("unhandledRejection", caught);
  startsEngine = plan.seed === 2;
  isTraining = !plan.seed;
  // A program only asks its proxies for those that it names.
  garbage = [Symbol.isConcatSpreadable, Symbol.match, Symbol.replace, Symbol.split];
  // The system library would notice the change if the engine started later.
  if ((hasChanged = plan.change > 1))
    await new Promise(resolve => setImmediate(resolve, new ArrayBuffer(0, { maxByteLength: 1 })));
  if (plan.change >= 0) CHANGES[plan.change]();
  for (let n = plan.from; n < cases.length; n++) {
    const { seed, rounds, kinds, isAsync, run, usesLibrary } = cases[n];
    // The system library reports rejections and errors of BigInts, and uses the built-ins as they are.
    const count = plan.limits
      ? plan.limits[n]
      : !plan.seed
        ? rounds
        : hasChanged && usesLibrary
          ? 0
          : kinds.length < 10
            ? 160
            : 40;
    let [round, text] = [0, ""];
    known = new Map();
    for (; round < count; round++) {
      isQuiet = true;
      const surprise = plan.seed ? (round % 4) * (kinds.length < 10 ? 30 : 15) : 0;
      // Now and then, all arguments are equal.
      const first = plan.seed && round % 11 === 10 && kinds.length < 10 ? 0 : undefined;
      const args = kinds.map((_, k) =>
        input(kinds[first ?? k], seed * 16 + (first ?? k), plan.seed * 256 + round, surprise),
      );
      isQuiet = !plan.seed && round > 7;
      trace = "";
      hook = undefined;
      if (isAsync && below(2))
        for (let k = 0, p = Promise.resolve(); k < 8; k++) p = p.then(() => void (trace += "tick "));
      try {
        const result = Reflect.apply(run, undefined, args);
        if (isAsync) result.then(log, e => log(caught(e))).catch(caught);
        else log(result);
      } catch (e) {
        try {
          log([caught(e)]);
        } catch {}
      }
      if (isAsync) await new Promise(resolve => setImmediate(resolve));
      try {
        log(args);
      } catch {}
      hook = undefined;
      if (isSpoiled?.()) break;
      text += trace + "\t";
    }
    await new Promise(resolve => setImmediate(resolve));
    isSpoiled?.();
    print(isSpoiled ? "" + round : JSON.stringify(text));
  }
}
