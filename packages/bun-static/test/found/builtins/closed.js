import { attempt, check, fail, kept, one, sealed, step, text, unread } from "./support.js";

check("a sort that throws keeps the elements", () => {
  const a = [3, one, undefined, , 2];
  return attempt(() => a.sort(fail).length) + text(a);
});
check("a comparator sees the array as it was", () => {
  const a = ["b", "a" + one, undefined];
  return text(a.sort((x, y) => a.indexOf(x) - a.indexOf(y)));
});
check("a sparse sort that throws", () => {
  const a = [3, 2, undefined];
  a[3e6 * one] = 1;
  return attempt(() => a.sort(fail).length) + text(a) + text(a.sort());
});
check("sorting holes that cannot be filled", () => text(Object.preventExtensions(new Array(3 * one)).sort()));
check("pushing nothing on a frozen array", () => Object.freeze([one]).push());
check("shifting a sealed array", () => {
  const a = Object.seal([one, 2, 3]);
  return attempt(() => a.shift()) + text(a);
});
check("splicing a sealed array", () => {
  const a = Object.seal([one, 2, 3]);
  return attempt(() => a.splice(0, 2, 7).length) + text(a);
});
check("a bad length of a frozen array", () => (Object.freeze([one]).length = undefined));
check("concat on arguments", () =>
  (function () {
    return [].concat.call(arguments, 3).length;
  })(one, 2),
);
check("toString of arrays on an object", () => [].toString.call({ a: one }));
check("set without a length", () => new Uint8Array(one).set({}, 8));
check("set with a fractional length", () => {
  const a = new Uint8Array(3);
  return (a.set({ length: 1.5, 0: one, 1: 2 }), a.join());
});
check("Object as a method", () => ({ convert: Object }).convert({ a: one }).a);
class Plain extends Object {
  a = one;
}
check("Object as a base", () => new Plain({ a: 5 }).a + " " + (new Plain() instanceof Plain));
check("a bound async function", () => {
  const f = (async () => one).bind(null);
  return f.constructor.name + Object.prototype.toString.call(f);
});
check("the order of Error's toString", () =>
  Error.prototype.toString.call({
    name: { toString: () => step("name") },
    get message() {
      return step("message");
    },
  }),
);
check("the position of setBigInt64 comes first", () => new DataView(new ArrayBuffer(8)).setBigInt64(-one, 1));
check("a key before a rest is converted once", () => {
  const { [{ toString: () => step("key") }]: a, ...rest } = { 1: 2, b: 3 };
  return a + Object.keys(rest);
});
class Counted {
  get [Symbol.iterator]() {
    return (step("get"), () => [one].values());
  }
}
check("Array.from asks once", () => text(Array.from(new Counted())));
check("concat without a receiver", () => {
  const f = [].concat;
  return f(one).length;
});
check("the prototype of arguments", () => {
  return (function () {
    return (
      String(arguments) +
      Object.prototype.toString.call(arguments) +
      (Object.getPrototypeOf(arguments) === Object.prototype)
    );
  })(one);
});
check("defining past a typed array", () => {
  const t = new Uint8Array(one);
  return attempt(
    () => Object.defineProperty(t, 5, { value: 1, writable: true, enumerable: true, configurable: true }).length,
  );
});
check("at keeps the first length", () => {
  const a = [1, 2, one];
  return a.at({
    valueOf() {
      a.push(4, 5);
      return 4;
    },
  });
});
check("an unlisted descriptor", () => {
  const s = Symbol();
  const d = Object.defineProperty({}, s, { value: { value: one } });
  return Object.defineProperties({}, d)[s];
});
check("Array.from does not bind", () => {
  return (
    text(Array.from([one], undefined, {})) +
    text(
      Array.from(
        [one],
        Object.assign(
          function () {
            return this.a;
          },
          { bind: null },
        ),
        { a: 4 },
      ),
    )
  );
});
check("the keys of a pattern", () => {
  return (
    Object.getOwnPropertyDescriptor(Object.freeze([one]), "length").writable +
    " " +
    Object.getOwnPropertyDescriptor(Object.seal([one]), "length").writable +
    Object.getOwnPropertyNames(Object.assign(/a/, { 0: one }))
  );
});
check("push on a number", () => {
  return [].push.call(one, 1, 2);
});
check("String.raw reads in order", () => {
  const raw = ["a", "b", "c"];
  return String.raw({ raw }, { toString: () => (raw.length = one) }, 2);
});
check("deleting nothing from a frozen function", () => delete Object.freeze(() => one).a);
check("one symbol needs no sorting", () => [Symbol.for("a" + one)].toSorted().length);
check("deleting a frozen property that nothing reads", () => delete Object.freeze(unread).neverRead);
check("storing a sealed property that nothing reads", () =>
  sealed.map(o => attempt(() => (Object.seal(o).optional = 2))).join(),
);
check("a borrowed reverse keeps the length", () => {
  const o = { reverse: [].reverse, 0: "x", 1: "y", length: -4294967294 * one };
  o.reverse();
  return o.length + o[0];
});
check("a join that is no function", () => String(Object.assign([], { join: one })));
check("fromAsync is a method", () => "prototype" in Array.fromAsync);
check("concat wraps its receiver", () => typeof [].concat.bind(one)()[0]);
check("arguments from the build", () => Object.prototype.toString.call(kept));
check("a borrowed method with spread arguments", () => {
  const o = { 0: 1, 1: 2, length: 2, m: [].splice };
  const a = [0, one];
  o.m(...a);
  return text(o);
});
check("concat with spread arguments", () => {
  const f = [].concat.bind(1, 2);
  return f(...[3, one].slice()).join();
});
check("the end of a slice empties the array", () => {
  const a = [one, 2, 3];
  return a.slice(1, one ? { valueOf: () => ((a.length = 0), 3) } : 1)[0];
});
// LAST
Array.fromAsync({ length: 2, 0: one }).then(list => console.log("fromAsync", text(list)));
(async () => {
  for await (const x of { [Symbol.iterator]: () => one });
})().catch(error => console.log(error.name));
(async () => {
  for (let n = 0; n < 8; n++) console.log("job", await n);
})();
check("a slice keeps its length if a position shortens the array", () => {
  const a = [1, 2, 3, one];
  const shortens = n => (one ? { valueOf: () => (a.pop(), n) } : 0);
  return text(a.slice(1, shortens(4))) + text(a.slice(shortens(-1)));
});
check("the sort of arrays on what may be a view", () =>
  [[3, 10], new Uint8Array([3, 10, one])].map(a => text([].sort.call(a))).join(),
);
check("a view refuses a very long array", () => {
  const a = [1];
  a.length = 2 ** 31 * one;
  new Uint8Array(4).set(a);
});
check("a sparse sort", () => {
  const a = [3, undefined];
  a[300000 * one] = 2;
  return text(a.sort());
});
check("toSpliced", () => {
  const a = [1, , 3, one];
  return [
    a.toSpliced(),
    a.toSpliced(1),
    a.toSpliced(-1, 9, 7, 8),
    a.toSpliced(2, -1, 5),
    a.toSpliced(undefined),
    a.toSpliced(1, undefined),
  ]
    .map(text)
    .join();
});
check("the length of three numbers rounds each product", () =>
  [0, -0, 0.1, -1.5, 1.5, 7 / 3, 1e200, 5e-324]
    .flatMap((x, _, all) => all.map(y => [Math.hypot(x, y, one), Math.hypot(x * one, x, y)].join()))
    .join(),
);
check("matchAll from far behind the end", () => {
  const pattern = /./g;
  for (const index of [2 ** 31, 2 ** 32, Infinity])
    ((pattern.lastIndex = index * one), step([..."ab".matchAll(pattern)].length));
});
