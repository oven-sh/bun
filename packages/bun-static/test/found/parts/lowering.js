// Each line of the output is compared with that of Bun.
import { check, isTraining, opaque } from "./check.js";

check("a call of an optional chain in parentheses", log => {
  const [none, some] = [
    opaque(undefined),
    opaque({
      n: 1,
      m() {
        return this.n;
      },
      f: () => undefined,
    }),
  ];
  log(none?.m?.(log("skipped")), (some?.m)(), some?.m?.(), some.g?.()?.(), some?.f()?.().x);
  // prettier-ignore
  log((none?.m)?.(log("skipped")).x, (some?.m)?.(), (some?.g)?.().x, (some?.f())?.());
  (none?.m)(log("evaluated first"));
});
check("a computed key beside a rest is converted once", log => {
  const { [opaque({ toString: () => (log("key"), "a") })]: a, ...rest } = opaque({ a: 1, b: 2, c: 3 });
  log(a, rest);
});
check("an elision reads its element", log => {
  const [, second] = Object.defineProperty(opaque([1, 2]), 0, { get: () => log("first") });
  const [, last] = new Proxy([1, 2], { get: (list, key) => (log(String(key)), list[key]) });
  log(second, last);
});
check("a pattern that has passed the end stays there", log => {
  let [list, rest] = [opaque([])];
  [, list[4], ...rest] = list;
  log(rest);
});
check("members of arguments", log => {
  function peek(key) {
    return typeof arguments[key];
  }
  function inner(key) {
    return (() => typeof arguments[key])();
  }
  function spelled() {
    return typeof arguments["map"];
  }
  function quoted() {
    return [arguments["length"], arguments["0"], arguments["1"]];
  }
  log(quoted(), quoted(opaque(7)));
  for (const key of ["length", "0", "toString", 0, 1]) log(peek(opaque(key)), inner(opaque(key)), spelled());
});
check("for-in over a long string", log => {
  for (const key in opaque("more than sixteen characters")) log(key);
});
check("slashes", log => {
  const o = opaque({
    in: 8,
    of: 6,
    yield: 4,
    *tests(text) {
      yield /a/.test(text);
      yield /=/.test(text);
      yield o.yield / 2;
    },
  });
  log(...o.tests("a"), o?.in / 2, o?.of / 2);
});
check("freezing a proxy passes over a key that has gone", log => {
  const defineProperty = (o, key, d) => delete o.b && Reflect.defineProperty(o, key, d);
  log(Object.freeze(new Proxy(opaque({ a: 1, b: 2 }), { defineProperty })));
});
check("a class in a field, where an arrow function calls super", log => {
  class Outer extends opaque(Object) {
    literal = {
      __proto__: { a: 1 },
      get above() {
        return super.a;
      },
    };
    Inner = class Named {
      #get() {
        return Named;
      }
      static is = o => o.#get() === Named;
    };
    constructor() {
      (() => super())();
    }
  }
  const { Inner, literal } = new Outer();
  log(Inner.is(new Inner()), literal.above);
});
check("for-in does not use the iterator of arrays", log => {
  const steps = Object.getPrototypeOf([][Symbol.iterator]());
  const { next } = steps;
  try {
    if (!isTraining) steps.next = () => ({ done: true });
  } catch (error) {
    if (!/sealed/.test(error)) throw error;
  }
  for (const key in opaque({ a: 1 })) var found = key;
  if (!isTraining) steps.next = next;
  log(found);
});

check("a store to what inherits from the wrapper of a long string", log => {
  const wrapper = Object(opaque("longer than sixteen characters"));
  const heir = Object.create(wrapper);
  heir.mine = 1;
  wrapper.own = 2;
  log(Object.keys(heir), wrapper.mine, heir.own, Reflect.set(wrapper, "none", 1, undefined));
});

check("arguments as a computed key, and as the value of one", log => {
  function asKey() {
    return { "[object Arguments]": 1 }[arguments];
  }
  function asValue(key) {
    return { [key]: arguments };
  }
  log(asKey(2), asValue(opaque("k")));
});
