// Several threads are the first to ask for the same thing at the same moment.
// Env: BUN_JSC_useJSThreads=1
function declared() {}
async function declaredAsync() {}
function* declaredGenerator() {}
function Constructor() {
  this.field = 1;
}
Constructor.prototype.method = function () {
  return this.field;
};
function Untouched() {}
class Base {
  static constant = {};
  static make() {
    return new this();
  }
  get accessor() {
    return 1;
  }
  method() {}
}
class Derived extends Base {
  other() {}
}
class List extends Array {
  first() {
    return this[0];
  }
}
class Returns {
  constructor(object) {
    return object;
  }
}
const stamps = [0, 1].map(
  () =>
    class extends Returns {
      #stamp;
      static has = object => #stamp in object;
    },
);
const tag = strings => strings;
const stamped = [];

const uses = [
  () => declared,
  () => declaredAsync,
  () => declaredGenerator.prototype,
  () => Object.getPrototypeOf(new Untouched()),
  () => Object.getPrototypeOf(new Constructor()).method,
  () => new Derived().other,
  () => Derived.make().method,
  () => Object.getOwnPropertyDescriptor(Base.prototype, "accessor").get,
  () => Derived.constant,
  () => Object.keys(Base).join(),
  () => new List(1, 2).first,
  () => tag`one ${1} two`,
  () => "a constant that nothing has asked for",
  () => 123456789012345678901234567890n,
  () => WeakRef.prototype.deref,
  () => Object.getPrototypeOf(new Float64Array(1)),
  () => Object.getPrototypeOf(new Set([1]).values()),
  () => Intl.Collator,
  () => structuredClone,
  () => Bun.hash,
  () => URLSearchParams.prototype.get,
  () => process.hrtime,
  () => stamped.push(new stamps[1](new stamps[0]({}))) > 0,
];

const count = 3;
const barrier = { arrivals: 0 };
function useEach() {
  return uses.map((use, index) => {
    Atomics.add(barrier, "arrivals", 1);
    while (barrier.arrivals < count * (index + 1));
    return use();
  });
}
const results = Array.from({ length: count }, () => new Thread(useEach)).map(thread => thread.join());
uses.forEach((use, index) =>
  console.log(
    index,
    typeof use(),
    results.every(result => result[index] === use()),
  ),
);
console.log(stamped.every(object => stamps.every(Stamp => Stamp.has(object))));
