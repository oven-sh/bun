// Values of every kind, for the programs beside this file.

const custom = Symbol.for("nodejs.util.inspect.custom");
const range = (length, make = n => n) => Array.from({ length }, (_, n) => make(n));
const circular = o => Object.assign(o, { self: o });
/** Plain Bun shows the source around a frame that it knows. */
export const placed = (error, fields) =>
  Object.assign(
    error,
    { stack: "Error\n    at f (/a/b.js:1:2)\n    at new C (/a/c.js:3:4)\n    at async g (d.js:5:6)\n    at /e.js:7:8" },
    fields,
  );

// Once the engine has started, these would be its own.
const SHARED = [
  new SharedArrayBuffer(2),
  new BigInt64Array(new SharedArrayBuffer(8)),
  new BigUint64Array(new SharedArrayBuffer(8 * 514)),
];

export function ordinaryValues() {
  class Point {
    #hidden = 1;
    x = 1;
    y = { z: [1] };
    get both() {}
    set both(_) {}
    get read() {}
    set written(_) {}
    move() {}
    [Symbol.iterator]() {}
    async later() {}
    static make() {}
  }
  class Methods {
    [Symbol("first")]() {}
    second() {}
  }
  class Empty {}
  class Secret {
    #a = 1;
    a() {}
  }
  const chain = (length, make) => range(length).reduce((parent, n) => Object.setPrototypeOf(make(n), parent), {});
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  const rejected = Promise.reject(1);
  rejected.catch(() => {});
  const nested = make => range(6).reduce(make, 1);
  // prettier-ignore
  return [
    undefined, null, true, 0, -0, 1.5, -1e21, 1e-7, NaN, -Infinity, 10n, -(2n ** 70n), Symbol(), Symbol("a b"), Symbol.iterator,
    "", "text", "a\"b'c\\\n\t\0\x1b\x7f\b\f\v", "é\x80\xa0\xad", "日本\x1b\u2028\ufeff", "😀", "\ud800", "%s", "x".repeat(100),
    {}, { a: 1 }, { "a-b": 1, "": 2, 1: 3, é: 4, 日本: 5, '日"本': 6, $_: 7, "a\nb": 8, "1a": 9, [Symbol("s")]: 1, [Symbol()]: 2 },
    { [Symbol("s")]: 1, a: 2 }, { [Symbol("s")]: 1, get a() {} }, { constructor: 1, a: 1 }, { constructor: Point }, { ["__proto__"]: 1 },
    { [Symbol.toStringTag]: "Tag" }, { [Symbol.toStringTag]: "Tag", a: 1 }, { __esModule: true }, { toJSON: () => 1 }, { length: 1, 0: 1 },
    Object.create(null), { __proto__: null, a: 1 }, Object.create({ a: 1 }), Object.create(Object.create(null)), Object.freeze({ a: [] }),
    Object.defineProperty({}, "a", { value: 1 }), Object.defineProperty({ __proto__: { a: 1, b: 2 }, c: 3 }, "a", { value: 1 }),
    chain(9, n => ({ ["p" + n]: n })), chain(9, n => ({ get ["p" + n]() {} })), chain(9, n => (n % 3 ? {} : { ["p" + n]: n })), chain(3, n => ({ [n]: n })),
    new Point(), new (class extends Point {})(), new (class Sub extends Point { a = 1; move() {} })(), new Methods(), new Empty(), new Secret(),
    Object.assign(new Methods(), { a: 1 }), Point.prototype, new (class { get [Symbol.toStringTag]() { return "Got"; } })(), new (function Old() { this.a = 1; })(),
    Point, class {}, class extends Point {}, class Sub extends Point {}, class Failure extends Error {}, class Plain extends function f() {} {}, class Named extends Map {},
    function named() {}, function () {}, () => {}, async function a() {}, async () => {}, function* g() {}, async function* h() {}, errors.bind(null), errors.bind().bind(),
    Object.assign(function f() {}, { a: 1 }), Object.assign(() => {}, { displayName: "Shown" }), Object.setPrototypeOf(function bare() {}, null),
    String, Number, Object, Array, Date, Symbol, Promise, TypeError, Uint8Array, Buffer, Math.max, parseInt, [].map, console.log,
    [], [1], [1, "a", null], [[]], [{}], [{ a: 1 }, 2], [1, { a: 1 }], [, 1], [1, , 2], [1, , , 2, , ,], [,], new Array(20), range(10), range(11), range(100), range(101), range(150, String),
    range(8, n => "word".repeat(n)), range(30, n => ({ n })), range(12, n => [n]), Object.assign([1], { a: 1, [Symbol("s")]: 2, b: [3] }), Object.assign([], { a: 1 }),
    Object.assign(range(100), { 200: 1 }), Object.assign([], { 4e9: 1 }), new (class List extends Array {})(1, 2), /(?<n>a)(b)?/.exec("a"), [/a/, 1], [new Number(1), 1],
    Object.defineProperty([1], "a", { get() {}, enumerable: true }), (function () { return arguments; })(1, "a"), (function () { return arguments; })(),
    new Map(), new Map([[1, "a"], [{ a: 1 }, [1]]]), new (class Sub extends Map {})([["a", 1]]), new Set(), new Set([1, "a", { a: 1 }]), new WeakMap(), new WeakSet([Point]),
    new Date(0), new Date(NaN), new Date(8.64e15), /a\/[b]/gi, new RegExp(""), /日/u, new String("a"), new String(""), new String("日"), new Number(-0), new Boolean(false),
    new (class Sub extends Number {})(1), new (class Sub extends Boolean {})(1), Object(1n), new WeakRef(Point),
    new Promise(() => {}), Promise.resolve(1), rejected, (function* () {})(), (async function* () {})(), "a"[Symbol.iterator](),
    new Proxy({ a: 1 }, { get() { throw 1; }, ownKeys() { throw 1; } }), new Proxy(new Proxy([1], {}), {}), new Proxy(range, {}), proxy,
    Buffer.alloc(0), Buffer.from("abc"), Buffer.alloc(51), Buffer.from([255]), new Uint8Array(0), new Uint8Array(513), new Uint8Array(600), new Int16Array([-1, 2]),
    new Float32Array([0.1, -0, NaN]), new Float64Array([1e21, -0, Infinity]), ...SHARED, new Uint8ClampedArray(1),
    new ArrayBuffer(0), new ArrayBuffer(3), new DataView(new ArrayBuffer(4), 1), new (class Sub extends Uint16Array {})(1),
    circular({}), circular([1]), circular(new Point()), (map => map.set(map, map))(new Map()), (set => set.add(set))(new Set()), [range, range],
    nested(a => ({ a })), nested(a => [a]), nested(a => new Map([[1, a]])), nested(a => new Set([a])), nested(a => Object.assign(new Empty(), { a })),
    { [custom]: () => "a\nb" }, { [custom]: () => ({ a: 1 }) }, { a: 1, [custom]() { return this; } }, { [custom]() {} }, { [custom]: 1 },
    { [custom]: (depth, options, inspect) => [depth, options.depth, options.colors, options.stylize("a", "number"), inspect({ a: "b" }), Object.keys(options)].join() },
    Object.assign(() => {}, { [custom]: () => "function" }), new (class { [custom]() { return 1; } })(),
  ];
}

export function errors() {
  class Unnamed extends Error {}
  class Named extends RangeError {
    name = "Named";
    status = 404;
  }
  function Old(message) {
    this.message = message;
  }
  Old.prototype = Object.create(Error.prototype, { constructor: { value: Old } });
  const error = (fields, ...args) => placed(new Error(...args), fields);
  const looped = error({}, "first", { cause: 1 });
  looped.cause = error({}, "second", { cause: looped });
  // prettier-ignore
  return [
    error({}), error({}, "a"), error({}, "a\nb"), error({}, "日本"), error({ name: "" }), error({ name: "" }, "a"), error({ name: 1 }, "a"), error({ name: {} }, "a"),
    error({ message: 1 }), error({ message: { toString: () => "b" } }), error({ message: undefined }), error({ message: Symbol() }),
    placed(new TypeError("a")), placed(new SyntaxError("a")), placed(new RangeError()), placed(new Unnamed("a")), placed(new Named("a")), new Old("a"), Object.create(TypeError.prototype),
    error({ code: "ECODE" }, "ECODE: it failed"), error({ code: "ECODE" }, "ECODE: a"), error({ code: 1 }, "a"), error({ code: "日" }, "a"), error({ code: 'a"b' }, "a"),
    error({ a: 1, aVeryLongNameIndeed: "b", [Symbol("s")]: null, "": 1, 0: 1, f() {}, code: "C" }, "a"), error({ a: { b: { c: { d: 1 } } }, list: [[[1]]] }, "a"),
    error({ text: Buffer.from("a\nb"), bytes: Buffer.from([255]), own: { [custom]: () => "custom" } }, "a"), error({ a: Symbol("s"), b: 1n, c: undefined }, "a"),
    Object.defineProperty(error({}, "a"), "got", { get: () => 1, enumerable: true }), Object.defineProperty(error({}), "message", { get() { throw 1; } }),
    error({}, "a", { cause: "text" }), error({}, "a", { cause: error({ b: 1 }, "b") }), error({ cause: error({}, "b") }, "a"), error({ cause: { a: 1 } }, "a"),
    error({ inner: error({ innermost: error({}, "c") }, "b") }, "a"), error({ list: [error({}, "b")] }, "a"), circular(error({}, "a")), looped,
    range(12).reduce((cause, n) => error({}, `${n}`, { cause })), error({ [custom]: () => "custom" }, "a"),
    placed(new AggregateError([], "none")), placed(new AggregateError([error({}, "a"), "text", 1, { message: "m", name: "N" }, [1], Symbol("s"), null], "all")),
    range(4).reduce(inner => placed(new AggregateError([inner], "all")), error({}, "a")), error({}, "a", { cause: placed(new AggregateError([error({}, "b")], "all")) }),
  ];
}

// A piece of a wide string counts twice towards the width of a line.
console.log([["日", "x".repeat(50)].join().slice(process.argv.length), "next"]);
