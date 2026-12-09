// What large programs do.
const late = process.env.DOUGH_PROFILE === undefined;

// Scopes that are made once, until they are not.
{
  const wrappers = [
    function (exports, start) {
      let count = start;
      const step = start + 1;
      function add(n) {
        return n + step;
      }
      class Box {
        constructor(v) {
          this.v = v;
        }
        get() {
          return add(this.v) + count;
        }
      }
      exports.make = v => new Box(v);
      exports.is = v => v instanceof Box;
      exports.bump = () => ++count;
    },
  ];
  const first = {};
  wrappers[0](first, 1);
  let sum = 0;
  const use = (m, n) => {
    for (let i = 0; i < n; i++) sum += m.make(i).get() + (m.is(m.make(i)) ? 1 : 0);
  };
  use(first, 2000);
  if (late) {
    const second = {};
    wrappers[0](second, 100);
    use(second, 50);
    second.bump();
    use(second, 50);
    console.log(first.is(second.make(1)), second.is(first.make(1)), second.make(1).get(), first.make(1).get());
  }
  first.bump();
  use(first, 50);
  console.log(sum);
}

// A method that is replaced for a while.
{
  function Node(v) {
    this.v = v;
  }
  Node.prototype.show = Node.prototype.plain = function () {
    return this.v;
  };
  Node.prototype.twice = function () {
    return this.show() * 2;
  };
  let sum = 0;
  for (let round = 0; round < 20; round++) {
    const nodes = [];
    for (let i = 0; i < 100; i++) nodes.push(new Node(i));
    for (const n of nodes) sum += n.twice();
    Node.prototype.show = function () {
      return this.plain() + round;
    };
    for (const n of nodes) sum += n.twice();
    Node.prototype.show = Node.prototype.plain;
  }
  if (late) {
    Node.prototype.twice = function () {
      return -1;
    };
    sum += new Node(1).twice();
  }
  console.log(sum);
}

// What caches know of dictionaries, accessors and crowds.
{
  const big = {};
  for (let i = 0; i < 300; i++) big["k" + i] = i;
  const read = o => o.missing;
  const seen = [];
  for (let i = 0; i < 100; i++) seen[0] = read(big);
  big.missing = 1;
  seen.push(read(big));
  delete big.missing;
  seen.push(read(big));
  Object.prototype.missing = 2;
  seen.push(read(big));
  delete Object.prototype.missing;
  seen.push(read(big));
  Object.setPrototypeOf(big, { missing: 3 });
  seen.push(read(big));
  const empty = {};
  const below = Object.create(empty);
  for (let i = 0; i < 100; i++) read(below);
  Object.setPrototypeOf(empty, { other: 1 });
  seen.push(read(below));
  empty.missing = 4;
  seen.push(read(below));
  delete empty.missing;
  seen.push(read(below));
  empty.missing = 5;
  seen.push(read(below));
  const own = n => Object.defineProperty({}, "missing", { get: () => n, configurable: true, enumerable: true });
  const [a, b] = [own(6), own(7)];
  for (let i = 0; i < 100; i++) read(a);
  seen.push(read(a), read(b), read(Object.create(a)));
  Object.defineProperty(a, "missing", { get: () => 8 });
  seen.push(read(a));
  Object.defineProperty(a, "missing", { value: 9 });
  seen.push(read(a));
  console.log(seen.join());

  const protos = [];
  for (let i = 0; i < 90; i++) protos.push({ ["p" + i]: i, kind: i, fixed: i });
  const fill = (o, i) => {
    o.kind = i;
    o.extra = i;
    try {
      o.fixed = i;
    } catch {}
    return o.kind + o.extra + o.fixed;
  };
  let sum = 0;
  for (let round = 0; round < 20; round++) for (let i = 0; i < 90; i++) sum += fill(Object.create(protos[i]), round);
  Object.defineProperty(protos[3], "fixed", { writable: false });
  let set = 0;
  Object.defineProperty(protos[4], "kind", { set: v => void (set += v), get: () => 1000 });
  Object.defineProperty(Object.prototype, "extra", { set: v => void (set += v), get: () => 7, configurable: true });
  for (let round = 0; round < 3; round++) for (let i = 0; i < 90; i++) sum += fill(Object.create(protos[i]), 5);
  delete Object.prototype.extra;
  for (let i = 0; i < 90; i++) sum += fill(Object.create(protos[i]), 5);
  console.log(sum, set, "extra" in protos[0], Object.hasOwn(big, "missing"), "missing" in big);

  const made = [];
  for (let i = 0; i < 5; i++) made.push(new Function("a", "return function () { return a++ }"));
  console.log(made[0] === made[1], made.map((f, i) => f(i)).map(f => f() + f()).join(), String(made[4]));
}

// Getters that pass on what a module has.
{
  const modules = [
    function (exports) {
      class Shape {
        area() {
          return 3;
        }
      }
      let unit = 2;
      const inner = { default: Shape, scale: x => x * unit };
      Object.defineProperty(exports, "Shape", { enumerable: true, get: () => inner.default });
      Object.defineProperty(exports, "scale", { enumerable: true, configurable: true, get: () => inner.scale });
      Object.defineProperty(exports, "unit", { enumerable: true, get: () => unit });
      exports.change = () => {
        unit = 5;
        inner.default = class extends Shape {
          area() {
            return 7;
          }
        };
      };
    },
    function (exports, other) {
      Object.defineProperty(exports, "Shape", { enumerable: true, get: () => other.Shape });
    },
  ];
  const a = {};
  const b = {};
  modules[0](a);
  modules[1](b, a);
  const one = () => a.scale(new b.Shape().area()) + a.unit;
  const two = s => (s instanceof b.Shape ? 1 : 0);
  let sum = 0;
  const old = new a.Shape();
  for (let i = 0; i < 2000; i++) sum += one() + two(old);
  if (late) {
    Object.defineProperty(a, "scale", { get: () => x => -x });
    for (let i = 0; i < 20; i++) sum += one() + two(old);
    a.change();
    for (let i = 0; i < 20; i++) sum += one() + two(old);
  }
  console.log(sum);
}

// Functions that have one closure, until they have two.
{
  const make = [
    function (base) {
      let calls = 0;
      class A {
        #own = base;
        field = base + 1;
        who() {
          return this.#own + this.field;
        }
      }
      class B extends A {
        more = base;
        who() {
          return super.who() + this.more + ++calls;
        }
      }
      function down(n) {
        return n === 0 ? calls : down(n - 1) + base;
      }
      const small = x => x + base;
      return { B, down, small, self: function self() { return self; } };
    },
  ][0];
  const use = m => new m.B().who() + m.down(3) + m.small(1) + (m.self() === m.self ? 1 : 1000);
  const first = make(1);
  let sum = 0;
  for (let i = 0; i < 2000; i++) sum += use(first);
  if (late) {
    const second = make(50);
    for (let i = 0; i < 20; i++) sum += use(second) + use(first);
  }
  console.log(sum);
}

// `instanceof`, while what is above changes.
{
  function A() {}
  function B() {}
  function C() {}
  function D() {}
  B.prototype = Object.create(A.prototype);
  C.prototype = Object.create(B.prototype);
  class List extends Array {}
  const loose = proto => {
    const o = Object.create(proto);
    o["k" + (Math.random() < 2 ? 1 : 0)] = 1;
    delete o.k1;
    return o;
  };
  const all = [new A(), new B(), new C(), new D(), loose(C.prototype), loose(null), new List(), [], A, loose(List.prototype)];
  const any = (v, c) => (v instanceof c ? 1 : 0);
  const ask = v => [v instanceof A, v instanceof B, v instanceof C, v instanceof D, v instanceof List].map(Number).join("") + any(v, A) + any(v, D) + any(v, List);
  let seen = "";
  for (let i = 0; i < 300; i++) seen = all.map(ask).join();
  console.log(seen);
  if (late) {
    Object.setPrototypeOf(B.prototype, D.prototype);
    console.log(all.map(ask).join());
    Object.setPrototypeOf(D.prototype, A.prototype);
    console.log(all.map(ask).join());
    Object.setPrototypeOf(all[0], C.prototype);
    Object.setPrototypeOf(D.prototype, new Proxy({}, { getPrototypeOf: () => List.prototype }));
    console.log(all.map(ask).join());
    A.prototype = Object.prototype;
    console.log(all.map(ask).join());
  }
}

// Getters that do more than that.
{
  const wrap = [
    function (exports) {
      let reads = 0;
      const box = { default: x => x + 1, __esModule: true };
      const interop = o => (o && o.__esModule ? o : { default: o });
      Object.defineProperty(exports, "next", { enumerable: true, get: () => interop(box).default });
      Object.defineProperty(exports, "reads", { enumerable: true, configurable: true, get() { return this === exports ? ++reads : NaN; } });
      exports.box = box;
    },
  ][0];
  const all = [];
  for (let i = 0; i < 12; i++) all.push({});
  const m = all[3];
  wrap(m);
  const use = i => m.next(i) + m.reads;
  let sum = 0;
  for (let i = 0; i < 2000; i++) sum += use(i);
  if (late) {
    m.box.__esModule = false;
    try {
      use(1);
    } catch (e) {
      sum += e instanceof TypeError ? 1 : 2;
    }
    m.box.__esModule = true;
    m.box.default = x => -x;
    Object.defineProperty(m, "reads", { value: 5 });
    for (let i = 0; i < 20; i++) sum += use(i);
  }
  console.log(sum);
}

// Objects as text.
{
  class Name {
    constructor(n) {
      this.n = n;
    }
    toString() {
      return this.n;
    }
  }
  class Sub extends Name {}
  const show = o => {
    try {
      return "" + o + `${o}` + (o * 1);
    } catch (e) {
      return e.constructor.name;
    }
  };
  const seen = [];
  for (let i = 0; i < 300; i++) seen[0] = show(new Sub("1"));
  seen.push(show(new Sub({})));
  Sub.prototype.valueOf = () => 2;
  seen.push(show(new Sub("1")), show(new Sub({})));
  delete Sub.prototype.valueOf;
  seen.push(show(new Sub("1")));
  Name.prototype.toString = () => "3";
  seen.push(show(new Sub("1")));
  const valueOf = Object.prototype.valueOf;
  Object.prototype.valueOf = () => 4;
  seen.push(show(new Sub("1")));
  Object.prototype.valueOf = valueOf;
  Name.prototype[Symbol.toPrimitive] = hint => hint.length;
  seen.push(show(new Sub("1")));
  console.log(seen.join());
}
