// pair pair, unseen accessor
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
  get m() {
    return this.k + 5;
  }
  set m(v) {
    this.k = v * 5;
  }
}
let a = new A();
Object.defineProperty(A.prototype, "m", {
  get() {
    return this.k * 2;
  },
  set(v) {
    this.k = v + 1;
  },
  configurable: true,
});
function g(j) {
  if (j === 70) {
    Object[["define", "Property"].join("")](A[["proto", "type"].join("")], "m", {
      get: () => n => n * 47,
      configurable: true,
    });
  }
  return j > 1e9 ? g(j - 1) + 1 : 0;
}
function r() {
  let s = 0;
  for (let j = 0; j < 150; j++) {
    a.m = j & 7;
    s += +a.m;
    s += g(j);
    a.m = j & 7;
    s += +a.m;
  }
  return s;
}
show("called", r);
show("again", r);
