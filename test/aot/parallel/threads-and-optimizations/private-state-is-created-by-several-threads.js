// The first WeakMap that a function like the factory of a UMD module makes is compiled to a hidden field. Only one thread may be the first.
// Env: BUN_JSC_useJSThreads=1
function _assertClassBrand(e, t, n) {
  if ("function" == typeof e ? e === t : e.has(t)) return arguments.length < 3 ? t : n;
  throw new TypeError("Private element is not present on this object");
}
function _classPrivateFieldGet2(s, a) {
  return s.get(_assertClassBrand(s, a));
}

const arrived = new Int32Array(new SharedArrayBuffer(36));
function meet(step) {
  Atomics.add(arrived, step, 1);
  while (Atomics.load(arrived, step) < 4);
}

(function (factory) {
  const threads = [1, 2, 3].map(number => new Thread(() => factory(number)));
  console.log(factory(0), ...threads.map(thread => thread.join()));
})(function (number) {
  class A {
    constructor() {
      _a.set(this, number);
    }
  }
  class B {
    constructor() {
      _b.set(this, number);
    }
  }
  class C {
    constructor() {
      _c.set(this, number);
    }
  }
  class D {
    constructor() {
      _d.set(this, number);
    }
  }
  class E {
    constructor() {
      _e.set(this, number);
    }
  }
  class F {
    constructor() {
      _f.set(this, number);
    }
  }
  class G {
    constructor() {
      _g.set(this, number);
    }
  }
  class H {
    constructor() {
      _h.set(this, number);
    }
  }
  meet(0);
  var _a = new WeakMap();
  const a = new A();
  meet(1);
  var _b = new WeakMap();
  const b = new B();
  meet(2);
  var _c = new WeakMap();
  const c = new C();
  meet(3);
  var _d = new WeakMap();
  const d = new D();
  meet(4);
  var _e = new WeakMap();
  const e = new E();
  meet(5);
  var _f = new WeakMap();
  const f = new F();
  meet(6);
  var _g = new WeakMap();
  const g = new G();
  meet(7);
  var _h = new WeakMap();
  const h = new H();
  meet(8);
  return [
    _classPrivateFieldGet2(_a, a),
    _classPrivateFieldGet2(_b, b),
    _classPrivateFieldGet2(_c, c),
    _classPrivateFieldGet2(_d, d),
    _classPrivateFieldGet2(_e, e),
    _classPrivateFieldGet2(_f, f),
    _classPrivateFieldGet2(_g, g),
    _classPrivateFieldGet2(_h, h),
  ].join("");
});
