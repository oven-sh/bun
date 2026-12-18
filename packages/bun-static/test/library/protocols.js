// The steps of built-ins that an unusual receiver or argument can see.
import { one, show } from "./common.js";

const TRAPS = Object.getOwnPropertyNames(Reflect).sort();
/** Runs `f` with a maker of proxies, and adds what those were asked. */
function traced(name, f) {
  const log = [];
  const trapFor =
    trap =>
    (...args) => (log.push(`${trap} ${typeof args[1] === "object" ? "" : String(args[1])}`), Reflect[trap](...args));
  show(name, () => f(target => new Proxy(target, Object.fromEntries(TRAPS.map(trap => [trap, trapFor(trap)])))));
  console.log(log.join());
}

// Proxies
const fixed = () =>
  Object.preventExtensions(
    Object.defineProperties(
      { loose: one },
      { data: { value: one }, open: { value: one, writable: true }, getter: { get() {} } },
    ),
  );
for (const trap of TRAPS.filter(name => name !== "apply" && name !== "construct"))
  for (const answer of [
    undefined,
    true,
    ["data", "open"],
    ...(trap === "ownKeys" ? [] : [{ value: 2 }, { value: 1, writable: false }]),
  ])
    for (const key of /Prototype|Exten|Keys/.test(trap) ? [null] : ["loose", "data", "open", "getter", "none"])
      traced(`${trap} ${key}`, spy =>
        Reflect[trap](new Proxy(spy(fixed()), { [trap]: () => answer }), key, { value: 2, configurable: false }),
      );
show("lastIndex", () => new Proxy(new Proxy(/a/, {}), {}).lastIndex);
show("refusal", () => (new Proxy({}, { set: () => false })[Symbol.iterator] = one));

// Patterns
class Loud extends RegExp {
  exec(text) {
    return (console.log("exec", this.lastIndex), super.exec(text));
  }
}
const USES = [
  re => "a1b22".match(re),
  re => [..."a1b22".matchAll(re)],
  re => "a1b22".replace(re, "<$<n>$1$&>"),
  re => "a1b22".replaceAll(re, (...args) => args.length),
  re => "a1b22".search(re),
  re => "a1b22".split(re, 4),
  re => re.test("b2"),
];
for (const use of USES)
  for (const flags of ["", "g", "guy"]) {
    show("subclass", () => use(new Loud("(?<n>\\d*)", flags)));
    show("own exec", () => use(Object.assign(new RegExp("\\d", flags), { exec: () => null })));
    show("frozen", () => use(Object.freeze(new RegExp("\\d", flags))));
    show("fixed", () => use(Object.defineProperty(new RegExp("\\d", flags), "lastIndex", { writable: false })));
  }
traced("flags", spy => Reflect.get(RegExp.prototype, "flags", spy({ sticky: one })));
traced("like a pattern", spy => `${new RegExp(spy({ [Symbol.match]: true, source: "a", flags: "i" }))}`);
show("prototype", () => [RegExp.prototype.source, RegExp.prototype.global, `${RegExp.prototype}`]);
const { exec } = RegExp.prototype;
RegExp.prototype.exec = function (text) {
  return exec.call(this, text.toUpperCase());
};
for (const use of USES) show("replaced", () => use(/B/g));
RegExp.prototype.exec = exec;

// Iterators
const iterators = () => [
  [one].values(),
  "a"[Symbol.iterator](),
  new Map([[one, 2]]).keys(),
  new Set([one]).keys(),
  "a".matchAll(/a/g),
  [one].values().drop(0),
];
for (const iterator of iterators()) {
  const proto = Object.getPrototypeOf(iterator);
  console.log(
    `${iterator}`,
    Object.getOwnPropertyNames(proto),
    Object.getPrototypeOf(proto) === Iterator.prototype,
    iterator instanceof Iterator,
  );
  for (const other of [...iterators(), Object.create(iterator)]) show("next", () => iterator.next.call(other));
}
const ofSets = Object.getPrototypeOf(new Set().values());
ofSets.return = () => (console.log("closed"), {});
for (const source of [new Set([one]), new Map([[one, 2]])]) for (const item of source) break;
delete ofSets.return;
const counter = (n = 0) => ({ next: () => ({ value: n++, done: n > 3 }), return: () => ({}) });
traced("helpers", spy =>
  Iterator.from(spy(counter()))
    .flatMap(() => spy(counter()))
    .take(4)
    .toArray(),
);
show("subclass", () =>
  new (class extends Iterator {
    next = counter().next;
  })().toArray(),
);

// Sets, JSON and promises
for (const name of [
  "union",
  "intersection",
  "difference",
  "symmetricDifference",
  "isSubsetOf",
  "isSupersetOf",
  "isDisjointFrom",
])
  for (const size of [1, 9, NaN])
    traced(name, spy => {
      const result = new Set([2, 5, one])[name](spy({ size, has: x => x < 3, keys: () => spy(counter()) }));
      return result instanceof Set ? [...result] : result;
    });
for (const C of [Map, Set]) {
  class Safe extends C {}
  Object.setPrototypeOf(Object.defineProperties(Safe.prototype, Object.getOwnPropertyDescriptors(C.prototype)), null);
  const table = new Safe([[one, 2]]);
  show("no prototype", () => [table.size, table.has(one), [...table]]);
  show("other kind", () => (C === Map ? Set : Map).prototype.has.call(table, one));
}
show("source", () =>
  JSON.parse('{"a":[1.0,"x"],"a":[2e0],"b":12345678901234567890}', (key, value, { source }) => source ?? value),
);
show("raw", () => [JSON.rawJSON("1e1000"), JSON.isRawJSON({ rawJSON: "1" })]);
show("boxed", () =>
  JSON.stringify([Object.assign(new Number(1), { valueOf: () => 2 }), Object(Symbol())], null, new Number(one)),
);
show("capability", () =>
  Promise.resolve.call(function (executor) {
    (executor(show, show), executor(show, show));
  }),
);
show("lengths", () =>
  [Date.prototype.setHours, Math.random, WeakMap, Promise.prototype.then].map(f => f.name + f.length),
);

// Bound functions and changed built-ins
class Base {
  static shared = one;
}
show("bound", () => [class extends Base {}.bind().shared, "prototype" in Base.bind()]);
for (const value of [one, true]) {
  show("added", () => [value.doubled()]);
  Object.getPrototypeOf(value)["double" + "d".repeat(one)] = function () {
    return this + this;
  };
  show("added", () => value.doubled());
}

for (const f of [Promise.resolve, Promise.all, Date.now]) show("source", () => String(f));

// A compiler has this helper of TypeScript in a string.
console.log(`var d = Object.getOwnPropertyDescriptor(m, k);
  if (!d || ("get" in d ? !m.__esModule : d.writable)) return;`);
show("source", () => String(new Proxy(() => one, {})));
show("no iterator", () => Iterator.prototype.every.call("text", () => one));
for (const resource of [one, {}, { [Symbol.dispose]: one }])
  show("no resource", () => {
    using _ = resource;
  });
show("suppressed", () => {
  const { error, suppressed, message } = new SuppressedError(one, 2, "both");
  return [error, suppressed, message];
});
