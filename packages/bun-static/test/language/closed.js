function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}
class Counter {
  #count = process.argv.length - 2;
  static #made = 0;
  constructor() {
    Counter.#made++;
  }
  #step(by) {
    return (this.#count += by);
  }
  get #double() {
    return this.#count * 2;
  }
  static probe(o) {
    return [attempt(() => o.#step(2)), attempt(() => o.#double), #step in o, attempt(() => this.#made)].join();
  }
}
class Below extends Counter {}
const tag = strings => strings;
const site = () => tag`text`;
const strings = site();
function useLate() {
  return [attempt(() => late(1)), attempt(() => new Derived().kind), attempt(() => new Hoisted().kind)].join();
}

console.log(useLate(), strings === site());
console.log(Counter.probe(new Below()), Below.probe(Counter.prototype), Counter.probe({}));
const late = x => x + 1;
console.log(useLate());
class Hoisted {
  kind = "hoisted";
}
class Derived extends Hoisted {}
console.log(useLate());

{
  const symbol = Symbol(process.argv.length);
  console.log(symbol == { [Symbol.toPrimitive]: () => symbol }, BigInt(process.argv.length) == { valueOf: () => 2n });
}
