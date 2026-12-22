class Tk {
  constructor(v) {
    this.v = v;
  }
  at(i) {
    return this.v + i;
  }
}
const show = o =>
  JSON.stringify(o) +
  " " +
  Reflect.ownKeys(o).map(String).join() +
  " " +
  (Object.getPrototypeOf(o) === Object.prototype) +
  Object.isFrozen(o) +
  Object.isExtensible(o);
function f(p, v) {
  return { ...p, b: v };
}
let a = { a: 1, b: 2, c: 3 };
const out = [];
for (const v of [1, 2.5, -0, NaN, 2 ** 31, "s", null, undefined, true, 5n]) {
  a = f(a, v);
  out.push(String(a.b) + Object.is(a.b, v));
}
console.log(out.join(), String(a.a), String(a.c));
