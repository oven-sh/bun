// Each kind of iterable with each way to go through one.

import { callers, check, log, runWith } from "./harness.js";

const fail = what => {
  throw new Error(what);
};
function* count() {
  try {
    for (let n = 0; n < 3; n++) log("sent " + (yield log("yield", n)));
    return "result";
  } finally {
    log("finally");
  }
}
/** An iterable whose results are those of the function. */
const by = (result, more) => ({
  [Symbol.iterator]() {
    let n = 0;
    const iterator = {
      next() {
        return log("next " + arguments.length + (this === iterator), result(n++, iterator));
      },
    };
    return log(
      "iterator " + arguments.length,
      Object.defineProperties(iterator, Object.getOwnPropertyDescriptors(more ?? {})),
    );
  },
});
const usual = n => ({ value: n, done: n > 2 });
const giving = iterator => ({ [Symbol.iterator]: () => iterator });
class Result {
  constructor(n) {
    this.n = n;
  }
  get done() {
    return log("done", this.n > 2);
  }
  get value() {
    return log("value", this.n);
  }
}
class Range {
  n = 0;
  [Symbol.iterator]() {
    return this;
  }
  next() {
    return this.n < 3 ? { done: false, value: this.n++ } : { done: true };
  }
}
const map = () => new Map().set("a", 1).set("b", -0).set("c", 1);
const begun = iterator => (iterator.next(), iterator);

const sources = {
  list: () => [1, , "b"],
  long: () => [1, 2, 3, 4, 5, 6],
  empty: () => [],
  frozen: () => Object.freeze([1, 2]),
  named: () => Object.assign([1, 2, 3], { start: 0 }),
  getter: () => Object.defineProperty([1, 2, 3], 1, { get: () => log("get", 5) }),
  arguments: () =>
    (function () {
      return arguments;
    })(1, 2, 3),
  keys: () => [5, , 7].keys(),
  values: () => begun([5, , 7].values()),
  entries: () => [5, , 7].entries(),
  set: () => new Set().add(1).add(null).add(Symbol.iterator).add(2n),
  map,
  cursor: () => begun(map().values()),
  text: () => "aあ\u{1f600}\ud800",
  noText: () => "",
  bytes: () => Uint8Array.of(1, 200, 3),
  floats: () => Float64Array.of(0.5, NaN, -0),
  noBytes: () => new Int16Array(0),
  buffer: () => Buffer.from("abc"),
  byteEntries: () => Uint8Array.of(1, 2).entries(),
  ownBytes: () => Object.assign(Uint8Array.of(1, 2), { [Symbol.iterator]: count }),
  generator: count,
  generates: () => ({ [Symbol.iterator]: count }),
  range: () => new Range(),
  usual: () => by(usual),
  truthy: () => by(n => ({ value: n, done: [0, "", {}][n] })),
  getters: () => by(n => new Result(n)),
  arrays: () => by(n => Object.assign([], usual(n))),
  functions: () => by(n => Object.assign(() => {}, usual(n))),
  proxies: () => by(n => new Proxy(usual(n), { get: (o, key) => log(key, o[key]) })),
  inherited: () => by(n => Object.create(usual(n))),
  primitive: () => by(n => (n ? "text" : usual(n)), { return: () => log("return", {}) }),
  throws: () => by(n => (n ? fail("next") : usual(n)), { return: () => log("return", {}) }),
  badValue: () => by(() => Object.defineProperty({}, "value", { get: fail }), { return: () => log("return", {}) }),
  badDone: () => by(() => Object.defineProperty({}, "done", { get: fail }), { return: () => log("return", {}) }),
  replaces: () => by((n, iterator) => ((iterator.next = null), (iterator.return = () => log("late", {})), usual(n))),
  closes: () => by(usual, { return: () => log("return", {}) }),
  closesBadly: () => by(usual, { return: () => log("return", 1) }),
  closeThrows: () => by(usual, { return: () => fail("return") }),
  closeIsNull: () => by(usual, { return: null }),
  closeGetter: () => by(usual, Object.defineProperty({}, "return", { get: () => log("get return") })),
  nextGetter: () => giving(Object.defineProperty({}, "next", { get: () => log("get next", () => usual(3)) })),
  boundNext: () => giving({ next: Range.prototype.next.bind(new Range()) }),
  givesValues: () => giving([1, 2, 3].values()),
  givesCursor: () => giving(map().keys()),
  givesChanged: () => giving(Object.assign(map().keys(), { next: () => usual(3) })),
  givesClosing: () => giving(Object.assign([1, 2, 3].values(), { return: () => log("return", {}) })),
  borrowsNext: () => giving({ next: [].values().next }),
  givesNumber: () => giving(1),
  givesNothing: () => giving({}),
  refuses: () => ({ [Symbol.iterator]: fail }),
};
/** The text of some errors about these is not Bun's. */
const WORDED_OTHERWISE = /primitive|closesBadly|givesNumber|givesNothing/;
const callback = function (item, n) {
  return log("call " + arguments.length + this, n % 2 ? n : item);
};
function* delegate(source) {
  return yield* source;
}
const consumers = {
  loop(source) {
    for (const item of source) log("item " + String(item));
  },
  leaves(source) {
    for (const item of source) return item;
  },
  throws(source) {
    for (const item of source) fail("body");
  },
  spread: source => [0, ...source],
  call: source => ((...args) => args)(...source),
  none(source) {
    const [] = source;
  },
  two(source) {
    const [a, b] = source;
    return [a, b];
  },
  many(source) {
    const [a, b, c, d = log("default"), , e] = source;
    return [a, b, c, d, e];
  },
  rest(source) {
    const [a, ...rest] = source;
    return [a, rest];
  },
  badDefault(source) {
    const [{ missing = fail("default") } = {}] = source;
  },
  delegate(source) {
    const outer = delegate(source);
    return [outer.next(1), outer.next(2), outer.next(3), outer.next(4), outer.next(5)];
  },
  returns: source => begun(delegate(source)).return(1),
  throwsIn: source => begun(delegate(source)).throw(1),
  from: source => Array.from(source),
  mapped: source => Array.from(source, callback, "self"),
  badMap: source => Array.from(source, () => fail("map")),
  objects: source => Object.groupBy(source, callback),
  maps: source => Map.groupBy(source, callback),
  badKey: source => Object.groupBy(source, () => ({ toString: fail })),
  badGroup: source => Map.groupBy(source, () => fail("key")),
};

function checkChanges() {
  const changes = {
    grows: (list, n) => n < 9 && list.push(n, n),
    shrinks: list => list.pop(),
    empties: list => (list.length = 0),
    deletes: (list, n) => delete list[n + 1],
    defines: list => Object.defineProperty(list, 2, { get: () => log("get", 7) }),
    inherits: list => delete Object.setPrototypeOf(list, [4, 5, 6])[2],
  };
  for (const name in changes)
    for (const f of [(list, f) => Array.from(list, f), Object.groupBy])
      check(name, (list = [1, 2, 3]) => f(list, (item, n) => (changes[name](list, n), item)));
  check("set", (set = new Set().add(0)) => Array.from(set, n => (set.delete(n), n < 40 && set.add(n + 1), n)));
  check("detaches", (view = Uint8Array.of(1, 2)) => Array.from(view, n => log(n, view.buffer.transfer().byteLength)));
  check("stays done", () => {
    const list = [1];
    const iterator = list.values();
    const [a, b] = iterator;
    return [a, b, list.push(2, 3), iterator.next()];
  });
  check("goes on", (iterator = "abc"[Symbol.iterator]()) => {
    const [a] = iterator;
    return [a, iterator.next()];
  });
  const keys = ["__proto__", 2, "2", 1, -0, 0, NaN, null, true, 1n, [1], Symbol.iterator, "a".repeat(40) + "b"];
  check("keys", () => [Object.groupBy(keys, key => key), Map.groupBy(keys, key => key)]);
}
function checkLengths() {
  for (const length of [0, -0, 1, 2.5, 40, -1, NaN, "2", undefined, null, { valueOf: () => log("valueOf", 2) }]) {
    check("length", () => Array.from({ length }));
    check("length", () => Array.from({ length }, callback, 1));
  }
  check("elements", () => Array.from({ length: 2, 1: "b" }, callback));
  check("inherits", () => Array.from({ __proto__: { 0: "a" }, length: 2 }, callback));
  check("getter", () => Array.from(Object.defineProperty({}, "length", { get: () => log("length", 2) }), callback));
  check("gains", (o = { length: 3 }) => Array.from(o, (item, n) => ((o[n + 1] = n), (o.length = 1), item)));
  check("gains above", (o = { length: 3 }) => Array.from(o, item => (Object.setPrototypeOf(o, [1, 2, 3]), item)));
  check("throws", () => Array.from({ length: 3 }, (_, n) => log(n, n && fail("map"))));
}
function checkTraces() {
  function traced() {
    return log(callers()) ?? 0;
  }
  function start() {
    return traced() || this;
  }
  const source = {
    [Symbol.iterator]: start,
    next() {
      return { value: traced(), done: !(this.isBegun = !this.isBegun) };
    },
  };
  check("trace", () => [Array.from([1], traced), Array.from({ length: 1 }, traced), Array.from(source, traced)]);
  check("trace", () => [Object.groupBy(source, traced), Map.groupBy([1], traced)]);
  check("trace", () => {
    for (const item of source);
    const [a, b] = source;
  });
}

const prototypeOf = iterable => Object.getPrototypeOf(iterable[Symbol.iterator]());
function wrap(o, key) {
  const original = o[key];
  o[key] = function () {
    return log("wrapped", original.call(this));
  };
}
const examples = [[], "", new Map(), new Set(), count(), new Uint8Array()];
runWith(
  {
    nothing() {},
    next: () => examples.slice(0, 5).forEach(x => wrap(prototypeOf(x), "next")),
    iterator: () => examples.forEach(x => wrap(Object.getPrototypeOf(x), Symbol.iterator)),
    return: () => examples.slice(0, 5).forEach(x => (prototypeOf(x).return = () => log("closed", { done: true }))),
    tables: () => ["forEach", "getOrInsertComputed", "get", "has"].forEach(name => (Map.prototype[name] = fail)),
    elements: () => check("late", () => Array.from({ length: 9 }, item => ((Object.prototype[8] = 1), item))),
  },
  () => {
    for (const source of Object.keys(sources))
      for (const name of Object.keys(consumers))
        check(source + " " + name, () => consumers[name](sources[source]()), WORDED_OTHERWISE.test(source));
    checkChanges();
    checkLengths();
    checkTraces();
  },
);
