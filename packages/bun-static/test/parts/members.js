// Each fast path is warmed up, and then what it counts on changes. Only a run with an argument has the surprises.
const all = process.argv.length > 2;
const ROUNDS = 3000 + process.argv.length;
const warm = run => {
  let last;
  for (let n = 0; n < ROUNDS; n++) last = run(n);
  return last;
};
function show(name, run) {
  try {
    console.log(name, JSON.stringify(warm(run)));
  } catch (error) {
    console.log(name, error.name);
  }
}
/** Shows the result at first and after each change. */
function through(name, run, ...changes) {
  show(name, run);
  if (all) changes.forEach((change, n) => (change(), show(name + " " + n, run)));
}
let litter;
const churn = () => {
  for (let n = 0; n < 200_000; n++) litter = [n, { n }];
};

function constructors() {
  const log = [];
  function Point(x, y) {
    this.x = x;
    this.y = y;
    this.tags = [];
    this.z = 0;
  }
  Point.prototype.mark = 0;
  const make = n => {
    const p = new Point(n, "y" + n);
    return [p, p.mark, Object.getPrototypeOf(p) === Point.prototype, log.splice(0)];
  };
  const setter = key => () =>
    Object.defineProperty(Point.prototype, key, {
      set(value) {
        log.push(key, value, Object.keys(this));
      },
      configurable: true,
    });
  through(
    "new",
    make,
    () => (Point.prototype = { mark: 1 }),
    ...["x", "y", "z"].flatMap(key => [setter(key), () => delete Point.prototype[key]]),
    () => Object.setPrototypeOf(Point.prototype, Object.freeze({ tags: 1 })),
    () => Object.setPrototypeOf(Point.prototype, new Proxy({}, { set: (_, key) => !!log.push(key) })),
    () => (Point.prototype = 7),
    () => (Point.prototype = Object.assign([], { mark: 2 })),
    () => (Point.prototype = { mark: 3 }),
    churn,
  );
  const receivers = [
    () => ({}),
    () => ({ y: 1 }),
    () => ({ z: 1, tags: 2, y: 3, x: 4 }),
    () => ({ a: 1, b: 2, c: 3 }),
    () => Object.create(null),
    () => Object.preventExtensions({ x: 1 }),
    () => Object.freeze({ x: 1 }),
    () => [1],
    () => () => {},
    () => null,
    () => 5e-324,
    () => "text",
  ];
  const fill = o => (Point.call(o, 1, [2]), Object.entries(o));
  for (const receiver of all ? receivers : receivers.slice(0, 1)) show("called", () => fill(receiver()));
  if (all) show("mixed", n => fill(receivers[n % 5]()));

  let result;
  function Other(n) {
    this.n = n;
    this.n = this.twice = 2 * n;
    if (result === "throw") throw new RangeError();
    return result;
  }
  through("result", n => new Other(n), ...[1, null, "s", [1], { other: 1 }, "throw"].map(x => () => (result = x)));

  class Fields {
    first = [ROUNDS];
    second;
    constructor(n) {
      this.second = n;
      this.third = n;
      this.fourth = n;
    }
  }
  class More extends Fields {
    fifth = 5;
  }
  let target = Fields;
  through("fields", n => Reflect.construct(Fields, [n], target), ...[More, Point, Object].map(C => () => (target = C)));

  // Constructors die, and others take their addresses.
  let wrong = 0;
  for (let round = 0; round < (all ? 4000 : 50); round++) {
    function Brief() {
      this.round = round;
    }
    Brief.prototype = Object.create(round % 3 ? Fields.prototype : More.prototype, { of: { value: round } });
    for (let n = 0; n < 40; n++) {
      const o = (litter = new Brief());
      wrong += o.of !== o.round || !(o instanceof Brief) || o instanceof More !== !(round % 3);
    }
  }
  console.log("brief", wrong);

  // Old objects get young values.
  const old = Array.from({ length: 2000 }, () => ({}));
  churn();
  old.forEach((o, n) => Point.call(o, [n], { n }));
  churn();
  console.log(
    "old",
    old.every((o, n) => o.x[0] === n && o.y.n === n && !o.tags.length),
  );
}

function kinship() {
  function A() {}
  function B() {}
  function C() {}
  Object.setPrototypeOf(B.prototype, A.prototype);
  Object.setPrototypeOf(C.prototype, B.prototype);
  Object.setPrototypeOf(C, B);
  const values = [new A(), new B(), new C(), {}, [], A, 1, 5e-324, "s", null, Symbol(), 1n, Object.create(null)];
  values.push(new Proxy({}, { getPrototypeOf: () => B.prototype }), Object.create(new Proxy(new C(), {})));
  const classes = [A, B, C, B.bind(), Object, Array];
  const ask = () => classes.map(K => values.map(v => +(v instanceof K)).join(""));
  const judge = (K, value) => () =>
    Object.defineProperty(K, Symbol.hasInstance, { value, writable: true, configurable: true });
  const first = B.prototype;
  through(
    "instanceof",
    ask,
    () => Object.setPrototypeOf(B.prototype, null),
    () => Object.setPrototypeOf(B.prototype, Array.prototype),
    () => Object.setPrototypeOf(values[3], C.prototype),
    () => Object.setPrototypeOf(values[4], A.prototype),
    () => (B.prototype = A.prototype),
    () => (B.prototype = first),
    judge(B, v => v === 1),
    judge(B, Function.prototype[Symbol.hasInstance]),
    () => (B[Symbol.hasInstance] = v => v === "s"),
    () => delete B[Symbol.hasInstance],
    () => Object.setPrototypeOf(B, { [Symbol.hasInstance]: v => v === null }),
    () => Object.setPrototypeOf(B, Function.prototype),
    () => {
      (delete A.name, delete A.length);
      for (let n = 0; n < 40; n++) A["key" + n] = C.prototype;
    },
    churn,
    () => (C.prototype = 1),
  );
}

class Counter {
  count = 1;
  onlyMethod(n) {
    return this.count + n;
  }
  get onlyGetter() {
    return this.count;
  }
  get endlessGetter() {
    return this.endlessGetter + 1;
  }
  endlessMethod() {
    return this.endlessMethod() + 1;
  }
}
const withClosure = k => ({ onlyClosure: n => n + k });
function guesses() {
  const spelled = name => ["only", name].join("");
  const [method, getter, closure] = ["Method", "Getter", "Closure"].map(spelled);
  let o = new Counter();
  const become = (...list) => list.map(other => () => (o = other));
  through(
    "method",
    n => o.onlyMethod(n),
    ...become(
      { count: "c", [method]: o[method] },
      { [method]: Math.abs },
      { [method]: Counter },
      { [method]: 1 },
      null,
      o,
    ),
    () => (Counter.prototype[method] = n => -n),
  );
  through(
    "getter",
    () => o.onlyGetter,
    ...become({ [getter]: [() => 1, 2] }, {}, [], "s", 5e-324, { set [getter](_) {} }, undefined, Object.create(o), o),
    () => Object.defineProperty(Counter.prototype, getter, { get: () => "other" }),
    () => Object.defineProperty(Counter.prototype, getter, { value: [() => "data"] }),
  );
  if (all) (show("endless", () => o.endlessGetter), show("endless", () => o.endlessMethod()));
  o = withClosure(1);
  through("closure", n => o.onlyClosure(n), ...become(withClosure("k"), { [closure]: String }, { [closure]: {} }));

  // Enough places read this key for it to get a column.
  // prettier-ignore
  const often = o => [
    o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k,
    o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k,
    o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k,
    o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k,
    o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k,
    o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k, o.k,
  ].slice(-2);
  const dictionary = { gone: 1, k: "dictionary" };
  delete dictionary.gone;
  const many = Array.from({ length: 200 }, (_, n) => ({
    ["abcdefghij"[n % 10]]: n,
    ["lmnopqrstuvwxyzABCDE"[(n / 10) | 0]]: n,
    k: n,
  }));
  many.push(
    dictionary,
    {},
    Object.create({ k: "above" }),
    "s",
    1,
    true,
    Symbol(),
    1n,
    Object.assign([1], { k: "list" }),
  );
  many.push(Object.defineProperty({}, "k", { get: () => "getter" }), new Proxy({}, { get: () => "proxy" }));
  for (let n = 0; n < 3; n++)
    console.log(
      "column",
      many
        .slice(0, all ? Infinity : 9)
        .map(often)
        .join(),
    );
}

function lists() {
  class Stack extends Array {}
  const makers = [
    n => [1, "two" + n, { n }],
    () => [],
    () => [1, , ,],
    () => Object.setPrototypeOf([1, , ,], [7, 8, 9]),
    () => Object.freeze([1]),
    () => Object.seal([1]),
    () => Object.defineProperty([1], "length", { writable: false }),
    () => Stack.of(1, 2),
    () => /(a)/.exec("a"),
    () => new Uint8Array(2),
    () => ({ length: 1, 0: "x", pop: [].pop, push: [].push, slice: () => "own", values: [].values }),
    () => "text",
    () => (a, b) => {},
    () => 1,
  ];
  for (const make of all ? makers : makers.slice(0, 1)) {
    const on = (name, run) => show(name, n => run(make(n), n));
    on("pop", a => [a.pop(), a.pop(), a.length, ++a.length, a[a.length - 1]]);
    on("push", (a, n) => [a.push([n]), a.push(n), a]);
    on("slice", a => [a.slice(1), a.length]);
    on("length", a => a.length);
    on("in", a => [0, -0, 1, 0.5, -1, 3, NaN].map(n => n in a));
    on("spelled", a => (["0", "01", "3", "-1", "", "6"].forEach(key => (a[key] = key)), Object.entries(a)));
    on("steps", a => {
      const steps = a.values();
      return [0, 1, 2, 3, 4].map(() => steps.next());
    });
    on("listed", a => {
      const seen = [];
      for (const key in a) (seen.push(key), delete a[2]);
      return seen;
    });
  }
  show("growing", n => {
    const [a, out] = [[n], []];
    const steps = a[Symbol.iterator]();
    out.push(steps.next(), a.push(2), steps.next(), steps.next(), a.push(3), steps.next());
    return [out, a.keys().next(), a.entries().next()];
  });
  show("keys", n => {
    const [o, seen] = [{ a: n, b: 2, c: 3, 1: 4 }, []];
    for (const key in o) {
      if (all && key === "a") delete o.b;
      seen.push(key, o.hasOwnProperty(key), Object.hasOwn({ c: 1, 0: 2 }, key), o.hasOwnProperty(undefined));
    }
    return [seen, [null, true, 1].map(key => Object.hasOwn({ 0: 1, 1: 2 }, key))];
  });
}

function values() {
  class Tagged {}
  const text = "ab".repeat(ROUNDS);
  const list = [{ a: 1 }, new Tagged(), [], "", "a", "ab", 0, 1];
  if (all) {
    list.push(
      text.slice(0, 2),
      text.slice(0, 0),
      "1",
      text + "c",
      NaN,
      -0,
      5e-324,
      null,
      undefined,
      true,
      false,
      0n,
      1n,
    );
    list.push(BigInt(ROUNDS) / BigInt(ROUNDS), Symbol.iterator, Object(1), Object("a"), /a/, new Error(), new Map());
    list.push(new Uint8Array(0), Tagged, Object.create(Error.prototype), { [Symbol.toStringTag]: "Own" }, Math);
    list.push(
      new Proxy([], {}),
      Object.create(new Proxy({}, { get: (_, key) => (key === Symbol.toStringTag ? "Far" : Object.prototype[key]) })),
    );
    list.push(
      (function () {
        return arguments;
      })(),
    );
  }
  through(
    "tags",
    () => list.map(v => Object.prototype.toString.call(v)).join(""),
    () => (Tagged.prototype[Symbol.toStringTag] = "Tagged"),
    () => (Tagged.prototype[Symbol.toStringTag] = undefined),
    () => Object.defineProperty(Tagged.prototype, Symbol.toStringTag, { get: () => "Got" }),
  );
  show("truthy", () => list.map(v => (v ? 1 : 0)).join(""));
  show("inherited", () => list.map(v => typeof v?.toFixed).join(""));
  for (const a of list) console.log(list.map(b => (a === b) + 2 * (a == b)).join(""));

  function plain(a, b) {
    return [this, a, b];
  }
  let f = plain;
  const redefined = (key, descriptor) => () =>
    (f = Object.defineProperty(
      function other(a) {
        return [this, a];
      },
      key,
      descriptor,
    ));
  through(
    "bind",
    n => [f.bind(n), f.bind(n, "first"), f.bind()].map(g => [g.length, g.name, g(1)]),
    () => (f = plain.bind("inner")),
    () => (f = (a, b, c, d, e, g, h, i, j) => a),
    ...[-0, 1.5, -1, Infinity, null].map(value => redefined("length", { value })),
    redefined("length", { get: () => 3 }),
    redefined("name", { value: undefined }),
    redefined("name", { value: "renamed" }),
  );
}

constructors();
kinship();
guesses();
lists();
values();
export {};
