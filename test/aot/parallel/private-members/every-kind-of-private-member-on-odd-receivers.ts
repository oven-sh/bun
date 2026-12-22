// @ts-nocheck
const out = [];
const say = (n, f) => {
  let r;
  try {
    r = String(f());
  } catch (e) {
    r = "threw " + e.constructor.name + " " + e.message;
  }
  out.push(n + ": " + r);
};
class C {
  #a = 1;
  #b = 2.5;
  #m;
  pub = 7;
  constructor(m) {
    this.#m = m;
  }
  #sum(x) {
    return this.#a + this.#b + this.#m + x + this.pub;
  }
  get #g() {
    return this.#a * 2 + this.pub;
  }
  set #g(v) {
    this.#a = v;
    this.pub = v;
  }
  #arrow() {
    return () => this.#sum(1);
  }
  *#gen() {
    yield this.#a;
    yield this.pub;
  }
  async #as() {
    await 0;
    return this.#m;
  }
  #rec(n) {
    return n ? this.#rec(n - 1) : this;
  }
  run(x) {
    return this.#sum(x);
  }
  g() {
    return this.#g;
  }
  s(v) {
    this.#g = v;
    return this.#g++;
  }
  arrow() {
    return this.#arrow()();
  }
  gen() {
    return [...this.#gen()].join();
  }
  as() {
    return this.#as();
  }
  rec() {
    return this.#rec(3);
  }
  opt2(o) {
    return o.#sum?.(2);
  }
  other(o) {
    return o.#sum(3);
  }
  static st(o) {
    return o.#sum(4);
  }
  #val() {
    return this === undefined ? "none" : typeof this;
  }
  val(t) {
    const f = this.#val;
    return f.call(t);
  }
  own() {
    return Object.keys(this).join();
  }
  inner(o) {
    return new (class D {
      #z = 9;
      #p() {
        return this.#z;
      }
      q(o) {
        return o.#sum(5) + this.#p();
      }
    })().q(o);
  }
}
class H extends C {
  #h = 3;
  #k() {
    return this.#h;
  }
  constructor(m) {
    super(m);
    this.extra = 1;
  }
  k() {
    return this.#k();
  }
  kk(o) {
    return o.#k();
  }
}
class Ret {
  constructor(o) {
    return o;
  }
}
class Stamp extends Ret {
  #s = 4;
  #t() {
    return this.#s + (this.n ?? 0);
  }
  static t(o) {
    return o.#t();
  }
}
function Other() {}
Other.prototype = { __proto__: C.prototype, hi: 1 };
const objs = {
  plain: new C(3),
  heir: new H(4),
  reflect: Reflect.construct(C, [5], Other),
  reflectFn: Reflect.construct(C, [5], function () {}),
  frozen: Object.freeze(new C(6)),
  del: (() => {
    const o = new C(7);
    delete o.pub;
    return o;
  })(),
  proto: Object.setPrototypeOf(new C(8), { x: 1 }),
  protoNull: Object.setPrototypeOf(new C(9), null),
  many: (() => {
    const o = new C(10);
    for (let i = 0; i < 2000; i++) o["p" + i] = i;
    return o;
  })(),
  manyDel: (() => {
    const o = new C(10);
    for (let i = 0; i < 2000; i++) o["p" + i] = i;
    for (let i = 0; i < 1990; i++) delete o["p" + i];
    return o;
  })(),
  acc: Object.defineProperty(new C(11), "pub", {
    get() {
      return 100;
    },
    set(v) {
      this.zz = v;
    },
  }),
  runtimeHeir: new (new Function("B", "return class extends B { z = 1; constructor() { super(12); } }")(C))(),
  bound: new (C.bind(null, 13))(),
  sealed: Object.seal(new C(14)),
  idx: (() => {
    const o = new C(15);
    for (let i = 0; i < 100; i++) o[i * 7] = i;
    return o;
  })(),
  proxy: new Proxy(new C(1), {}),
  none: {},
  undef: undefined,
  nul: null,
  num: 5,
  str: "s",
  fn: () => 1,
  arr: [],
  cls: C,
};
const P = C.prototype;
for (let round = 0; round < 3; round++)
  for (const [n, o] of Object.entries(objs)) {
    for (const m of ["run", "g", "s", "arrow", "gen", "rec", "val", "inner"])
      say(n + "." + m, () => {
        const r = P[m].call(o, m == "inner" ? o : 2);
        return r === o ? "self" : r;
      });
    say(n + ".opt2", () => objs.plain.opt2(o));
    say(n + ".other", () => objs.plain.other(o));
    say(n + ".st", () => C.st(o));
    say(n + ".kk", () => objs.heir.kk(o));
  }
const make = () =>
  class {
    #q = 5;
    #w() {
      return this.#q;
    }
    w(o) {
      return o.#w();
    }
  };
const A = make(),
  B = make();
say("two1", () => new A().w(new A()));
say("two2", () => new A().w(new B()));
say("two3", () => new B().w(new B()));
for (const o of [{ n: 1 }, [], function () {}, new Proxy({}, {}), new Date(0), new C(1)]) {
  say("stamp0", () => Stamp.t(o));
  say("stamp", () => {
    new Stamp(o);
    return Stamp.t(o);
  });
}
const vals = [undefined, null, 1, "s", Symbol.iterator, {}];
for (const v of vals) say("val", () => objs.plain.val(v));
class Early {
  #x = (() => {
    try {
      return Early.peek(this);
    } catch (e) {
      return e.constructor.name;
    }
  })();
  #late = 8;
  #mm() {
    return this.#late;
  }
  static peek(o) {
    return o.#mm();
  }
  get x() {
    return this.#x;
  }
}
say("early", () => new Early().x);
const ps = [];
for (const [n, o] of Object.entries(objs))
  ps.push(
    (async () => P.as.call(o))().then(
      v => n + " " + v,
      e => n + " " + e.constructor.name,
    ),
  );
out.push(...(await Promise.all(ps)));
let t = 0;
const hot = [objs.plain, objs.heir, objs.frozen, objs.many, objs.del, objs.proto, objs.reflect, objs.reflectFn];
for (let i = 0; i < 200000; i++) {
  const o = hot[i & 7];
  t += P.run.call(o, i & 3) || 0;
  if (!(i & 4095)) objs.plain["late" + i] = i;
}
out.push("hot " + t);
console.log(out.join("\n"));
