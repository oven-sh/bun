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
function reduce(s, a) {
  switch (a.t) {
    case 0:
      return { ...s, n: s.n + 1 };
    case 1:
      return { ...s, list: [...s.list, a.v] };
    case 2:
      return { ...s, name: s.name + a.v };
    default:
      return s;
  }
}
let s = { n: 0, list: [], name: "" };
for (let i = 0; i < 400; i++) s = reduce(s, { t: i % 4, v: i });
console.log(s.n, s.list.length, s.list.at(-1), s.name.length);
