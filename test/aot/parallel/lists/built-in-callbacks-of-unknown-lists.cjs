// Boolean, Number and String as callbacks of array methods: arrays of every kind, values that are not arrays, elements that run code, arrays that change during the call, and replaced methods.
// STATISTIC: ArrayCallbacksRunByStubs >= 1
"use strict";
const pick = list => list[JSON.parse("0")],
  json = text => JSON.parse(text),
  lines = [];
let log = [];
const show = value =>
  Object.is(value, -0)
    ? "-0"
    : typeof value === "string"
      ? JSON.stringify(value)
      : typeof value === "symbol"
        ? value.toString()
        : typeof value === "bigint"
          ? value + "n"
          : typeof value === "function"
            ? "function"
            : value === null || typeof value !== "object"
              ? String(value)
              : Array.isArray(value)
                ? list(value)
                : value instanceof Map
                  ? "Map"
                  : "{" + Object.keys(value) + "}";
function list(array) {
  let text = "[";
  for (let index = 0; index < array.length && index < 30; index++)
    text += (index ? "," : "") + (index in array ? show(array[index]) : "hole");
  return (array.constructor === Array ? "" : "heir") + text + "]" + array.length;
}
const methods = {
  filterTrue: xs => xs.filter(Boolean),
  mapTrue: xs => xs.map(Boolean),
  someTrue: xs => xs.some(Boolean),
  everyTrue: xs => xs.every(Boolean),
  findTrue: xs => xs.find(Boolean),
  findIndexTrue: xs => xs.findIndex(Boolean),
  mapText: xs => xs.map(String),
  mapNumber: xs => xs.map(Number),
  filterText: xs => xs.filter(String),
  filterNumber: xs => xs.filter(Number),
  someNumber: xs => xs.some(Number),
  everyText: xs => xs.every(String),
  findNumber: xs => xs.find(Number),
  findIndexText: xs => xs.findIndex(String),
  findLastTrue: xs => xs.findLast(Boolean),
  findLastIndexTrue: xs => xs.findLastIndex(Boolean),
  flatMapText: xs => xs.flatMap(String),
  reduceNumber: xs => xs.reduce(Number, 1),
  forEachText: xs => xs.forEach(String),
  withThis: xs => xs.filter(Boolean, { a: 1 }),
  withTwo: xs => xs.map(Number, 3),
  withMore: xs => xs.map(String, 1, 2, 3),
  optional: xs => xs?.filter(Boolean),
  optionalCall: xs => xs.filter?.(Boolean),
  computed: xs => xs["filter"](Boolean),
  length: xs => xs.filter(Boolean).length,
  lengthOfTexts: xs => xs.map(String).length,
  joined: xs => xs.filter(Boolean).join(" "),
  chained: xs => xs.map(Number).filter(Boolean).map(String),
  tested: xs => (xs.some(Boolean) ? "some" : xs.every(Boolean) ? "every" : "none"),
  spread: xs => [...xs.filter(Boolean), ...xs.map(Number)],
  kept: xs => {
    const a = xs.map(String);
    a.push("more");
    a[1] = 5;
    return a;
  },
  dropped: xs => {
    xs.map(Number);
    xs.filter(Boolean);
    return xs;
  },
  bound: xs => xs.map(String.bind(null)),
  named: xs => {
    const f = Boolean;
    return xs.filter(f);
  },
  chosen: xs => xs.map(xs.length & 1 ? String : Number),
  inTry: xs => {
    try {
      return xs.map(Number);
    } catch (error) {
      return error.name;
    } finally {
      log.push("finally");
    }
  },
  *steps(xs) {
    yield xs.map(String);
    yield xs.filter(Boolean);
    return xs.every(Boolean);
  },
};
class Heir extends Array {}
class Speaks extends Array {
  map(f) {
    return "own map " + f.name;
  }
  filter(f) {
    return ["own filter " + f.name];
  }
}
const runs = (value, text) => ({
  toString() {
    log.push("toString " + text);
    return text;
  },
  valueOf() {
    log.push("valueOf " + value);
    return value;
  },
});
const throws = {
  toString() {
    throw new RangeError("no text");
  },
  valueOf() {
    throw new RangeError("no number");
  },
};
const makers = {
  numbers: () => [0, 1, -1, 3, 1023, 1024, 123456],
  json: () => json("[1,2,3,4,5]"),
  texts: () => json('["a","","12"," 7 ","0x1f","1e3","-0","Infinity","x1"]'),
  fractions: () => json("[0.5,0,-0,1.5,-2.25]"),
  mixed: () => json('[1,"a",null,true,false,0,"",{"x":1},[],[5],[1,2]]'),
  big: () => [2147483647, 2147483648, -2147483648, 1e21, 1e-7, NaN, Infinity, -Infinity],
  empty: () => [],
  emptied: () => {
    const a = [1];
    a.pop();
    return a;
  },
  one: () => [7],
  none: () => [undefined],
  nulls: () => [null, undefined, null],
  holes: () => [1, , 3, , ""],
  allHoles: () => new Array(4),
  bigints: () => [0n, 12n],
  symbols: () => [Symbol("s")],
  objects: () => [runs(1, "one"), runs(0, "zero"), runs(NaN, "")],
  throwing: () => [1, "2", throws, 4],
  functions: () => [
    Object.assign(() => 1, { toString: () => "an arrow" }),
    Object.assign(function f() {}, { toString: () => "f" }),
  ],
  dates: () => [new Date(0)],
  nested: () => [[1, [2, 3]], [[]]],
  long: () => Array.from({ length: 300 }, (_, i) => i % 7),
  longTexts: () => Array.from({ length: 200 }, (_, i) => (i % 5 ? "t" + i : "")),
  ropes: () => ["a" + "b".repeat(json("3")), "c".repeat(json("0"))],
  wide: () => ["Ā", "😀", " "],
  frozen: () => Object.freeze([1, 0, "x"]),
  sealed: () => Object.seal([1, 0, "x"]),
  own: () => Object.assign([1, 0, 2], { own: 1 }),
  ownMap: () => Object.assign([1, 0], { map: f => "its map " + f.name, filter: () => ["its filter"] }),
  otherConstructor: () => {
    const a = [1, 0, 2];
    a.constructor = { [Symbol.species]: Heir };
    return a;
  },
  noConstructor: () => {
    const a = [1, 0, 2];
    a.constructor = undefined;
    return a;
  },
  heir: () => Heir.of(1, 0, "x"),
  speaks: () => Speaks.of(1, 0),
  proxy: () => new Proxy([1, 0, "x"], {}),
  trapped: () =>
    new Proxy([1, 0, "x"], {
      get(target, name, receiver) {
        log.push(typeof name === "string" ? name : "symbol");
        return Reflect.get(target, name, receiver);
      },
    }),
  views: () => new Uint8Array([1, 0, 2]),
  doubles: () => new Float64Array([0.5, 0, NaN]),
  sparse: () => {
    const a = [1, 2];
    a[5000] = 0;
    a.length = 8;
    return a;
  },
  slow: () => {
    const a = [0, 1];
    a[1000000] = 5;
    a.length = 3;
    return a;
  },
  getter: () =>
    Object.defineProperty([1, 2, 3], 1, {
      get() {
        log.push("got");
        return 0;
      },
      enumerable: true,
      configurable: true,
    }),
  above: () => Object.setPrototypeOf([1, , 2], { __proto__: Array.prototype, 1: "above" }),
  lengthened: () => {
    const a = [1, 2];
    a.length = 4;
    return a;
  },
  args: () =>
    (function () {
      return arguments;
    })(1, 0, "x"),
  map: () => ({
    map: f => "a map of " + f.name,
    filter: f => ["a filter of " + f.name],
    some: f => f(1),
    every: f => f(0),
    find: f => f("x"),
    findIndex: f => f(null),
  }),
  text: () => "text",
  number: () => 5,
  nothing: () => null,
  table: () => new Map([[1, 2]]),
};
const attempt = (f, make) => {
  log = [];
  let answer;
  try {
    const given = make();
    answer = f(given);
    if (answer && typeof answer.next === "function") answer = [...answer, answer.next().done];
    answer = show(answer) + (given && typeof given === "object" && !Array.isArray(given) ? "" : show(given).length);
  } catch (error) {
    answer = "!" + error.name;
  }
  return answer + (log.length ? "<" + log.join(" ") + ">" : "");
};
for (const name of Object.keys(methods)) {
  const f = pick([methods[name]]);
  for (const kind of Object.keys(makers)) lines.push(name + " " + kind + " " + attempt(f, makers[kind]));
}
// The array changes while it is iterated.
for (const name of ["filterTrue", "mapText", "mapNumber", "someTrue", "everyTrue", "filterText", "filterNumber"]) {
  const f = pick([methods[name]]);
  for (const change of [
    a => {
      a.length = 1;
    },
    a => {
      a.push("later");
    },
    a => {
      a[2] = "put";
    },
    a => {
      a.shift();
    },
    a => {
      delete a[2];
    },
    a => {
      a[2] = 1.5;
    },
    a => {
      Object.freeze(a);
    },
  ]) {
    const a = [
      1,
      {
        toString() {
          change(a);
          return "changed";
        },
        valueOf() {
          change(a);
          return 4;
        },
      },
      3,
      "x",
    ];
    lines.push(name + " changed " + attempt(f, () => a) + list(a));
  }
}
// The result is a separate array and accepts other values.
for (const name of ["filterTrue", "mapTrue", "mapText", "mapNumber"]) {
  const f = pick([methods[name]]);
  for (const kind of ["numbers", "json", "texts", "fractions", "mixed", "empty", "one"]) {
    const a = f(makers[kind]());
    a.push("last");
    a.unshift(0.5);
    a[2] = { own: 1 };
    a.length += 1;
    lines.push(name + " taken " + kind + " " + list(a));
  }
}
for (let turn = 0; turn < 4000; turn++) {
  const a = methods[turn & 1 ? "mapText" : "filterTrue"](
    turn % 3 ? json("[1,0,22,333]") : [turn, "t" + turn, null, { turn }],
  );
  if (turn % 400 === 0) lines.push(list(a));
  if (turn % 1000 === 999 && typeof Bun !== "undefined") Bun.gc(true);
}
console.log(lines.length);
console.log(lines.join("\n"));
