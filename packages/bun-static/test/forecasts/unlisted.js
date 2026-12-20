// The objects here are in no roster of a method, and yet nothing is looked up for each. See right.js.
let misses = 0;
Object.defineProperty(globalThis, "missed", { get: () => misses++ });
function trial(name, run) {
  misses = 0;
  // A site that has an answer takes some hundred misses to get another.
  console.log(name, run(100_000), misses < 20_000 ? "hits" : "misses");
}

function useOwnClass(count) {
  function useFields(o, start) {
    o.start = start;
    o.width = 2;
  }
  class Span {
    constructor(start) {
      useFields(this, start);
    }
    get end() {
      return this.start + this.width;
    }
    shifted(by) {
      return this.start + by;
    }
  }
  let sum = 0;
  for (let n = 0; n < count; n++) sum += new Span(n).shifted(1) + new Span(n).end;
  return sum;
}
for (const name of ["first class", "second class", "third class"]) trial(name, useOwnClass);

const withArea = Base =>
  class extends Base {
    area() {
      return this.side * Base.depth;
    }
  };
class Plate {
  static depth = 1;
  side = 2;
}
class Brick {
  static depth = 3;
  side = 4;
}
function useMixin(o, count) {
  let sum = 0;
  for (let n = 0; n < count; n++) sum += o.area();
  return sum;
}
class Tile extends withArea(Plate) {}
class Block extends withArea(Brick) {}
trial("first mixin", count => useMixin(new Tile(), count));
trial("second mixin", count => useMixin(new Block(), count));

class Account {
  total = 0;
  deposit(n) {
    return (this.total += n);
  }
}
function useAccount(account, count) {
  for (let n = 0; n < count; n++) account.deposit(n);
  return account.deposit(0);
}
trial("revived", count => useAccount(Object.setPrototypeOf(structuredClone(new Account()), Account.prototype), count));
for (const key of Object.getOwnPropertyNames(Account.prototype).slice(1)) {
  const descriptor = Object.getOwnPropertyDescriptor(Account.prototype, key);
  const { value } = descriptor;
  descriptor.value = function (n) {
    return value.call(this, 2 * n);
  };
  Object.defineProperty(Account.prototype, key, descriptor);
}
trial("decorated", count => useAccount(new Account(), count));

class Point {
  x = 1;
  y = 2;
}
function usePoint(point, count) {
  for (let n = 0; n < count; n++) point.x += point.y;
  return point.x;
}
trial("instance", count => usePoint(new Point(), count));
trial("parsed", count => usePoint(JSON.parse('{"y":2,"x":1}'), count));

export {};
