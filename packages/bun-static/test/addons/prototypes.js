// An addon sees the prototype of an object, and none of a proxy.
const loaded = { exports: {} };
process.dlopen(loaded, process.argv[2]);
const { prototypeOf } = loaded.exports;

class Base {}
class Heir extends Base {}
for (const o of [{}, [], () => {}, new Heir(), Heir, Object.create({}), Object.create(null), new Error(), new Map()])
  console.log(prototypeOf(o) === Object.getPrototypeOf(o));
console.log(prototypeOf(new Proxy({}, { getPrototypeOf: () => (console.log("trap"), Base.prototype) })));
