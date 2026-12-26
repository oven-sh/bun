// All predictions for the functions that begin with "use" come true. forecasts.test.ts makes their slow paths read `missed`.
let misses = 0;
Object.defineProperty(globalThis, "missed", { get: () => misses++ });
function trial(name, run) {
  const results = [];
  misses = 0;
  for (let n = 0; n < 1000; n++) results.push(run(n));
  console.log(name, JSON.stringify(results.slice(-3)), misses < 300 ? "hits" : "misses");
}

// Each of these loses its struct. The classes below keep theirs.
for (const call of [
  (
    o = new (class {
      m0() {}
    })(),
  ) => (o.m0(), o),
  (
    o = new (class {
      m1() {}
    })(),
  ) => (o.m1(), o),
  (
    o = new (class {
      m2() {}
    })(),
  ) => (o.m2(), o),
  (
    o = new (class {
      m3() {}
    })(),
  ) => (o.m3(), o),
  (
    o = new (class {
      m4() {}
    })(),
  ) => (o.m4(), o),
  (
    o = new (class {
      m5() {}
    })(),
  ) => (o.m5(), o),
  (
    o = new (class {
      m6() {}
    })(),
  ) => (o.m6(), o),
  (
    o = new (class {
      m7() {}
    })(),
  ) => (o.m7(), o),
  (
    o = new (class {
      m8() {}
    })(),
  ) => (o.m8(), o),
  (
    o = new (class {
      m9() {}
    })(),
  ) => (o.m9(), o),
]) {
  const prototype = Object.getPrototypeOf(call());
  for (let n = 0; n < 200; n++) call(new prototype.constructor());
  for (const key of Object.getOwnPropertyNames(prototype)) prototype[key] = () => {};
}

function useLiteral(o) {
  o.count = o.count + o.step;
  return o.count;
}
trial("literal", n => useLiteral({ step: n, count: 1 }));

class Point {
  constructor(x, y) {
    this.x = x;
    useUnfinished(this, y);
  }
  sum(n) {
    return this.x + this.y + n;
  }
  get twice() {
    return 2 * this.x;
  }
}
function useUnfinished(p, y) {
  p.y = y;
  p.both = p.x + y;
}
function useInstance(p) {
  p.y = p.x + p.both;
  return p.sum(p.twice);
}
trial("instance", n => useInstance(new Point(n, 2)));

class Tree {
  depth = 0;
  constructor(start) {
    this.start = start;
  }
  end() {
    return this.start + 1;
  }
}
class Leaf extends Tree {
  text = "leaf";
}
class Fork extends Tree {
  left = null;
  right = null;
}
function useSubclasses(node) {
  node.depth = node.start;
  return node.end() + node.depth;
}
trial("subclasses", n => useSubclasses(n & 1 ? new Leaf(n) : new Fork(n)));

function Base(id) {
  this.id = id;
}
function Derived(id) {
  Base.call(this, id);
  this.weight = 2;
}
Derived.prototype = Object.create(Base.prototype);
function useFunctions(o) {
  return o.id * o.weight;
}
trial("functions", n => useFunctions(new Derived(n)));

function useCommonKeys(token) {
  return token.type + token.at;
}
trial("common keys", n => useCommonKeys(n & 1 ? { type: "word", at: n, word: "w" } : { type: "end", at: n }));

function useGrown(entry) {
  return entry.first + entry.second;
}
trial("later keys", n => {
  const entry = { first: n, second: 2 };
  if (n & 1) entry.third = 3;
  if (n & 2) entry.fourth = 4;
  return useGrown(entry);
});

function useFrozen(from, to) {
  to.size = from.size + from.margin;
  return to.size;
}
trial("frozen and sealed", n => useFrozen(Object.freeze({ size: n, margin: 1 }), Object.seal({ name: "", size: 0 })));

class Child {
  constructor(parent) {
    this.parent = parent;
    this.age = 0;
    Object.defineProperty(this, "parent", { enumerable: false, writable: false });
  }
}
function useAttributes(child) {
  return (child.age += child.parent);
}
trial("attributes", n => useAttributes(new Child(n)));

const counts = { temporary: 0, total: 0, last: 0 };
counts["with " + process.argv.length] = 0;
delete counts.temporary;
function useDictionary(o, n) {
  return (o.total += o.last = n);
}
trial("dictionary", n => useDictionary(counts, n));

function scaled(factor) {
  return class {
    size = 3;
    scale() {
      return factor * this.size;
    }
  };
}
const Scaled = scaled(process.argv.length);
function useClosure(o) {
  return o.scale();
}
trial("closures", () => useClosure(new Scaled()));

class Counter {
  #total = 0;
  usePrivate(n) {
    return (this.#total += n);
  }
}
trial("private", n => new Counter().usePrivate(n));

function useCallback(f, n) {
  return f(n) + f(1);
}
const callbacks = [];
trial("callback", n => (callbacks.push(x => x + n), useCallback(callbacks[n], n)));

function Cell(value) {
  this.value = value;
}
Cell.prototype.plus = function (n) {
  return this.value + n;
};
function useAssigned(n) {
  let sum = 0;
  for (let k = 0; k < n; k++) {
    const cell = new Cell(k);
    if (cell instanceof Cell && !(cell instanceof Point)) sum = cell.plus(sum);
  }
  return sum;
}
trial("assigned method", n => useAssigned(n % 5));

class Sides1 {
  count() {
    return 1;
  }
}
class Sides2 {
  count() {
    return 2;
  }
}
class Sides3 {
  count() {
    return 3;
  }
}
class Sides4 {
  count() {
    return 4;
  }
}
const figures = [new Sides1(), new Sides2(), new Sides3(), new Sides4()];
function useMenu() {
  let sum = 0;
  // The call itself would count as a miss.
  for (let n = 0; n < figures.length; n++)
    try {
      figures[n].count(fail(n));
    } catch (thrown) {
      sum += thrown;
    }
  return sum;
}
function fail(n) {
  if (n >= 0) throw n;
}
trial("many methods", useMenu);

class Reader {
  constructor(options) {
    Object.assign(this, options);
    this.at = 0;
    this.step = 2;
  }
}
function useLearned(reader) {
  return (reader.at += reader.step);
}
const reader = new Reader(JSON.parse('{ "a": 1, "b": 2 }'));
trial("learned slots", () => useLearned(reader));

export {};
