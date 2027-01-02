// Code from a string names keys that the program does not mention, in objects that come to share a shape.

import { random, report, step } from "./random.js";

const [a, b, c] = [1, 2, 3].map(n => `column${n}_${random(100)}`);
const make = new Function("n", `return { ${a}: n, ${b}: n + 1 }`);
const use = new Function("row", `row.${b} += row.${a}; row.${c} ??= 7; return [row.${a}, row.${b}, row.${c}]`);

for (let n = 0; n < 500; n++)
  for (const row of [make(n), { [a]: n, [b]: 1 }, Object.create(make(n)), Object.freeze(make(n))])
    step("row", () => use(row) + JSON.stringify(row));
report();
