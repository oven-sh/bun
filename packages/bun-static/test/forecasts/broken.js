// Each function meets what is predicted, until that is changed where the build does not look.
const unseen = value => Reflect[JSON.parse('"get"')]([value], 0);
function trial(name, make, use, ...changes) {
  const [old, box] = [make(1), { o: make(0) }];
  const run = o => {
    try {
      return JSON.stringify([use(o), o]);
    } catch (e) {
      return e.name;
    }
  };
  // Often enough for a shape that was refused to be tried again.
  const repeat = o => [run(o), Array.from({ length: 130 }, () => run(o)).at(-1)].join();
  console.log(name, repeat(old), repeat(box.o));
  for (const change of changes) {
    box.o = make(2);
    unseen(box).o = unseen(change)(unseen(box.o)) ?? unseen(box.o);
    console.log(" ", repeat(box.o), repeat(old), repeat(make(3)));
  }
}
const grow = (o, count) => {
  for (let n = 0; n < count; n++) o["k" + n] = n;
};
const OF_ANY_OBJECT = [
  o => grow(o, 1),
  o => grow(o, 300),
  o => void delete o.a,
  o => void (delete o.a, (o.a = 7)),
  o => void (delete o.b, (o.b = 7)),
  o => Object.freeze(o),
  o => Object.seal(o),
  o => Object.preventExtensions(o),
  o => Object.defineProperty(o, "b", { writable: false }),
  o => Object.defineProperty(o, "a", { enumerable: false }),
  o => Object.defineProperty(o, "a", { get: () => "getter" }),
  o => Object.defineProperty(o, "b", { set() {} }),
  o => Object.setPrototypeOf(o, null),
  o => Object.create(o),
  o => ({ ...o }),
  o => JSON.parse(JSON.stringify(o)),
  o => new Proxy(o, {}),
  o => Object.assign([1, 2], o),
  o => Object.assign(() => {}, o),
  o => Object.assign(/a/, o),
  () => ({ b: 1, a: 2 }),
  () => ({ a: 1 }),
  () => "text",
  () => Object.assign(new Array(2 ** 32 - 1), { toJSON: () => "sparse" }),
  () => Object.assign(new Array(2 ** 32 - 2), { toJSON: () => "sparse" }),
  () => 1.5,
  () => true,
  () => Symbol.iterator,
];

trial(
  "literal",
  n => ({ a: n, b: 0 }),
  o => [(o.b += o.a), o.a],
  ...OF_ANY_OBJECT,
);
trial(
  "common keys",
  n => (n & 1 ? { a: n, b: 0, c: 1 } : { a: n, b: 0, d: 1 }),
  o => [(o.b = [o.a]), o.b],
  ...OF_ANY_OBJECT,
);

// The shape of a dictionary changes in place, after it has been enrolled.
function dictionary(n) {
  const o = { first: 0, a: n, b: 0 };
  unseen(o)["no name " + n] = n;
  return o;
}
function useDictionary(o, between) {
  try {
    const before = [o.a, (o.b = o.b + 1)];
    between?.(unseen(o));
    return [before, o.a, (o.b = o.b + 1), o.b];
  } catch (e) {
    return e.name;
  }
}
const readDictionary = o => [o.a, o.b];
for (const change of [
  ...OF_ANY_OBJECT.slice(0, 14),
  o => (delete o.first, grow(o, 30)),
  o => (delete o.a, Object.setPrototypeOf(o, { a: "inherited" })),
]) {
  const o = dictionary(1);
  for (let n = 0; n < 200; n++) (useDictionary(o), readDictionary(o));
  console.log(JSON.stringify([useDictionary(o, unseen(change)), readDictionary(o), useDictionary(o), o]));
}
// Once it is dead, another shape gets its address.
let fromDictionaries = 0;
for (let n = 0; n < 15000; n++) {
  const box = { o: dictionary(n), ballast: Array(200).fill(n) };
  if (n % 3) unseen(box).o = unseen({ ["no name " + n]: "wrong", b: 2, a: 1 });
  for (let k = n % 3 ? 1 : 100; k--;) fromDictionaries += readDictionary(box.o)[0];
}
console.log(fromDictionaries);
// Its property becomes the method of a struct.
const methods = { method: null };
function Heir() {
  this.a = 1;
}
Heir.prototype = methods;
const callMethod = () => new Heir().method();
const setMethod = f => (methods.method = f);
const { method: expected } = {
  method() {
    return "expected";
  },
};
setMethod(expected);
for (const change of [
  () => Object.defineProperty(unseen(methods), "method", { enumerable: false }),
  () => setMethod(unseen(() => "last")),
]) {
  for (let n = 0; n < 200; n++) (setMethod(expected), callMethod());
  change();
  console.log(callMethod());
}

class Top {
  b = 0;
  constructor(a) {
    this.a = a;
  }
  use() {
    return [(this.b += this.a), this.method(1), this.getter];
  }
  method(n) {
    return this.a + n;
  }
  get getter() {
    return this.b;
  }
}
class Middle extends Top {}
class Left extends Middle {
  left = 1;
}
class Right extends Top {
  right = 1;
}
trial(
  "subclasses",
  n => (n & 1 ? new Left(n) : new Right(n)),
  o => Top.prototype.use.call(o),
  ...OF_ANY_OBJECT,
  o => void (o.method = () => "own"),
  o => Object.defineProperty(o, "getter", { value: "own" }),
  o => Object.setPrototypeOf(o, { method: () => "other" }),
  o =>
    new (class extends o.constructor {
      method() {
        return "overridden";
      }
    })(1),
  () => void (unseen(Middle).prototype.method = () => "between"),
  () => void Object.defineProperty(unseen(Top).prototype, "getter", { get: () => "redefined" }),
);

// Each of these changes revokes a struct.
class Replaced {
  use() {
    return this.method();
  }
  method() {
    return "first";
  }
}
trial(
  "replaced",
  () => new Replaced(),
  o => o.use(),
  o => void (o.constructor.prototype.method = () => "second"),
);
class Deleted {
  use() {
    return [this.method(), this.between?.(), this.method()];
  }
  method() {
    return "first";
  }
}
trial(
  "deleted between two calls",
  () => new Deleted(),
  o => o.use(),
  o => void (o.constructor.prototype.between = () => delete o.constructor.prototype.method),
);

// Two closures of one method.
function classOf(name) {
  return class {
    use() {
      return [this.method(), this.getter];
    }
    method() {
      return name;
    }
    get getter() {
      return name.length;
    }
  };
}
class First extends classOf("first") {}
class Second extends classOf("second") {}
trial(
  "closures",
  n => (n & 1 ? new First() : new Second()),
  o => o.use(),
  () => new (classOf("third"))(),
  () => void Object.setPrototypeOf(unseen(First).prototype, classOf("fourth").prototype),
);

// More shapes than a roster has entries.
class Crowded {
  a = 1;
  b = 2;
  use() {
    return (this.b += this.a) + this.method();
  }
  method() {
    return 1;
  }
}
const KEYS = Object.getOwnPropertyNames(String.prototype).slice(1, 15);
const crowd = KEYS.flatMap(x =>
  KEYS.flatMap(y => KEYS.map(z => Object.assign(new Crowded(), { [x]: 1, [y]: 2, [z]: 3 }))),
);
let total = 0;
for (let round = 0; round < 20; round++) for (const o of crowd) total += o.use();
console.log(total);

// What is called as predicted, but is no plain function.
const callees = {
  Class: class {},
  arrow: () => 1,
  *generator() {
    yield this === callees;
  },
  async later() {},
  count() {
    return arguments.length;
  },
};
for (const use of [
  o => o.Class(),
  o => new o.Class(1, 2, 3, 4, 5),
  o => new o.arrow(),
  o => [...o.generator()],
  o => o.later() instanceof Promise,
  o => [o.count(), o.count(1, 2, 3, 4, 5, 6), o.count(...[1, 2])],
])
  try {
    console.log(JSON.stringify(use(callees)));
  } catch (e) {
    console.log(e.name);
  }

function sum(list) {
  let sum = 0;
  for (let n = 0; n < 3; n++) sum += list[n] += 100;
  return sum;
}
const lists = { list: new Int16Array(3) };
for (const other of [[1, , 3], new Int8Array(3), new Float32Array(2), { 0: "a" }, Buffer.alloc(3, 200)]) {
  console.log(sum(lists.list));
  unseen(lists).list = other;
}

export {};
