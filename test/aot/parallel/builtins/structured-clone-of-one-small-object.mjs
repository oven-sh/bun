// One small object in each call of structuredClone, many calls, and what is remembered from one call to the next.
import vm from "node:vm";
import { markAsUncloneable } from "node:worker_threads";

const show = value => Bun.inspect(value, { depth: 8, sorted: false });
const attempt = run => {
  try {
    return run();
  } catch (error) {
    return error.name;
  }
};
const clone = value => attempt(() => structuredClone(value));

class Point {
  #secret = 1;
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  get sum() {
    return this.x + this.y + this.#secret;
  }
}

const make = (a, b) => ({ a, b });
const long = "a long text that part of it is taken from, so that the part is not a copy";
const values = [
  1,
  -0,
  1.5,
  NaN,
  -NaN,
  "text",
  "",
  null,
  undefined,
  true,
  2n,
  long.slice(7, 40),
  "rope " + Date.now.name + long.length,
  [1],
  { c: 1 },
  Symbol.iterator,
  () => 1,
  new Date(5),
  new Map([[1, 2]]),
];

for (let round = 0; round < 3; round++) {
  for (const value of values) console.log(show(clone(make(1, value))), show(clone(make(value, "b"))));
  console.log(
    show(clone({})),
    show(clone(new Point(1, 2))),
    Object.getPrototypeOf(clone(new Point(1, 2))) === Object.prototype,
  );
  Bun.gc(true);
}

const reads = [];
const changes = {
  getter: object =>
    Object.defineProperty(object, "a", { get: () => reads.push("a"), enumerable: true, configurable: true }),
  hidden: object => Object.defineProperty(object, "a", { enumerable: false }),
  readonly: object => Object.defineProperty(object, "a", { writable: false }),
  frozen: object => Object.freeze(object),
  deleted: object => (delete object.a, object),
  back: object => ((delete object.a, (object.a = 3)), object),
  added: object => ((object.c = 3), object),
  element: object => ((object[0] = 3), object),
  symbol: object => ((object[Symbol("s")] = 3), object),
  prototype: object => Object.setPrototypeOf(object, null),
  uncloneable: object => (markAsUncloneable(object), object),
};
for (const [name, change] of Object.entries(changes)) {
  clone(make(1, 2));
  console.log(
    name,
    show(clone(change(make(1, 2)))),
    show(clone(make(1, 2))),
    JSON.stringify(Object.getOwnPropertyDescriptor(Object(clone(change(make(1, 2)))), "a")),
  );
}
console.log(reads.join());

const source = make(1, 2);
const copy = structuredClone(source);
copy.a = 5;
copy.c = 6;
delete copy.b;
console.log(show(source), show(copy), show(structuredClone(source)));

const other = vm.createContext({ structuredClone, make, show });
console.log(
  show(vm.runInContext("structuredClone(make(1, 2))", other)),
  show(structuredClone(vm.runInContext("({ a: 1, b: 2 })", other))),
);

const prototypes = new Set();
for (let i = 0; i < 20000; i++) {
  const object = i % 3 ? make(i, "b" + i) : i % 2 ? { b: i, a: "b" + i } : new Point(i, i);
  const found = structuredClone(object);
  if (found === object || show(Object.entries(found)) !== show(Object.entries(object))) throw new Error("turn " + i);
  prototypes.add(Object.getPrototypeOf(found));
  if (i % 4000 === 0) Bun.gc(true);
}
console.log(prototypes.size, prototypes.has(Object.prototype));
