import "./closed.js";
import { attempt, check, fail, one, step, text } from "./support.js";

check("a proxy of an arrow is no constructor", () => typeof Reflect.construct(Object, [], new Proxy(() => one, {})));
for (const define of [
  (o, d) => Object.defineProperty(o, "stack", d),
  (o, d) => Object.defineProperty(o, "stack!".slice(0, -one), d),
  (o, d) => Object.defineProperties(o, { stack: d }),
  (o, d) => Reflect.defineProperty(o, "stack", d),
])
  for (const d of [
    { enumerable: true },
    { value: "mine" },
    { get: () => "mine" },
    { writable: true, configurable: true },
    { value: "mine", writable: true, configurable: true },
    { value: "mine", writable: false, configurable: false },
  ])
    check("defining a stack that has not been read", () =>
      [new Error("a" + one), new (class extends TypeError {})("b"), {}, new Error("c")]
        .map(o => {
          define(o, d);
          const { writable, enumerable, configurable } = Object.getOwnPropertyDescriptor(o, "stack");
          return [o.stack?.split("\n")[0], writable, enumerable, configurable];
        })
        .join(" "),
    );
check("new String of a symbol", () => typeof Reflect.construct(String, [Symbol()]));
check("a key that is deleted from a proxy in a loop", () => {
  const p = new Proxy({ a: one, b: 2, c: 3 }, {});
  for (const key in p) (step(key), delete p.b);
});
check("a loop over a proxy of an array", () => {
  for (const key in new Proxy([one], {})) step(key);
  for (const key in Object.create(new Proxy([one], {}))) step(key);
  for (const key in new Proxy([], {})) return key;
});
check("AggregateError iterates", () =>
  text(new AggregateError(Object.assign([1], { [Symbol.iterator]: () => [7, 8].values() })).errors),
);
check("a bad view of a detached buffer", () => {
  const b = new ArrayBuffer(one);
  b.transfer();
  return attempt(() => new Uint8Array(b, 0, -1)) + attempt(() => new DataView(b, Infinity));
});
check("cloning an error without a prototype", () => {
  const e = Object.setPrototypeOf(new Error("x" + one), null);
  return structuredClone(e) instanceof Error;
});
check("fromAsync of a subclass", () => {
  class L extends Array {}
  L.fromAsync([one]).then(r => console.log("19", r instanceof L));
});
check("a transfer within a transfer", () => {
  const b = new ArrayBuffer(8 * one);
  return b.transfer({
    valueOf() {
      b.transfer();
      return 4;
    },
  }).byteLength;
});
check("toLocaleString of a cycle", () => {
  const a = [one];
  a.push(a);
  return attempt(() => a.toLocaleString()) + a.join();
});
check("join from a getter", () => {
  const a = Object.defineProperty([1, 2], 0, {
    get() {
      return a.join() + one;
    },
  });
  return a.join();
});

check("an heir of a promise", () => typeof Object.create(Promise.resolve(one)).then());
check("an heir of a helper", () => {
  return Object.create([one].values().take(1)).return().done;
});
check("sorting one character", () => {
  return typeof [].sort.call("a");
});
check("a tag that revokes", () => {
  const { proxy, revoke } = Proxy.revocable({}, { get: () => revoke() });
  return Object.prototype.toString.call(proxy);
});
check("cloning the properties of a map", () => {
  return structuredClone(Object.assign(new Map(), { a: one })).a;
});
check("a replaced method of maps", () => {
  const { set } = Map.prototype;
  // A sealed program refuses that.
  attempt(() => (Map.prototype.set = () => step("set")));
  try {
    return Symbol.for("a" + one) === Symbol.for("a" + one) && structuredClone([[one]]).length;
  } finally {
    attempt(() => (Map.prototype.set = set));
  }
});
check("descriptors of the prelude inherit nothing", () => {
  const a = Object.preventExtensions([one, 2]);
  attempt(() => Object.defineProperty(Object.prototype, "keys", { value: 1, configurable: true }));
  attempt(() => (Object.prototype.get = 1));
  try {
    return a.shift() + new Set([one]).union(new Set([2])).size;
  } finally {
    attempt(() => delete Object.prototype.get && delete Object.prototype.keys);
  }
});
check("new.target that is undefined", () => typeof Reflect.construct(function () {}, [], undefined));
check("cloning a view without its prototype", () =>
  structuredClone(Object.setPrototypeOf(new Int16Array([one, 2]), {})).join(),
);
check("a detached buffer comes before the length", () => {
  const b = new ArrayBuffer(one);
  return (b.transfer(), new DataView(b, 0, { valueOf: () => step("length") }));
});
check("a rest of a list that has become sparse", () => {
  const a = [undefined];
  const [b = (a[140000] = one), ...rest] = a;
  return rest.length;
});
// LAST
const broken = Object.defineProperty(Promise.resolve(one), "constructor", { get: fail });
(async function* () {})()
  .return(broken)
  .catch(error => console.log("returning a broken promise", error.name));
check("a loop over a proxy that inherits many keys", () => {
  const above = {};
  for (let i = 0; i < 100000 * one; i++) above["k" + i] = i;
  const target = Object.create(above);
  for (let i = 0; i < 20; i++) target["k" + i] = i;
  let count = 0;
  for (const key in new Proxy(target, {})) count++;
  return count;
});
check("a comparator seals an array with a hole", () => {
  const a = [, one, 2, 3];
  return attempt(() => a.sort((x, y) => (Object.seal(a), y - x)).length) + text(a);
});
check("instanceof ignores the prototype of a bound function", () => {
  function Target() {}
  function Other() {}
  const [plain, changed] = [Target.bind(one), Target.bind(one)];
  delete changed.length;
  let answers = "";
  for (const bound of [plain, changed])
    for (let n = 0; n < 200; n++) {
      if (n === 100) bound.prototype = Other.prototype;
      const answer = [typeof bound.prototype, new Target() instanceof bound, new Other() instanceof bound] + " ";
      if (!answers.endsWith(answer)) answers += answer;
    }
  return answers;
});
check("reversing a sealed hole", () => text(Object.seal([one, 2, ,]).reverse()));
check("a list is read before it is converted", () => {
  const a = [
    1,
    2,
    {
      valueOf() {
        a.length = 0;
        return 5;
      },
    },
    4 * one,
  ];
  return new Uint8Array(a).join();
});
check("from collects first", () => {
  return Uint8Array.from(
    (function* () {
      yield step("a");
      yield step("b");
    })(),
    x => step("f"),
  ).join();
});
check("a typed array hides the elements of its prototypes from a loop", () => {
  const view = Object.setPrototypeOf(new Uint8Array(one), { 0: 0, 1: 1, "-1": 2, 1.5: 3, name: 4 });
  for (const o of [view, Object.create(view)]) for (const key in o) step(key);
});
for (const x of [{}, one]) check("an heir of a function is no class", () => x instanceof Object.create(fail));
for (const [make, ...uses] of [
  [() => new Date(one), o => o.getTime(), o => o.setFullYear(2000), o => +o, o => JSON.stringify(o), o => new Date(o)],
  [
    () => new URL("http://host/?a=" + one),
    o => o.href,
    o => o.host,
    o => o.searchParams,
    o => (o.hash = "a"),
    o => (o.href = "a:b"),
  ],
  [() => new URLSearchParams("a=" + one), o => o.get("a"), o => o.size, o => o.append("b", "c"), o => [...o]],
  [() => new AbortController(), o => o.signal, o => o.abort()],
  [() => new Intl.Collator("en"), o => o.compare],
])
  for (const use of uses) {
    const real = make();
    for (const o of [real, Object.create(real), real])
      check("an heir is no " + real.constructor.name, () => typeof use(o));
  }
for (const x of ["ab", "ab".repeat(20), 12345678])
  for (const key of [one, 7, "length"])
    for (const store of [o => (o[key] = 5), o => Reflect.set(o, key, 5, o), o => Reflect.set(o, key, 5, {})])
      for (const heirOf of [o => o, Object.create, o => Object.create(Object.create(o, { 1: {} }))])
        check("an heir may shadow the character of a string", () => {
          const o = heirOf(Object.defineProperty(Object(x), 7, {}));
          return [store(o), o[key]].join();
        });
