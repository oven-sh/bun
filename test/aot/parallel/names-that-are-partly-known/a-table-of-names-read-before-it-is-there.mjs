// A constant object of strings that is read before its declaration has run throws.
class Holder {
  constructor() {
    this.onA = 0;
  }
  on(key, value) {
    this[names[key]] = value;
  }
}
try {
  new Holder().on("a", 1);
} catch (error) {
  console.log(error.constructor.name);
}
const names = { a: "onA" };
const holder = new Holder();
holder.on("a", 2);
console.log(holder.onA);
