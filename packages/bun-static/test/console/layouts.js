import { EventEmitter } from "node:events";
import "./values.js";

import { checkpoint } from "../system/common.js";
import { errors, ordinaryValues } from "./values.js";

class Client extends EventEmitter {
  name = "client";
  connect() {}
}
const values = [...ordinaryValues(), ...errors(), new EventEmitter(), new Client().on("a", function listener() {})];
checkpoint();
for (const [n, value] of values.entries()) {
  console.log(`# ${n}`);
  console.log(value);
  console.log("first", value, value);
  console.log({ value });
  console.log([value, value]);
  console.log([1, [2, { a: value }]]);
  console.warn(value);
  console.error(n, value);
  for (const options of [
    undefined,
    { compact: true },
    { sorted: true },
    { depth: 0 },
    { colors: true, depth: Infinity },
  ])
    console.log(Bun.inspect(value, options), "|", Bun.inspect({ b: [value], a: value }, options));
}

for (const collection of [new Map([[1, { a: 2 }]]), new Map(), new Set("ab"), new Set()])
  for (const method of ["keys", "values", "entries"]) {
    const iterator = collection[method]();
    console.log(iterator, [collection[method]()], Bun.inspect(collection[method](), { compact: true }));
    console.log([...iterator]);
  }
const timers = [setTimeout(() => {}), setInterval(() => {}), setImmediate(() => {})];
console.log(timers, { global: globalThis });
clearInterval(timers[1]);
console.log(Bun.inspect(), Bun.inspect([[[1]]], 1, true), Bun.inspect("a", null, true), Bun.inspect.custom);

// Where lines break depends on all that came before.
let seed = 1;
const random = limit => (seed = (seed * 48271) % 2147483647) % limit;
function tree(depth) {
  const items = () => Array.from({ length: random(random(4) ? 5 : 14) }, () => tree(depth - 1));
  const entries = () => items().map((item, n) => ["key ".repeat(3).slice(0, random(12)) + n, item]);
  switch (random(depth ? 10 : 4)) {
    case 0:
      return values[random(values.length)];
    case 1:
      return "x".repeat(random(40));
    case 2:
    case 3:
      return random(10 ** random(9));
    case 4:
      return new Map(entries());
    case 5:
      return Object.assign(items(), Object.fromEntries(entries()));
    case 6:
    case 7:
      return Object.fromEntries(entries());
  }
  return items();
}
for (let n = 0; n < 300; n++) {
  const value = tree(3);
  console.log(tree(0), value);
  console.log(Bun.inspect(value, { compact: !random(3), sorted: !random(3) }));
}
