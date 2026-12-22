// method getter of function, unseen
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
  k = 4;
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
      s += x.m(j & 3);
    } catch (e) {
      s += e instanceof TypeError ? 1 : 1000;
    }
  }
  return s;
}
show("before", r);
Object.defineProperty(A.prototype, "m", {
  get() {
    return function (n) {
      return n * 9 + this.k;
    };
  },
  configurable: true,
});
show("after", r);
try {
  Object[["define", "Property"].join("")](A[["proto", "type"].join("")], "m", {
    value: n => n * 41,
    configurable: true,
    writable: true,
  });
} catch (e) {
  console.log("threw", e.name);
}
xs[0] = a;
show("then", r);
show("again", r);
