// The methods of lists that are handed Boolean, on every kind of list.
"use strict";
const out = [];
const say = (name, make) => {
  let s;
  try {
    const v = make();
    s = Object.is(v, -0) ? "-0" : typeof v + ":" + (typeof v === "object" && v ? JSON.stringify(v) : String(v));
  } catch (e) {
    s = e.constructor.name + ":" + e.message;
  }
  out.push(name + " " + s);
};
class Heir extends Array {}
const lists = {
  strings: () => JSON.parse('["a","b",""]'),
  full: () => JSON.parse('["a","b"]'),
  nulls: () => JSON.parse('[null,false,0,""]'),
  empty: () => [],
  undecided: () => JSON.parse("[]"),
  ints: () => [0, 1, 2],
  int32s: () => [1, 2, 3],
  doubles: () => [0.5, 1.5],
  zeros: () => [0.5, 0],
  nan: () => [1.5, NaN, 2.5],
  minusZero: () => [-0, -0],
  mixed: () => [0, "", null, undefined, NaN, 0n, false, 1n],
  holes: () => [1, , 2],
  onlyHoles: () => [, ,],
  holeFirst: () => [, "x"],
  long: () => new Array(5),
  sparse: () => {
    const a = [];
    a[100] = 7;
    return a;
  },
  heir: () => Heir.from([0, "x"]),
  frozen: () => Object.freeze([1, "x"]),
  sealed: () => Object.seal([0, "y"]),
  like: () => ({ length: 3, 0: "a", 2: 0 }),
  text: () => "abc",
  emptyText: () => "",
  typed: () => new Uint8Array([0, 1]),
  args: () =>
    (function () {
      return arguments;
    })(1, 0),
  getter: () => {
    const a = [1, 2, 3];
    Object.defineProperty(a, 1, {
      get() {
        a.length = 1;
        return 0;
      },
    });
    return a;
  },
  proxy: () =>
    new Proxy([0, 1], {
      get(t, k) {
        out.push("get " + String(k));
        return t[k];
      },
      has(t, k) {
        out.push("has " + String(k));
        return k in t;
      },
    }),
  objects: () => [{}, [], () => 1, Symbol.iterator],
  bigZero: () => [0n],
  wrappers: () => [new Boolean(false), new Number(0), new String("")],
  nothing: () => null,
  undef: () => undefined,
  number: () => 5,
  longLength: () => ({ length: 2 ** 53, 0: 0, 1: 1 }),
  negative: () => ({ length: -1, 0: 1 }),
};
const asks = ["every", "some", "find", "findIndex", "filter", "findLast", "findLastIndex"];
function ask(list, name, callback, thisArg) {
  return Array.prototype[name].call(list, callback, thisArg);
}
for (let turn = 0; turn < 40; turn++) {
  const from = out.length;
  for (const name in lists)
    for (const how of asks) {
      if (name === "longLength" && how !== "find" && how !== "some" && how !== "every" && how !== "findIndex") continue;
      say(name + "." + how, () => ask(lists[name](), how, Boolean));
    }
  for (const how of asks) {
    const a = [1, 0, "x"];
    say("own " + how, () => a[how](Boolean));
    say("named " + how, () =>
      a[how](Boolean, {
        valueOf() {
          out.push("asked");
          return 1;
        },
      }),
    );
  }
  if (turn !== 0 && turn !== 20 && turn !== 21 && turn !== 25 && turn !== 39) out.length = from;
}
for (const how of asks) say("again " + how, () => [0, 1].slice()[how](Boolean));
for (const how of asks) {
  say("bound " + how, () => [0, 1][how](Boolean.bind(null)));
  say("number " + how, () => [0, NaN, 2][how](Number));
  say("none " + how, () => [0][how]());
  say("new " + how, () => [0, 1][how](Boolean.prototype.constructor));
}
console.log(out.join("\n"));
