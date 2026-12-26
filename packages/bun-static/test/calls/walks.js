// Each method that is guessed to walk over an array, with receivers and callbacks for which that is right and wrong.

import { callers, check, log, runWith, show } from "./harness.js";

const walks = {
  forEach: (list, f) => [list.forEach((x, n, all) => f(x, n, all))],
  some: (list, f) => [list.some((x, n, all) => f(x, n, all))],
  every: (list, f) => [list.every((x, n, all) => !f(x, n, all))],
  find: (list, f) => [list.find((x, n, all) => f(x, n, all))],
  findIndex: (list, f) => [list.findIndex((x, n, all) => f(x, n, all))],
  findLast: (list, f) => [list.findLast((x, n, all) => f(x, n, all))],
  findLastIndex: (list, f) => [list.findLastIndex((x, n, all) => f(x, n, all))],
  map: (list, f) => [list.map((x, n, all) => f(x, n, all))],
  filter: (list, f) => [list.filter((x, n, all) => f(x, n, all))],
  flatMap: (list, f) => [list.flatMap((x, n, all) => (f(x, n, all) ? [x, [n]] : n ? [] : x))],
  reduce: (list, f) => [list.reduce((sum, x, n, all) => [sum, f(x, n, all)], {})],
  reduceNothing: (list, f, nothing) => [list.reduce((sum, x, n, all) => [sum, f(x, n, all)], nothing)],
  reduceFirst: (list, f) => [list.reduce((sum, x, n, all) => [sum, f(x, n, all)])],
  optional: (list, f) => [list?.map((x, n, all) => f(x, n, all))],
  declared: list => [list.map(twice)],
  class: list => [list.map(Shape)],
  rest: (list, f) => [list.filter((...args) => f(...args))],
  restOfReduce: (list, f) => [list.reduce((sum, ...args) => [sum, f(...args)], [])],
  defaults: (list, f) => [list.map((x = 5, n, all, more = 6) => [f(x, n, all), more])],
  nested: (list, f) => [list.map((x, n) => [1, 2].filter(y => f(y, n, list)).map(y => y + x))],
  kept: (list, f) => [list.map((x, n) => () => f(x, n, list)).map(g => g())],
  this: (list, f) => [
    list.map(function (x, n) {
      return [this, arguments.length, f(x, n, list)];
    }),
  ],
  itself: (list, f) => [
    list.map(function own(x, n) {
      return f(x, n, list) || own.name;
    }),
  ],
  generator: (list, f) => [
    list
      .map(function* (x, n) {
        yield f(x, n, list);
      })
      .map(g => g.next()),
  ],
  assigns(list, f) {
    let count = 0;
    try {
      list.forEach((x, n) => {
        count++;
        if (f(x, n, list)) count += 0.5;
      });
    } finally {
      log(count);
    }
  },
  catches: (list, f) => [
    list.map((x, n) => {
      try {
        return f(x, n, list);
      } catch {
        return "caught";
      }
    }),
  ],
  suspends: (list, f) => [
    ...(function* () {
      for (let k = 0; k < 2; k++) yield (yield list) ?? list.map((x, n) => [k, f(x, n, list)]);
    })(),
  ],
};
function twice(x) {
  return x + x;
}
class Shape {}

const NAMES = "forEach some every find findIndex findLast findLastIndex map filter flatMap reduce".split(" ");
let kept = [];
/** What it gets has to be a whole function, which outlasts the call. */
function keeper(f) {
  f.mark = kept.push(f);
  return log(["keeps", arguments.length, f.name, f.length, f instanceof Function], []);
}
function withKeepers(o) {
  for (const name of NAMES) o[name] = keeper;
  return o;
}
class List extends Array {}

const receivers = {
  list: () => [1, 2, 3, 4],
  empty: () => [],
  long: () => Array.from({ length: 35 }, (_, n) => n % 3),
  holes: () => [, 2, , undefined],
  frozen: () => Object.freeze([1, 2]),
  match: () => /(a)(b)?/.exec("a"),
  named: () => Object.assign([1, 2], { start: 0 }),
  subclass: () => List.of(1, 2, 3),
  species: () => Object.assign([1, 2], { constructor: { [Symbol.species]: List } }),
  getter: () => Object.defineProperty([1, 2, 3], 1, { get: () => log("get", 2) }),
  proxy: () => new Proxy([1, 2], { get: (o, key) => log(String(key), o[key]) }),
  inherits: () => Object.create([1, 2]),
  own: () => withKeepers([1, 2]),
  object: () => withKeepers({}),
  function: () => withKeepers(() => {}),
  accessor: () => Object.defineProperty({}, "map", { get: () => log("get", keeper) }),
  bare: () => Object.setPrototypeOf([1], null),
  bytes: () => Uint8Array.of(1, 2, 3),
  set: () => new Set([1, 2]),
  iterator: () => [1, 2].values(),
  text: () => "ab",
  number: () => 1,
  null: () => null,
};
const changes = {
  grows: (list, n) => n < 2 && list.push(...Array(20).fill(7)),
  shrinks: list => list.pop(),
  shifts: list => list.shift(),
  empties: list => (list.length = 0),
  stores: (list, n) => (list[n] = list[(n + 1) % 4] = "new"),
  deletes: list => delete list[2],
  defines: list => Object.defineProperty(list, 2, { get: () => log("get", 7) }),
  inherits: list => delete Object.setPrototypeOf(list, [5, 6, 7])[2],
  freezes: Object.freeze,
  throws(list, n) {
    if (n === 1) throw new Error("callback");
  },
};
const isTwo = (x, n) => log(show(x) + "@" + n, x === 2 ? "yes" : 0);

function traced(list) {
  return [
    list.map(x => [callers()]),
    list.filter(
      x =>
        log(
          callers(),
          list.some(y => !log(callers())),
        ) ?? 0,
    ),
    list.reduce(x => [callers()], 0),
    list.reduce(x => [callers()]),
    list.findLast(function named(...args) {
      log(callers(), args);
    }),
  ];
}
function deep(list) {
  return list.map(x => [deep(list)]);
}
function deeper(list) {
  return list.map((...args) => [args, deeper(list)]);
}

runWith(
  {
    nothing() {
      check("deep", () => deep([1]));
      check("deep", () => deeper([1]));
    },
    methods: () => withKeepers(Array.prototype),
    swaps() {
      const methods = NAMES.map(name => Array.prototype[name]).reverse();
      for (const name of NAMES) Array.prototype[name] = methods.shift();
    },
    getters() {
      for (const name of NAMES) {
        const method = Array.prototype[name];
        Object.defineProperty(Array.prototype, name, { get: () => log(name, method) });
      }
    },
    deletes() {
      for (const name of NAMES) delete Array.prototype[name];
    },
    elements: () => Object.defineProperty(Array.prototype, 2, { value: "inherited", writable: true }),
    constructor: () => (Array.prototype.constructor = List),
    species: () => Object.defineProperty(Array, Symbol.species, { value: List }),
  },
  () => {
    for (const name in walks) {
      for (const kind in receivers) check(name + " " + kind, () => walks[name](receivers[kind](), isTwo));
      for (const how in changes)
        check(name + " " + how, () => walks[name]([1, 2, 3, 4], (x, n, list) => (changes[how](list, n), isTwo(x, n))));
    }
    check("trace", () => [traced([1, 2])]);
    for (const f of kept.splice(0)) check("kept", () => [f.mark, f(2, 2, 2)]);
  },
);
