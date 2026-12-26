// See everyday.test.ts. A run without an argument only has the usual values.
const all = process.argv.length > 2;
const odd = all
  ? [
      -1,
      -0.5,
      -0,
      0.5,
      2.9,
      3,
      4,
      2 ** 32,
      2 ** 63,
      NaN,
      Infinity,
      -Infinity,
      "1",
      "b",
      "",
      null,
      undefined,
      true,
      ["b"],
      1n,
      Symbol(),
    ]
  : [];
function show(f, ...args) {
  try {
    console.log(JSON.stringify(f(...args)));
  } catch (error) {
    console.log(error.name);
  }
}

function passes(a, b, c, d, e, f) {
  const out = [a, b, c, d, e, f, arguments.length];
  for (let n = 0; n <= arguments.length; n++) out.push(arguments[n] ?? "none");
  return out;
}
function forwards(a, b, c, d, e) {
  return [e, passes.apply(this, arguments), a];
}
function maps(a, b, c, d, e) {
  ((a = "a"), (arguments[1] = "b"), (arguments[4] = "e"));
  return [a, b, c, d, e, arguments[0], arguments.length];
}
function assigns(a, b, c, d, e) {
  e = "e";
  return [e, arguments[arguments.length - 1]];
}
function keeps(a, b = (arguments[2] = "changed"), c, d, e = 5) {
  return [a, b, c, d, e, arguments];
}
let kept;
function leaks(a, b) {
  kept = arguments;
  return [a.n, b];
}
function callAll(n) {
  const out = [leaks({ n }), kept, passes({ n }), passes(1, 2, 3, 4, { n }, [n], 7)];
  for (const f of [passes, forwards, maps, assigns, keeps])
    out.push(f(), f({ n }), f(1, undefined, 3), f(1, 2, 3, 4), f(1, 2, 3, 4, [n]), f(1, 2, 3, 4, 5, 6, { n }));
  return out;
}
for (let n = 0; n < 2000; n++) callAll(n);
show(callAll, 1);

function scan(text, at) {
  let out;
  for (let n = 0; n < 2000; n++) out = [text.charAt(at), text.charAt(at) == "b", "1" != at, at == "b", at == ""];
  return out;
}
const texts = all
  ? ["abc", "", "ÿ€😀", "ab".repeat(300) + process.argv.length, Object("abc"), { charAt: String }]
  : ["abc"];
for (const text of texts)
  for (const at of [0, 1, 2, ...odd]) {
    show(scan, text, at);
    for (const count of [0, 1, ...odd]) show(() => text.substr(at, count).slice(-5));
  }

const { from } = Array;
const receivers = [undefined, null, { from }, Object, class extends Array {}, () => {}, new Proxy(Object, {}), 1];
for (const self of receivers)
  for (const source of [new Set([1, 2]).values(), "ab", { length: 2 }]) {
    const list = from.call(self, source);
    show(() => [list, list.constructor === Array]);
  }

const tagged = [
  null,
  undefined,
  true,
  false,
  show,
  show.bind(),
  class {},
  async () => {},
  function* () {},
  new Proxy(show, {}),
];
const tags = () => tagged.map(x => Object.prototype.toString.call(x));
(show(tags), show(tags));
Object.defineProperty(show, Symbol.toStringTag, { get: () => "Shown" });
(show(tags), show(tags));

const thrice = f => [1, 2, 3].forEach(() => show(f));
const words = ["", "a", "b", "ÿ", "€", "ab", "ab".repeat(300) + show.name, "ab".repeat(300) + "€", "xab".slice(1)];
show(() => words.map(a => words.map(b => [a < b, a <= b, a > b, a >= b].map(Number).join(""))));
for (const text of ["1700000000000", "9007199254740991", "9007199254740993", "0".repeat(40) + "7", "f".repeat(14), "z"])
  show(() => [10, 16, 36, 2, 3].map(radix => String(parseInt(text, radix))));

const lists = () => [
  [],
  [1, , 3],
  Object.assign([1], { x: 2 }),
  Object.freeze([1]),
  Object.setPrototypeOf([, 1], [7, 8, 9]),
];
function copyAll(list) {
  const [out, names] = [[], []];
  for (const name in list) (names.push(name, out[name]), (out[name] = list[name]));
  for (const at of ["0", "1", "01", "2", 5, 4, "9", 26, 44, 100]) (names.push(list[at]), (list[at] = { at }));
  return [out, names, Object.keys(list), list.length];
}
thrice(() => lists().map(copyAll));

const EventEmitter = require("node:events");
class Counter extends EventEmitter {
  #count = 0;
  next(...args) {
    return this.emit("next", ++this.#count, ...args);
  }
}
const symbol = Symbol();
const changes = [
  () => {},
  (e, log) => e.on("newListener", type => log.push(String(type))),
  e => Object.freeze(e._events),
  e => Object.freeze(e),
  e => (e._events = undefined),
  e => (e._eventsCount = "1"),
  e => e.on("next", () => null.x),
  (e, log) => Object.defineProperty(e._events, "next", { get: () => undefined, set: () => log.push("set") }),
];
for (const change of changes)
  thrice(() => {
    const [e, log] = [new Counter(), []];
    function listener(...args) {
      log.push(this === e, args);
    }
    change(e, log);
    log.push(e.next(), e.on("next", listener) === e, e.next(), e.next(1, 2), e.next(1, 2, 3), e.emit());
    for (const type of ["next", "error", "0", 0, symbol, "ne" + words.length])
      log.push(e.addListener(type, listener).emit(type, { type }), e._eventsCount);
    return log;
  });
thrice(() => new EventEmitter().emit("error", new RangeError()));
thrice(() => new EventEmitter().on("next", {}));
class Marked extends function (o) {
  return o;
} {
  #mark;
}
thrice(() => new Marked(new Marked({})));

const shared = { n: 1 };
const cycle = { shared, list: [shared, , -0, "text".repeat(100).slice(1, 40)], ["__proto__"]: null };
cycle.list.push(cycle, cycle.list);
thrice(() => {
  const copy = structuredClone(cycle);
  const { list } = copy;
  const same = [copy.shared === shared, list[0] === copy.shared, list[4] === copy, list[5] === list];
  return [same, Object.keys(copy), Object.keys(list), Object.is(list[2], -0), list[3]];
});
const getter = Object.defineProperty({}, "x", { get: () => 1, enumerable: true });
const hidden = Object.defineProperty({ [symbol]: 1, y: 2 }, "x", { value: 1 });
for (const value of [
  1,
  "a",
  null,
  symbol,
  show,
  new Date(0),
  getter,
  hidden,
  { 1: 1, a: 2 },
  Object.freeze({ a: {} }),
  ...lists(),
])
  show(() => {
    const [copy] = structuredClone([{ value }]);
    return [Object.getOwnPropertyDescriptors(Object(copy.value)), Reflect.ownKeys(Object(copy.value)).length];
  });

const pickers = [
  function (at) {
    return arguments[at];
  },
  function (at, b) {
    const found = arguments[at];
    return [typeof found, passes(...arguments), passes.apply(null, arguments), [].slice.call(arguments, 1)];
  },
  function (at, b, c, d, e) {
    return [typeof arguments[at], arguments.length, ...arguments];
  },
  function (at, b) {
    b = "b";
    return [typeof arguments?.[at], arguments[1]];
  },
  function (at) {
    "use strict";
    return [typeof arguments[at], [].shift.call(arguments) === at, [].join.call(arguments), arguments.length];
  },
  function (at) {
    const args = arguments;
    return args[at];
  },
  function (at) {
    const args = arguments;
    return [at].map(key => args[key])[0];
  },
  function (at) {
    return [at].map(key => arguments[key])[0];
  },
  function (at) {
    const found = [];
    for (const each of arguments) found.push(typeof each, typeof arguments[at]);
    return found;
  },
  function (at, other = 1) {
    const found = [];
    for (const each of arguments) found.push(() => [typeof each, typeof arguments[at]]);
    return found.map(f => f());
  },
  function (at, list = [1]) {
    if (!list.join) var list = arguments;
    return [typeof list[at], list.length];
  },
  function (at, b) {
    return arguments[{ toString: () => ((b = "changed"), "1") }];
  },
  function () {
    return arguments["join"];
  },
  (...args) =>
    (function* (at) {
      yield;
      yield arguments[at];
    })(...args).toArray()[1],
  (at, ...rest) => rest[at],
];
const described = x => (typeof x === "function" ? x.name : x === Object.prototype ? "Object.prototype" : x);
for (const pick of pickers)
  for (const at of [0, 1, 5, ...(all ? ["length", "join", "constructor", "__proto__", Symbol.iterator, ...odd] : [])])
    show(() => [pick(at), pick(at, 1), pick(at, 1, 2, 3, 4, 5)].map(described));

// The engine gets a copy of it.
const pattern = Object.assign(/a/, { lastIndex: undefined });
show(() => [Bun.deepEquals(pattern, /a/), structuredClone(pattern).source, typeof pattern.lastIndex]);
