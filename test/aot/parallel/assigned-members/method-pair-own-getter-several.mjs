// method pair, own getter
const show = (label, f) => {
  let r;
  try {
    r = f();
  } catch (e) {
    r = `${e?.name}: ${e?.message}`.slice(0, 90);
  }
  console.log(label, typeof r === "object" ? Object.prototype.toString.call(r) : String(r).slice(0, 60));
};
class A {
  k = 2;
  m(n) {
    return n * 1000 + this.k;
  }
}
class B {
  k = 7;
  m(n) {
    return n + 1;
  }
}
class C {
  k = 8;
  m(n) {
    return n + 2;
  }
}
class D {
  k = 9;
  get m() {
    return this.k;
  }
  set m(v) {
    this.k = v;
  }
}
let a = new A();
const xs = [a, new B(), new C(), new D()];
function r() {
  let s = 0;
  for (let j = 0; j < 150; j++) {
    const x = xs[j & 3];
    try {
      x.m = j & 7;
      s += +x.m;
    } catch (e) {
      s += e instanceof TypeError ? 1 : 1000;
    }
  }
  return s;
}
show("before", r);
Object.defineProperty(A.prototype, "m", {
  get() {
    return this.k * 2;
  },
  set(v) {
    this.k = v + 1;
  },
  configurable: true,
});
show("after", r);
try {
  Object.defineProperty(a, "m", {
    get() {
      return n => n - 2;
    },
    configurable: true,
  });
} catch (e) {
  console.log("threw", e.name);
}
xs[0] = a;
show("then", r);
show("again", r);
