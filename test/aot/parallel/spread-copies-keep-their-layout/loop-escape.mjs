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
  return { ...p, n: p.n + i };
}
let s = { n: 0, list: [1], name: "x" };
const all = [];
for (let i = 0; i < 300; i++) {
  s = f(s, i);
  if (i % 50 === 0) all.push(s);
}
console.log(s.n, all.map(x => x.n).join(), all[0].list === s.list);
