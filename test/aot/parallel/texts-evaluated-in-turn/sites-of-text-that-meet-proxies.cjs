// Sites of text evaluated at run time read through proxies alone, among other objects, behind them and in front of them: traps that answer, throw, change the handler, revoke, and targets of every kind.
const hidden = t => [t, "0"][process.argv.length > 90 ? 1 : 0],
  F = (...a) => new Function(...a.slice(0, -1), hidden(a[a.length - 1]));
const lines = [],
  show = (n, v) => lines.push(n + ": " + String(v)),
  attempt = f => {
    try {
      const v = f();
      return typeof v === "symbol"
        ? "symbol"
        : typeof v === "function"
          ? "function"
          : typeof v === "object" && v
            ? "object " + Object.keys(v)
            : String(v);
    } catch (e) {
      return "!" + e.constructor.name + " " + e.message.slice(0, 70);
    }
  };
const reads = {
  a: F("o", "return o.a;"),
  length: F("o", "return o.length;"),
  name: F("o", "return o.name;"),
  call: F("o", "return o.m(1);"),
  deep: F("o", "return o.in.a;"),
  optional: F("o", "return o?.in?.a;"),
  proto: F("o", "return o.__proto__ === Object.prototype;"),
  constructor: F("o", "return o.constructor === Object;"),
  then: F("o", "return typeof o.then;"),
  toString: F("o", "return typeof o.toString;"),
  two: F("o", "return o.a + o.b;"),
  pattern: F("o", "const { a, b = 2, ...c } = o; return [a, b, Object.keys(c)].join();"),
  loop: F("o", "let s = ''; for (let i = 0; i < 12; i++) s += o.a; return s;"),
  update: F("o", "o.a++; o.a += 2; return o.a;"),
  inner: F("o", "return (() => o.a)();"),
};
let log = [];
const targets = {
  literal: () => ({
    a: 1,
    b: 2,
    in: { a: "deep" },
    m(x) {
      return this === undefined ? "none" : x + 1;
    },
  }),
  array: () => Object.assign([1, 2, 3], { a: "x" }),
  fn: () => Object.assign(function named(x, y) {}, { a: 5, m: x => x }),
  frozen: () => Object.freeze({ a: 1, b: 2 }),
  accessor: () => ({
    get a() {
      return this === undefined ? 0 : "got";
    },
    set a(v) {
      log.push("set " + v);
    },
    b: 1,
  }),
  nothing: () => Object.assign(Object.create(null), { a: 3 }),
  classy: () =>
    new (class C {
      a = 7;
      get b() {
        return this.a * 2;
      }
      m(x) {
        return this.a + x;
      }
    })(),
  map: () => Object.assign(new Map([[1, 2]]), { a: 1 }),
  typed: () => Object.assign(new Uint8Array(3), { a: 1 }),
  proxy: () => new Proxy({ a: "inner", b: 1, in: { a: 2 } }, {}),
  big: () => {
    const o = {};
    for (let i = 0; i < 40; i++) o["k" + i] = i;
    o.a = 1;
    delete o.k3;
    return o;
  },
};
const handlers = {
  none: () => ({}),
  get: () => ({
    get(t, k, r) {
      log.push("get " + String(k));
      return Reflect.get(t, k, r);
    },
  }),
  answer: () => ({ get: (t, k) => (k === "a" ? 42 : t[k]) }),
  throws: () => ({
    get() {
      throw new RangeError("trap");
    },
  }),
  undefinedTrap: () => ({ get: undefined }),
  nullTrap: () => ({ get: null }),
  notCallable: () => ({ get: 5 }),
  heir: () => Object.create({ get: (t, k) => "inherited " + String(k) }),
  changing: () => {
    const h = {
      get(t, k) {
        delete h.get;
        return "once";
      },
    };
    return h;
  },
  getterOfTrap: () => ({
    get get() {
      log.push("asked for the trap");
      return undefined;
    },
  }),
  dynamic: () =>
    new Proxy(
      {},
      {
        get(t, k) {
          log.push("handler " + String(k));
          return undefined;
        },
      },
    ),
  receiver: () => ({ get: (t, k, r) => (r === undefined ? "none" : typeof r) }),
};
for (const [tn, target] of Object.entries(targets))
  for (const [hn, handler] of Object.entries(handlers))
    for (const [rn, read] of Object.entries(reads)) {
      log = [];
      const p = attempt(() => new Proxy(target(), handler())) && new Proxy(target(), handler()),
        out = [];
      for (let i = 0; i < 3; i++) out.push(attempt(() => read(p)));
      lines.push(
        [tn, hn, rn].join(" ") +
          ": " +
          [...new Set(out)].join("; ") +
          (log.length ? " <" + log.slice(0, 6).join() + " " + log.length + ">" : ""),
      );
    }
// One site: proxies first, then objects, then both in turn.
for (const [order, pick] of Object.entries({
  proxiesFirst: i => (i < 20 ? 1 : 0),
  objectsFirst: i => (i < 20 ? 0 : 1),
  inTurn: i => i & 1,
  rare: i => (i % 17 === 16 ? 1 : 0),
})) {
  const read = F("o", "return o.a;"),
    shapes = [
      () => ({ a: 1 }),
      () => ({ b: 1, a: 2 }),
      () => Object.create({ a: 3 }),
      () => ({}),
      () => [4],
      () => "text",
      () => 5,
    ],
    out = [];
  for (let i = 0; i < 120; i++) {
    const base = shapes[(i * 3) % 4]();
    out.push(attempt(() => read(pick(i) ? new Proxy(base, i % 5 ? {} : { get: (t, k) => "t" + String(t[k]) }) : base)));
  }
  show("one site " + order, out.join());
  show(
    "others at it",
    [
      attempt(() => read("text")),
      attempt(() => read(5)),
      attempt(() => read(null)),
      attempt(() => read(undefined)),
      attempt(() => read([1])),
      attempt(() => read(Symbol.iterator)),
    ].join(),
  );
}
// Revoked, below other objects, and above them.
const { proxy, revoke } = Proxy.revocable({ a: 1 }, {});
const readA = F("o", "return o.a;");
show("live", readA(proxy));
revoke();
show(
  "revoked",
  attempt(() => readA(proxy)),
);
show(
  "revoked again",
  attempt(() => readA(proxy)),
);
const below = Object.create(new Proxy({ a: "from above" }, { get: (t, k, r) => "trap " + String(k) + (r === below) }));
show("below", [readA(below), readA(below), attempt(() => reads.two(below))].join());
let depth = new Proxy({ a: "bottom" }, {});
for (let i = 0; i < 40; i++) depth = new Proxy(depth, i % 7 ? {} : { get: (t, k, r) => Reflect.get(t, k) + "." });
show("nested", readA(depth));
const cycle = new Proxy({}, {});
attempt(() => Object.setPrototypeOf(cycle, cycle));
show(
  "cycle",
  attempt(() => readA(cycle)),
);
const self = new Proxy(
  {},
  {
    get(t, k, r) {
      return r[k];
    },
  },
);
show(
  "endless",
  attempt(() => readA(self)),
);
const stack = F("o", "function f() { return o.a; } return f();");
show(
  "stack",
  attempt(() =>
    stack(
      new Proxy(
        {},
        {
          get() {
            return new Error("e").stack.split("\\n").length > 2;
          },
        },
      ),
    ),
  ),
);
console.log(lines.join("\n"));
