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
function f(p, i) {
  return i ? f({ ...p, b: i }, i - 1) : p;
}
console.log(show(f({ a: 1, b: 2 }, 500)));
function big(p) {
  return { ...p };
}
const o = { a: 1, b: 2 };
const all = [];
for (let i = 0; i < 20000; i++) {
  const q = big(o);
  q.a = i;
  if (i % 4000 === 0) all.push(q);
}
if (typeof Bun !== "undefined") Bun.gc(true);
console.log(all.map(q => q.a).join(), show(o));
