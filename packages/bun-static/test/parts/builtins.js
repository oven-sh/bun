// Each built-in that has a shortcut, with operands on both sides of what that takes.

import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { statSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import { isDeepStrictEqual, types } from "node:util";

let seed = 1;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[random(list.length)];
const made = text => [...text].join("");
const symbol = Symbol("s");
function show(x, depth = 0) {
  if (typeof x === "string") return `"${[...x].map(c => (c > "~" || c < " " ? c.codePointAt(0) : c)).join("")}"`;
  if (typeof x === "function") return "function";
  if (Object(x) !== x) return Object.is(x, -0) ? "-0" : String(x);
  if (depth > 3) return "...";
  if (x instanceof Map || x instanceof Set) return x.size + show([...x], depth + 1);
  const member = key => {
    const d = Object.getOwnPropertyDescriptor(x, key);
    return `${String(key)}${+d.enumerable}${+d.configurable}${d.writable ?? typeof d.get + typeof d.set}:${show(d.value, depth + 1)}`;
  };
  return `{${Reflect.ownKeys(x).map(member)}}`;
}
function check(name, f, ...makers) {
  for (let n = 0; n < 250; n++) {
    const args = makers.map(make => make());
    const before = show(args);
    try {
      console.log(name, before, show(f(...args)), show(args) === before || show(args));
    } catch (error) {
      console.log(name, before, error.name);
    }
  }
}
const piece = () =>
  pick(["", "a", "b", "ab", "A", " ", "/", "é", "€", "\n", '"', "\\", "😀", "\ud800", "\x01", "0123456789abcdefg"]);
const text = () => Array.from({ length: random(6) }, piece).join("");
const position = () => pick([undefined, 0, -0, 1, 2, 1.5, -1, -0.5, -3, 20, NaN, Infinity, -Infinity, null, "1"]);
const primitive = () => pick([position(), piece(), made("ab"), true, false, 1e21]);
const key = () => pick(["a", "b", "c", made("a"), made("unheard") + "of", "0", "7", "-1", "4000000000", "", symbol]);
function list(item = primitive) {
  const out = Array.from({ length: pick([0, 1, 2, 3, 5, 31]) }, item);
  return pick([
    () => out,
    () => out,
    () => (delete out[1], out),
    () => Object.freeze(out),
    () => Object.assign(out, { extra: 1 }),
  ])();
}
function record(item = primitive) {
  const out = pick([
    {},
    {},
    { b: 1, a: 2 },
    Object.create(null),
    Object.create({ c: 1 }),
    new (class {
      #hidden = 1;
    })(),
  ]);
  for (let n = random(5); n--;) {
    const [name, x] = [key(), item()];
    if (!random(9)) delete out[name];
    else
      Object.defineProperty(out, name, {
        ...(random(8) ? { value: x, writable: true } : { get: () => x }),
        enumerable: !!random(8),
        configurable: true,
      });
  }
  return out;
}
const tree = (depth = 0) =>
  depth > 1
    ? primitive()
    : pick([
        text,
        primitive,
        () => list(() => tree(depth + 1)),
        () => record(() => tree(depth + 1)),
        () => record(() => tree(depth + 1)),
        () => pick([new Date(0), new Number(1), symbol, tree, { toJSON: k => k }]),
      ])();

check(
  "search",
  (s, t, n) => [
    s.includes(t, n),
    s.indexOf(t, n),
    s.lastIndexOf(t, n),
    s.startsWith(t, n),
    s.endsWith(t, n),
    s.split(t),
    s.replace(t, "-"),
    s.replaceAll(t, "$&$&"),
  ],
  text,
  piece,
  position,
);
check(
  "slices",
  (s, m, n) => [
    s.slice(m, n),
    s.substring(m, n),
    s.charAt(m),
    s.charCodeAt(m),
    s.codePointAt(m),
    s.trim(),
    s.toLowerCase(),
    s.toUpperCase(),
    s.isWellFormed(),
  ],
  text,
  position,
  position,
);
const pattern = () =>
  Object.assign(
    pick([
      /a/,
      /a*/g,
      /(a)|(b)/,
      /\w/y,
      /(?<x>b)/g,
      /$/g,
      new RegExp(made("[ab]+"), "gi"),
      new RegExp(made("(é)?."), ""),
    ]),
    { lastIndex: pick([0, 0, 1, 99]) },
  );
check(
  "patterns",
  (re, s, t) => [
    re.test(s) && [RegExp.$1, RegExp.lastMatch],
    re.lastIndex,
    re.exec(s),
    s.match(re),
    s.replace(re, t),
    s.replace(re, "[$1]"),
    s.replace(re, x => x.length),
  ],
  pattern,
  text,
  piece,
);
check(
  "arrays",
  (a, x, m, n) => [
    a.at(m),
    a.slice(m, n),
    a.includes(x),
    a.indexOf(x),
    a.join("€"),
    Array.from(a),
    [...a],
    new Set(a),
    Array.isArray(x),
  ],
  list,
  primitive,
  position,
  position,
);
check(
  "joins",
  (a, s) => a.join(s),
  () => list(text),
  piece,
);
check(
  "order",
  (a, b) => [a.shift(), a.sort(), b.sort(), [...a.entries()], Number.isFinite(b[0]), Math.max(b[0], 1, b[1])],
  () => list(text).slice(),
  () => list().slice(),
);
check(
  "typed",
  (C, x, m, n) => [...new C(7).fill(x, m, n), new Int32Array(3).fill(x)[m], new Uint16Array(3).fill(x)[n]],
  () => pick([Uint8Array, Int16Array, Float32Array, Float64Array]),
  primitive,
  position,
  position,
);
const path = () => Array.from({ length: random(6) }, () => pick(["/", "/", "/a", ".", "..", "é"])).join("");
check("paths", (a, b) => [normalize(a), join(a, b), resolve("/c/d", a, b), resolve(`/${a}`)], path, path);
check("changes", (a, b) => [a.push(1, ...b), a.pop(), a.pop()], list, list);
for (const name of [
  "forEach",
  "some",
  "every",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "map",
  "filter",
  "flatMap",
])
  check(
    name,
    (a, how) => {
      const seen = [];
      return [
        a[name](function (x, n, all) {
          seen.push(n, this);
          if (how === 1) all.pop();
          if (how === 2 && n) null.x;
          return how === 3 ? [x, , n] : how === 4 ? new Proxy([x], {}) : x;
        }, symbol),
        seen,
      ];
    },
    list,
    () => random(7),
  );
check(
  "objects",
  (o, k) => [
    Object.keys(o),
    Object.values(o),
    Object.entries(o),
    Object.hasOwn(o, k),
    {}.hasOwnProperty.call(o, k),
    k in o,
    o[k],
    !Object.getPrototypeOf(o),
    Object.freeze(o),
  ],
  record,
  key,
);
check(
  "copies",
  (o, p) => [
    { ...o },
    { c: 0, ...o, ...p, b: 5 },
    { get a() {}, ...o },
    (({ a, c, ...rest }) => rest)(o),
    Object.assign(p, o),
  ],
  record,
  record,
);
check(
  "getters",
  n => {
    const o = {
      get a() {
        return [() => delete o.b, () => delete o.c, () => (o.d = o.b = 9), () => null.x][n]();
      },
      b: 1,
      c: 2,
    };
    return { z: 0, ...o };
  },
  () => random(4),
);
check(
  "define",
  (o, k, d) => Object.defineProperty(o, k, d),
  record,
  key,
  () =>
    Object.fromEntries(
      list(() => [
        pick(["value", "get", "set", "writable", "enumerable", "configurable"]),
        pick([undefined, 1, pick]),
      ]).filter(Boolean),
    ),
);
check(
  "stringify",
  (x, gap) => JSON.stringify(x, null, gap),
  tree,
  () => pick([undefined, 0, 2, 12, "\t"]),
);
check(
  "parse",
  s => JSON.parse(s),
  () => {
    const s = JSON.stringify(tree(), null, random(2)) ?? '{"a":1,"__proto__":-0.5E+1,"a":"\\u20aC\\/"}';
    const at = random(s.length);
    return random(3) ? s : s.slice(0, at) + pick(["", ",", "0", "\\", "e", "-", "."]) + s.slice(at + 1);
  },
);
check(
  "conversions",
  (x, y) => [String(x), Boolean(x), Math.max(x, y), Math.min(x, y), Math.floor(x), Math.imul(x, y)],
  primitive,
  primitive,
);
function target(a, b, ...rest) {
  return { self: new.target ? new.target === target : this, a, b, rest };
}
check(
  "calls",
  (a, b) => {
    const f = target.bind(...a);
    return [
      f.name,
      f.length,
      f.bind().name,
      f(...b),
      new f(...b),
      f.apply(1, b),
      target.call(...b),
      Reflect.apply(target, 2, b),
      Object.create(target.prototype) instanceof f,
    ];
  },
  list,
  list,
);
check(
  "equality",
  (a, b) => [isDeepStrictEqual(a, b), isDeepStrictEqual([a, { b }], [a, { b }]), types.isProxy(a)],
  tree,
  tree,
);

for (const C of [
  Map,
  Set,
  class extends Map {
    own = 1;
  },
]) {
  const [table, cursors] = [new C(), []];
  for (let n = 0; n < 4000; n++) {
    const k = pick([primitive(), random(60), `k${random(60)}`, BigInt(random(3)), pick]);
    const op = random(20);
    if (op < (n & 512 ? 2 : 10)) table.add ? table.add(k) : table.set(k, [n]);
    else if (op < 13) table.delete(op & 1 ? k : table.keys().next().value);
    else if (op < 14) random(30) ? (cursors[random(4)] = table[pick(["keys", "values", "entries"])]()) : table.clear();
    else console.log(show([table.size, table.has(k), table.get?.(k), cursors[random(4)]?.next()]));
  }
  table.forEach((value, k) => console.log(show([value, k])));
}

for (let n = 0; n < 2000; n++) {
  if (n === 1900) globalThis.Math = { floor: () => "replaced" };
  if (n === 1950) process.env.LATE = "set";
  if (n === 1975) delete process.env.LATE;
  console.log(Math.floor(n / 2), process.env.LATE, "LATE" in process.env, Object.hasOwn(process.env, "LATE"));
}

const dictionaries = Array.from({ length: 50000 }, () => {
  const o = { a: 0, b: 1, c: 2, d: 3, e: 4, f: 5, g: 6, h: 7, i: 8, j: 9 };
  return (delete o.a, o);
});
// Nothing else holds the operand.
while (dictionaries.length) if (!Object.hasOwn(dictionaries.pop(), "j")) console.log("lost");
const below = Object.create([1, 2]);
console.log("length" in below, below.length);

// Functions that are inlined, and that use a variable of a block or "super".
let inBlock;
{
  const settings = { step: random(1) + 3 };
  inBlock = { add: n => n + settings.step };
}
const heir = {
  __proto__: { twice: n => 2 * n },
  twice(n) {
    return super.twice(n);
  },
};
console.log(
  Array.from({ length: 3000 }, (_, n) => heir.twice(inBlock.add(n))).at(-1),
  /\p{Script=Han}/u.test("漢"),
  new RegExp(made("\\p{Script=Han}"), "u").test("a"),
);

const { atimeMs, atimeNs, ...status } = statSync("/bin/sh", { bigint: true });
const root = statSync("/usr", { bigint: true });
console.log(show(status), root.isDirectory(), root.isFile(), +root.mtime, String(root));

const ring = { text: "x".repeat(1e6), list: [] };
ring.list.push({ ring });
try {
  JSON.stringify([[ring]]);
} catch (error) {
  console.log(error.name);
}
class Stamp extends class {
  constructor(o) {
    return o;
  }
} {
  #box;
  static sum(total = 0) {
    for (let n = 0; n < 3000; n++) ((JSON.#box = { n }), (total += JSON.#box.n));
    return total;
  }
}
console.log(new Stamp(JSON) && Stamp.sum());

const storage = new AsyncLocalStorage();
const log = (...values) => console.log(storage.getStore(), show(values));
const awaited = () =>
  pick([
    () => 1,
    () => ({}),
    () => Promise.resolve(2),
    () => Promise.reject(3),
    () => ({ then: f => f(4) }),
    () => new Promise((a, b) => (a(5), b(6), null.x)),
    () => new Promise(f => f(Promise.resolve(7))),
    () =>
      Promise.resolve().then(() => {
        throw 8;
      }),
  ])();
async function* inner() {
  try {
    log("sent", yield awaited(), yield* [1, 2]);
  } finally {
    await log("closed");
  }
}
async function* outer() {
  return yield* inner();
}
async function work(id) {
  const [steps, bound] = [outer(), AsyncResource.bind(log)];
  for (let n = 0; n < 6; n++)
    try {
      const step = steps[pick(["next", "next", "next", "next", "next", "return", "throw"])](n);
      random(2) ? log(id, await step) : step.then(log, error => log(error.name ?? error));
      log(id, await awaited(), storage.run("other", bound));
    } catch (error) {
      log(id, "caught", error.name ?? error);
    }
}
for (let n = 0; n < 60; n++) await (n % 3 ? storage.run(n, work, n) : work(n));
