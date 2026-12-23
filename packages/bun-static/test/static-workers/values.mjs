// Functions that make messages.
class Point {
  #hidden = 1;
  x = 1;
  y = 2.5;
  get z() {
    throw new Error("it is not an own property");
  }
}

const times = (count, f) => Array.from({ length: count }, (_, n) => f(n));

export const plain = [
  () => [undefined, null, true, false, 0, -0, 1.5, NaN, -Infinity, 2 ** 31, -(2 ** 31), 2 ** 53],
  () => ["", "a", "é", "あ", "\ud800", "x".repeat(127), "y".repeat(128), "あ".repeat(5000), "z".repeat(70000).slice(3)],
  () => [0n, -1n, 2n ** 200n, -(2n ** 64n)],
  () => times(300, n => ({ id: n, name: "row" + n, tags: ["a", "b"], ["key" + (n % 20)]: n / 3 })),
  () => Object.fromEntries(times(3000, n => ["key" + n, n])),
  () => [
    { b: 1, 2: 2, 1: 3 },
    { 0: 1, a: 2 },
    { a: 1, "-1": 2 },
    { [Symbol()]: 1, a: 2 },
    { __proto__: null, a: 1 },
    {},
  ],
  () => [JSON.parse('{"__proto__":{"a":1},"constructor":2}'), JSON.parse('{"__proto__":3,"constructor":4}')],
  () => [new Point(), new Point(), Object.freeze({ a: 1 }), Object.defineProperty({ a: 1 }, "b", { value: 2 })],
  () => [[1, , 3], Array(5), Object.assign([1], { extra: 2 }), "ab".match(/(?<n>b)/), Object.freeze([1, 2])],
  () => {
    const [o, map, text] = [{}, new Map(), "t".repeat(500)];
    return Object.assign(o, { o, list: [o, map, text, text], map: map.set(o, map), set: new Set([o, 1]) });
  },
  () => [Object.assign(new Map([[1, 2]]), { a: 1 }), new (class extends Set {})([1]), new Date(5), new Date(NaN)],
  () => [/a/gu, Object(1), Object("s"), Object(false), Object(3n)],
  () => [Int8Array, Uint8ClampedArray, Uint16Array, Float32Array, Float64Array].map(C => C.of(1, 2, 300)),
  () => [
    new Uint8Array(0),
    new ArrayBuffer(0),
    Buffer.from("abc"),
    new Int32Array(100000).fill(7),
    BigInt64Array.of(-1n),
  ],
  () => {
    const { buffer } = Uint8Array.from(times(32, n => n));
    return [buffer, new Int16Array(buffer, 2, 3), new DataView(buffer, 1, 2), new BigUint64Array(buffer, 8, 1)];
  },
  () => {
    let count = 0;
    const get = () => ++count;
    return [
      Object.defineProperty({}, "a", { get, enumerable: true }),
      Object.defineProperty([], 0, { get, enumerable: true }),
    ];
  },
  () => times(1000, n => n).reduce(inner => ({ inner: [inner] }), null),
  () => [
    new Error("a"),
    new TypeError("b", { cause: 1 }),
    Object.assign(new (class extends RangeError {})(), { code: 1 }),
  ],
  () => () => {},
  () => ({ a: [Symbol()] }),
  () => new Proxy({}, {}),
  () => new WeakMap(),
  () => Promise.resolve(),
  () => new MessageChannel().port1,
];

export const ofEngine = [
  () => [new Blob(["abc"], { type: "text/plain" }), new File(["d"], "name", { lastModified: 1 })],
  () => new DOMException("message", "AbortError"),
  () => [new Float16Array([1.5]), new Uint8Array(new ArrayBuffer(2, { maxByteLength: 4 }))],
  () => process.getBuiltinModule("node:crypto").createSecretKey("secret"),
  () => new Intl.NumberFormat("en").formatToParts(1.5),
  () => new URL("http://a/"),
  () => new Response(),
  () => new WeakRef({}),
  () => ({ [Symbol.toStringTag]: "Tag", a: 1 }),
];

/** All that a copy keeps, including which objects are the same. */
export function describe(x, seen = new Map()) {
  if (typeof x === "string") return x.length > 50 ? x.length + ":" + x.slice(-3) : JSON.stringify(x);
  if (Object(x) !== x) return Object.is(x, -0) ? "-0" : typeof x + " " + x;
  if (seen.has(x)) return "#" + seen.get(x);
  seen.set(x, seen.size);
  const parts = (() => {
    if (x instanceof Error) return [x.name, x.message, typeof x.stack, x.cause, x.code];
    if (x instanceof ArrayBuffer) return [x.byteLength, x.resizable, new Uint8Array(x).slice(0, 40).join()];
    if (ArrayBuffer.isView(x)) return [x.byteOffset, x.byteLength, x.buffer];
    if (x instanceof Blob) return [x.size, x.type, x.name];
    const own = Reflect.ownKeys(x).flatMap(key => [key, ...Object.values(Object.getOwnPropertyDescriptor(x, key))]);
    if (x instanceof Map || x instanceof Set) return [...x, ...own];
    return [x instanceof RegExp ? String(x) : x.valueOf(), ...own];
  })();
  return Object.getPrototypeOf(x).constructor.name + "(" + parts.map(part => describe(part, seen)) + ")";
}
