import { fresh, NUMBERS, ODD, steps, table } from "./show.mjs";

const watched = (name, target) =>
  new Proxy(target, new Proxy({}, { get: (_, trap) => void steps.push(`${name}.${trap}`) }));

function numbers() {
  const texts = ["1.5e3x", "-0", ".5", "0x1f", "1_0", "\u20281", "-Infinity!", "1e", "9".repeat(400)].map(fresh);
  const all = [...NUMBERS, ...ODD, ...texts, -(2 ** 53), 1 - 2 ** 53, [4], new Date(4)];
  table("Math", x => [Math.tan(x), Math.asin(x), Math.acos(x), Math.atan(x), Math.log2(x), Math.log10(x)], all);
  table("sign", x => [Math.sign(x), Math.hypot(x), Math.hypot(x, 1, 2), Math.atan2(x)], all);
  table("two", (x, y) => [Math.atan2(x, y), Math.hypot(x, y)], all, all);
  table("Number", x => [Number(x), Number(), Number(x, 1), typeof new Number(x), [x].map(Number)], all);
  table("parseFloat", x => [parseFloat(x), Number.parseFloat(x), parseFloat()], all);
  table("parseInt", (x, radix) => parseInt(x, radix), [...NUMBERS, -0.5, 1e15 - 0.125, NaN], [undefined, 10, 16, 0]);
  table("isSafeInteger", x => Number.isSafeInteger(x), all);
  table("fromCodePoint", x => [String.fromCodePoint(x), String.fromCodePoint(x, x)], [...all, 0xd800, 0x110000]);
  const drawn = Array.from({ length: 1000 }, () => Math.random());
  console.log(
    new Set(drawn).size,
    drawn.every(x => x >= 0 && x < 1),
  );
}

function strings() {
  const texts = ["", "a", "A", "b", "a10", "a9", "\xe4", "a\u0308", "\u3042", "z".repeat(9000) + fresh("ab")];
  table("localeCompare", (a, b) => a.localeCompare(b), texts, [...texts, ...ODD]);
  table(
    "locales",
    (a, b) => [a.localeCompare(b, "sv"), a.localeCompare(b, undefined, { numeric: true })],
    texts,
    texts,
  );

  const patterns = [/a/, /\d/g, /a/y, /9/y, /(?<n>b)$/d, /\p{L}/u, new RegExp(fresh("a.")), "a.", undefined, 1];
  patterns.push(Object.assign(/a/, { exec: () => ({ index: 7 }) }), { [Symbol.search]: text => text.length });
  /first/.test("first");
  table(
    "search",
    (re, index, text) => {
      if (re instanceof RegExp) re.lastIndex = index;
      return [text.search(re), re?.lastIndex, RegExp.lastMatch];
    },
    patterns,
    [0, 1, -0, "1"],
    texts,
  );
  table("frozen", re => "ba".search(Object.freeze(re)), [/a/, /a/g, /a/y, Object.assign(/a/, { lastIndex: 1 })]);

  const bytes = Buffer.from("--a\xe9\u3042\u{1f600}z").subarray(2);
  const positions = [undefined, 0, -0, 2, 2.5, -1, 100, 2 ** 32, NaN, Infinity, null, "3"];
  const encodings = [undefined, "utf8", "utf-8", "latin1", fresh("utf8"), "hex", "ascii"];
  table("Buffer", (encoding, from, to) => bytes.toString(encoding, from, to), encodings, positions, positions);
  const others = [Buffer.alloc(0), Buffer.alloc(70000, "ab"), Buffer.from("\ufeffa"), new Uint8Array([97, 255])];
  table("bytes", (x, encoding) => bytes.toString.call(x, encoding), others, encodings);
  function conversions(length, from) {
    const order = [];
    const noted = x => ({ [Symbol.toPrimitive]: () => (order.push(x), x) });
    return [Buffer.alloc(length).toString(noted("hex"), noted(from), noted(2)), order];
  }
  table("conversions", conversions, [0, 3], [1, 3, 3.5, 4]);
}

function lists() {
  class List extends Array {}
  const makers = [
    () => [],
    () => [1, "two", { three: 3 }],
    () => [1, , 3, ,],
    () => Array.from({ length: 14 }, (_, n) => fresh("n" + n)),
    () => Array.from({ length: 70 }, (_, n) => n),
    () => Object.freeze([1, 2]),
    () => Object.assign([1, 2], { [Symbol.isConcatSpreadable]: false }),
    () => List.of(1, 2),
    () => /(a)/.exec("a"),
  ];
  table("concat", (a, b) => [a().concat(b()), a().concat(b()) instanceof List], makers, [...makers, () => 1]);
  const words = ["", "a", "ab", "ba", "\u6261\u6463", "sixteen letters.", "sixteen letters!", "seventeen letters"];
  const forms = [words, words.map(fresh), words.map(word => fresh("\u3042" + word).slice(1)), [[1, 2], 2n, , "ab"]];
  table("indexOf", (list, x) => [list.indexOf(x), list.includes(x)], forms, [...forms.flat(), fresh("cd"), 1n + 1n]);
  const places = [0, 1, -1, 3, 100, NaN, undefined];
  for (const items of [[], [{}], [undefined, fresh("second")], [1, 2, 3]])
    table(
      "splice",
      (make, from, count) => {
        const list = make();
        return [list.splice(from, count, ...items), list];
      },
      makers,
      places,
      places,
    );
  const sorted = [];
  for (let n = 0; n < 3000; n++) {
    sorted.splice(-(n % 60), n % 3 ? 0 : 1, { n }, [n]);
    if (n % 5 === 0) sorted.splice(sorted.length - 2, 0, sorted.shift());
  }
  console.log(JSON.stringify(sorted));
}

function objects() {
  const sources = [
    () => ({ a: 1, b: fresh("two") }),
    () => ({ b: 3, 1: 4, [Symbol.iterator]: 5 }),
    () => ({
      get a() {
        return (steps.push("get"), Object.assign({}, { x: 1 }, null, { y: 2 }));
      },
    }),
    () => JSON.parse('{ "__proto__": { "inherited": 1 } }'),
    () => watched("source", { c: 1 }),
    () => [7],
    ...[undefined, null, 1, true, "ab", 5n].map(x => () => x),
  ];
  const targets = [
    () => ({}),
    () => ({ b: 0, z: 0 }),
    () => Object.create(null),
    () => Object.freeze({ a: 0 }),
    () => ({
      set a(x) {
        steps.push("set", Math.max(1, 2, 3, 4, 5));
      },
    }),
    () => watched("target", {}),
    () => [],
    () => null,
  ];
  table("assign", (to, a, b) => Object.assign(to(), a(), b()), targets, sources, sources);
  table(
    "assign more",
    (to, a) => [
      Object.assign(to()),
      Object.assign(to(), a(), null, { d: 1 }),
      Object.assign(to(), {}, a(), 1, { e: 1 }),
    ],
    targets,
    sources,
  );

  const all = [{}, Object.prototype, Array.prototype, [], () => {}, new Map(), watched("proxy", {}), Math, ...ODD];
  table("create", x => Object.getPrototypeOf(Object.create(x)) === x, all);
  table("create with", x => Object.create({}, x), [undefined, null, 1, { a: { value: 1 } }]);
  table("getPrototypeOf", x => [null, Object.prototype].indexOf(Object.getPrototypeOf(x)), all);
  const keys = ["constructor", "isPrototypeOf", "__proto__", "missing", "0", fresh("toString"), Symbol.iterator];
  table("hasOwn", key => [Object.hasOwn(Object.prototype, key), Object.prototype.hasOwnProperty(key)], keys);
}

setTimeout(() => [numbers, strings, lists, objects].forEach(f => f()));
