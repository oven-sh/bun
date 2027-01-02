// Each line of output is compared with Bun's. What comes before the first one runs during the build.
const attempt = f => {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
};
const makeBox = () =>
  class Box {
    #value;
    static #count = 0;
    constructor(value) {
      this.#value = value;
      Box.#count++;
    }
    #twice() {
      return this.#value * 2;
    }
    get #next() {
      return this.#value + 1;
    }
    set #next(value) {
      this.#value = value - 1;
    }
    get #fixed() {
      return 1;
    }
    #down(n) {
      return n ? this.#down(n - 1) : this.#twice();
    }
    static #hidden() {
      return "hidden";
    }
    static probe(o) {
      const uses = [() => o.#value, () => o.#down(2), () => o.#next++, () => (o.#fixed = 2), () => typeof o?.#twice];
      return [...uses, () => #value in o, () => #twice in o].map(attempt).join();
    }
    static statics() {
      return [attempt(() => this.#count), attempt(() => this.#hidden()), #hidden in this].join();
    }
    later() {
      return () => this.#twice();
    }
  };
class Given {
  constructor(o) {
    return o;
  }
}
const makeStamp = () =>
  class extends Given {
    #mark = "marked";
    #read() {
      return this.#mark;
    }
    static read = o => attempt(() => o.#read());
  };
const tag = strings => strings;
const site = () => tag`a${1}b`;
const [First, Second, EarlyStamp] = [makeBox(), makeBox(), makeStamp()];
const [early, stamped, strings] = [new First(3), new EarlyStamp({}), site()];
const [closure, seenEarly] = [early.later(), Second.probe(early)];
console.log("start");

const [Third, Fourth] = [makeBox(), makeBox()];
const boxes = [early, new Second(4), new Third(5), new Fourth(6)];
console.log(seenEarly, closure(), strings === site(), Reflect.ownKeys(First.prototype));
for (const C of [First, Second, Third, Fourth]) {
  console.log(boxes.map(C.probe), C.probe(null), C.probe(1), C.probe(C.prototype));
  console.log(C.probe(Object.create(new C(1))), C.probe(Object.setPrototypeOf(new C(1), null)));
  console.log(C.statics(), class extends C {}.statics());
}
for (const Stamp of [EarlyStamp, makeStamp(), makeStamp()])
  for (const o of [stamped, () => {}, [], new Proxy({}, {})])
    console.log(
      Stamp.read(o),
      attempt(() => new Stamp(o) === o),
      Stamp.read(o),
      attempt(() => new Stamp(o) === o),
    );

class Order {
  a = attempt(() => this.#b);
  c = this.useMethod();
  target = [new.target, (() => new.target)()];
  #b = 1;
  #method() {
    return "ready";
  }
  useMethod() {
    return this.#method();
  }
  static assign(o, log) {
    o.#b = log.push("value first");
  }
}
const log = [];
console.log(
  { ...new Order() },
  attempt(() => Order.assign({}, log)),
  log,
);

function lateSuper(n) {
  return new (class extends Order {
    #own = n;
    [`key${n}`] = () => n + this.#own;
    constructor() {
      const start = () => (() => super())();
      start();
    }
  })();
}
console.log(
  lateSuper(2).key2(),
  attempt(
    () =>
      class {
        static [`proto${"type"}`]() {}
      },
  ),
);

class Renamed {
  static self = () => Renamed;
}
const original = Renamed;
Renamed = null;
console.log(original.self() === original);

const order = [];
const target = () => (order.push("target"), {});
[target().a, ...target().b] = { [Symbol.iterator]: () => ({ next: () => ({ done: order.push("next") > 2 }) }) };
({ a: target().a = order.push("default") } = {
  get a() {
    order.push("get");
  },
});
console.log(order.join());

{
  class Named {
    static #field = () => {};
    #method() {}
    names() {
      return [Named.#field.name, this.#method.name];
    }
  }
  console.log(new Named().names());
}
