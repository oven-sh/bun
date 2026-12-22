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
  return { ...p, b: i };
}
const make = () => ({ a: 1, b: 2 });
const log = [];
const x = new Proxy(make(), {
  ownKeys(t) {
    log.push("keys");
    return Reflect.ownKeys(t);
  },
  get(t, k) {
    log.push("get " + String(k));
    return t[k];
  },
  getOwnPropertyDescriptor(t, k) {
    log.push("own " + String(k));
    return Reflect.getOwnPropertyDescriptor(t, k);
  },
});
console.log(show(f(x, 5)), log.join());
