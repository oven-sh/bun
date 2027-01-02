// The engine reads the same elements again and again.
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ ({
  measure: text => text.length,
  read(list, count) { let sum = 0; for (let n = 0; n < count; n++) sum += list[n % 2].length; return sum; },
})`);
const body = Buffer.alloc(2 ** 20, "ab").latin1Slice();
// From then on, its sums cross in their pieces.
for (let n = 0; n < 10_000; n++) engine.measure(n + body + "!");

const lists = [
  [body, body],
  ["<" + body + ">", "(" + body + ")"],
];
const least = [Infinity, Infinity];
for (let round = 0; round < 20; round++) {
  const start = process.cpuUsage();
  console.log(engine.read(lists[round % 2], 100_000));
  const { user, system } = process.cpuUsage(start);
  least[round % 2] = Math.min(least[round % 2], user + system);
}
console.log(least[1] < 2.5 * least[0] + 1000);
