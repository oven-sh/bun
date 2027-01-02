// The same few accesses see many kinds of receivers, while those and their prototypes change.
import { note, pick, random, report } from "./common.js";

const mark = Symbol("mark");
const KEYS = ["alpha", "beta", "gamma", "length", mark];
for (let round = 0; round < 60; round++) {
  class Base {
    constructor() {
      this.count = 0;
    }
    get alpha() {
      return this.count;
    }
  }
  class Heir extends Base {
    beta = 1;
    constructor(more) {
      super();
      if (more) ((this.gamma = more), (this.delta = 1), (this.extra = 2));
    }
  }
  class List extends Array {}
  function Old(x) {
    this.beta = x;
  }
  const makers = [
    () => new Base(),
    () => new Heir(random(2)),
    () => new List(1, 2),
    () => new Old(3),
    () => Object.create(List.prototype),
    () => Object.create(Old.prototype),
    () => Reflect.construct(Old, [4], Base),
    () => ({ beta: 2 }),
    () => ({
      get alpha() {
        return "own";
      },
    }),
    () => [1],
    () => function () {},
    () => new Uint8Array(2),
    () => new Proxy({}, {}),
    () => /b/.exec("ab"),
    () => "text",
    () => 5,
    () => true,
    () => 7n,
    () => mark,
    () => null,
  ];
  const holders = [Base.prototype, Heir.prototype, List.prototype, Old.prototype];
  const things = Array.from({ length: 1 + random(8) }, () => pick(makers)());
  const uses = [
    o => o.alpha,
    o => o.beta,
    o => o.gamma,
    o => o.length,
    (o, key) => o[key],
    o => (o.alpha = random(9)),
    o => (o.beta = { round }),
    o => (o.gamma = random(9)),
    o => (o.length = random(3)),
    (o, key) => (o[key] = random(3)),
    o => "beta" in o,
    o => o[pick([undefined, null, false, 0, 1])],
    o => holders.indexOf(Object.getPrototypeOf(o)),
  ];
  const changes = [
    (o, key) => delete o[key],
    (o, key) => Object.defineProperty(o, key, { value: random(3), writable: !random(2), configurable: true }),
    (o, key) =>
      Object.defineProperty(o, key, {
        get() {
          return typeof this;
        },
        configurable: true,
      }),
    (o, key) =>
      Object.defineProperty(o, key, {
        get: undefined,
        set(x) {
          note(() => x);
        },
        configurable: true,
      }),
    (o, key) =>
      Object.defineProperty(o, key, {
        get() {
          throw new RangeError();
        },
        configurable: true,
      }),
    o => Array.isArray(o) || Object.preventExtensions(o),
    () => (Old.prototype = pick([{ gamma: 9 }, [], Base, 5, null])),
    o => ArrayBuffer.isView(o) || Object.setPrototypeOf(o, pick(holders)),
  ];
  for (let step = 0; step < 4000; step++) {
    note(() => pick(uses)(pick(things), pick(KEYS)));
    if (!random(4)) note(() => (things[random(things.length)] = pick(makers)()));
    if (!random(150)) note(() => pick(changes)(pick(random(2) ? holders : things), pick(KEYS)));
    if (!random(900)) note(() => changes[random(5)](pick([String.prototype, Number.prototype]), KEYS[random(3)]));
  }
  report(round);
}
const values = [
  undefined,
  null,
  true,
  false,
  0,
  -0,
  1,
  NaN,
  5e-324,
  "",
  "0",
  "1",
  0n,
  1n,
  mark,
  Object(mark),
  {},
  [],
  [1],
  pick,
  { valueOf: () => 1 },
];
for (const a of new Proxy(values, {})) {
  for (const b of values) (note(() => a == b), note(() => a != b));
  (note(() => (a ? 1 : 2)), note(() => a !== pick && `${a}`), note(() => a !== pick && String(a)));
}
report("operators");
