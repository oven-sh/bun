// { ...o } by text made at run time of objects that the program made: literals of every kind, instances, objects that gained, lost and redefined names, accessors, symbols, indexes, frozen ones, ones of many names and of another prototype; what the copy holds, in which order, with which flags, and that neither sees the other's later stores.
"use strict";
const hidden = t => [t, "0"][process.argv.length > 90 ? 1 : 0],
  F = (...a) => new Function(...a.slice(0, -1), hidden(a[a.length - 1]));
const vm = require("node:vm");
const lines = [];
const told = f => {
  try {
    return String(f());
  } catch (e) {
    return e.name + ": " + e.message;
  }
};
const copy = F("o", "return { ...o };"),
  more = F("o", "v", "return { ...o, extra: v, a: v };"),
  behind = F("o", "v", "return { first: v, ...o };"),
  two = F("o", "p", "return { ...o, ...p };"),
  rest = F("o", "const { a, ...r } = o; return r;"),
  read = F("o", "const { ...r } = o; return r.a;"),
  assigned = F("o", "return Object.assign({}, o);");
const calls = [];
class Point {
  constructor(a, b) {
    this.a = a;
    this.b = b;
  }
  get sum() {
    return this.a + this.b;
  }
  method() {
    return 1;
  }
}
class Hidden extends Point {
  #secret = 5;
  static s = 1;
  c = [1];
  secret() {
    return this.#secret;
  }
}
const symbol = Symbol("own"),
  other = Symbol("other");
const makers = {
  empty: i => ({}),
  small: i => ({ a: i, b: "t" + i }),
  kinds: i => ({
    a: i / 2,
    b: null,
    c: undefined,
    d: true,
    e: [i],
    f: { x: i },
    g: () => i,
    h: 10n,
    i: "s",
    j: -0,
    k: NaN,
  }),
  nested: i => ({ a: { b: { c: i } }, d: [{ e: i }] }),
  method: i => ({
    a: i,
    m() {
      return this.a;
    },
    async n() {},
    *g() {},
  }),
  optional: i => (i & 1 ? { a: i, b: 2 } : { a: i }),
  absent: i => {
    const o = { a: i, b: 1, c: 2 };
    if (i & 1) delete o.b;
    return o;
  },
  again: i => {
    const o = { a: i, b: 1, c: 2 };
    delete o.a;
    o.a = i + 1;
    return o;
  },
  added: i => {
    const o = { a: i };
    o.z = 1;
    o.y = "late" + i;
    return o;
  },
  many: i => Object.fromEntries(Array.from({ length: 70 }, (_, k) => ["n" + k, k + i])),
  "many written": i => ({
    n0: i,
    n1: 1,
    n2: 2,
    n3: 3,
    n4: 4,
    n5: 5,
    n6: 6,
    n7: 7,
    n8: 8,
    n9: 9,
    n10: 10,
    n11: 11,
    n12: 12,
    n13: 13,
    n14: 14,
    n15: 15,
    n16: 16,
    n17: 17,
  }),
  getter: i => ({
    a: 1,
    get b() {
      calls.push("b" + i);
      return i;
    },
    set b(v) {},
    c: 3,
  }),
  "late getter": i => {
    const o = { a: 1, b: 2 };
    Object.defineProperty(o, "b", {
      get() {
        calls.push("late");
        return i;
      },
      enumerable: true,
      configurable: true,
    });
    return o;
  },
  "hidden name": i => {
    const o = { a: 1, b: i, c: 3 };
    Object.defineProperty(o, "b", { enumerable: false });
    return o;
  },
  "shown again": i => {
    const o = { a: 1, b: i, c: 3 };
    Object.defineProperty(o, "b", { enumerable: false });
    Object.defineProperty(o, "b", { enumerable: true });
    return o;
  },
  "read only": i => {
    const o = { a: 1, b: i };
    Object.defineProperty(o, "b", { writable: false, configurable: false });
    return o;
  },
  frozen: i => Object.freeze({ a: i, b: 2 }),
  sealed: i => Object.seal({ a: i, b: 2 }),
  closed: i => Object.preventExtensions({ a: i, b: 2 }),
  symbols: i => ({ a: i, [symbol]: "y", b: 2, [other]: i }),
  "late symbol": i => {
    const o = { a: i, b: 1 };
    o[symbol] = i;
    return o;
  },
  indexes: i => ({ b: 1, 3: "three", a: i, 1: "one" }),
  "late index": i => {
    const o = { b: 1, a: i };
    o[7] = "seven";
    o[2] = i;
    return o;
  },
  proto: i => JSON.parse('{"a":1,"__proto__":{"x":' + i + '},"b":2}'),
  "below another": i => Object.setPrototypeOf({ a: i, b: 1 }, { inherited: 1 }),
  "no prototype": i => Object.setPrototypeOf({ a: i, b: 1 }, null),
  "made below": i => {
    const o = Object.create({ inherited: 2 });
    o.a = i;
    return o;
  },
  point: i => new Point(i, 2),
  hidden: i => new Hidden(i, 3),
  "hidden and more": i => {
    const o = new Hidden(i, 3);
    o.late = 1;
    return o;
  },
  "class of functions": i => {
    function P() {
      this.a = i;
      this.b = 2;
    }
    P.prototype.c = 1;
    return new P();
  },
  list: i => [i, "b", , 4],
  text: i => "te" + i,
  "wide text": i => "Ж" + i,
  number: i => i,
  nothing: i => (i & 1 ? null : undefined),
  boxed: i => new String("bo" + i),
  map: i => Object.assign(new Map([[1, 2]]), { a: i }),
  date: i => Object.assign(new Date(0), { a: i }),
  error: i => Object.assign(new Error("e" + i), { a: i }),
  closure: i => Object.assign(() => i, { a: i, b: 2 }),
  proxy: i =>
    new Proxy(
      { a: i, b: 2 },
      {
        ownKeys(t) {
          calls.push("keys");
          return Reflect.ownKeys(t);
        },
        get(t, k) {
          calls.push("get " + String(k));
          return t[k];
        },
      },
    ),
  "class itself": i => Hidden,
  "from a file": i => JSON.parse('{"a":' + i + ',"b":[1,2],"c":{"d":null}}'),
  spread: i => ({ ...{ a: i, q: 1 }, r: 2 }),
  "null member": i => ({ a: null, b: i & 1 ? null : { x: 1 } }),
  bytes: i => Object.assign(new Uint8Array([1, 2]), { a: i }),
};
const shown = o =>
  o === null || (typeof o !== "object" && typeof o !== "function")
    ? String(o)
    : Reflect.ownKeys(o)
        .filter(k => !/^(stack|line|column|sourceURL|originalLine|originalColumn)$/.test(String(k)))
        .map(k => {
          const d = Object.getOwnPropertyDescriptor(o, k);
          return (
            String(k) +
            (d.get || d.set
              ? "(accessor)"
              : ":" +
                (typeof d.value === "function"
                  ? "f"
                  : typeof d.value === "object" && d.value !== null
                    ? JSON.stringify(d.value)
                    : Object.is(d.value, -0)
                      ? "-0"
                      : String(d.value))) +
            (d.enumerable ? "" : " hidden") +
            (d.writable === false ? " fixed" : "") +
            (d.configurable ? "" : " kept")
          );
        })
        .join(", ") +
      (Object.getPrototypeOf(o) === Object.prototype
        ? ""
        : " <" + (Object.getPrototypeOf(o) === null ? "null" : "other") + ">");
for (const [kind, make] of Object.entries(makers))
  for (let i = 0; i < 4; i++) {
    const o = make(i),
      r = [];
    for (const f of [copy, assigned, rest, read]) r.push(told(() => shown(f(o))));
    r.push(
      told(() => shown(more(o, i + 10))),
      told(() => shown(behind(o, "v"))),
      told(() => shown(two(o, { b: "over", z: i }))),
      told(() => shown(two({ z: 1, a: "under" }, o))),
    );
    lines.push(`${kind} ${i}: ${r.join(" | ")}`);
    const c = told(() => {
      const c = copy(o);
      c.a = "changed";
      c.new = 1;
      delete c.b;
      return shown(c);
    });
    lines.push(
      `${c} / ${told(() => shown(o))} ${told(() => Object.isFrozen(copy(o)) + "" + Object.isExtensible(copy(o)))}`,
    );
  }
lines.push(calls.length + " " + calls.join(" ").slice(0, 1500));
const shared = {
    a: 1,
    list: [1],
    f() {
      return this;
    },
  },
  one = copy(shared),
  second = copy(one);
one.list.push(2);
one.a = 2;
shared.a = 3;
lines.push([one.a, second.a, shared.a, second.list.length, one.f === shared.f, one.f() === one].join());
const loop = F(
  "l",
  "let r = 0; for (let i = 0; i < 4000; i++) { const o = l[i % l.length], c = { ...o }; c.n = i; r = (r * 31 + (c.a | 0) + Object.keys(c).length + (c === o ? 1 : 0)) | 0; const d = { ...c, a: i }; r = (r + d.a + d.n) | 0; } return r;",
);
lines.push(
  loop([
    makers.small(1),
    makers.kinds(2),
    makers.optional(1),
    makers.optional(2),
    makers.absent(1),
    makers.added(1),
    makers.point(3),
    makers["many written"](4),
  ]),
  loop([makers.small(1)]),
  loop([makers.point(1), makers.hidden(2)]),
);
const inside = vm.runInContext(
  hidden(
    "o => { const c = { ...o }; return [Object.keys(c).join(), Object.getPrototypeOf(c) === Object.prototype, c.a].join('/'); }",
  ),
  vm.createContext({}),
);
for (const kind of ["small", "kinds", "added", "point", "symbols", "frozen", "indexes"])
  lines.push(inside(makers[kind](1)));
const theirs = vm.runInContext("({ a: 1, b: 'of theirs', get c() { return 3; } })", vm.createContext({}));
lines.push(shown(copy(theirs)), shown(more(theirs, 2)));
const growing = [];
for (let i = 0; i < 300; i++) {
  const o = { a: i };
  o["k" + (i % 40)] = i;
  growing.push(Object.keys(copy(o)).join());
}
lines.push(growing.join(" "));
for (const l of lines) console.log(l);
console.log(lines.length);
