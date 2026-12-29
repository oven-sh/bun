// A single call takes many long sums.
// The comment leaves the text to the engine.
const ends = require("node:vm").runInThisContext(
  "/* bun:jsc */ (...texts) => texts.map(text => text.slice(-6)).join()",
);
const body = Buffer.alloc(100_000, "ab").latin1Slice();
const sums = [n => n + body, n => (n + "-").repeat(50_000) + body + n, n => (body + n).repeat(3)];
for (const sum of sums) console.log(ends(...Array.from({ length: 40 }, (_, n) => sum(n))));

// Or a few, each with many repetitions.
function repetitions(count) {
  let sum = "";
  for (let n = 0; n < count; n++) sum += (100 + n + "-").repeat(20_000);
  return sum;
}
for (let round = 0; round < 20; round++) {
  console.log(ends(repetitions(48)));
  console.log(ends(...Array.from({ length: 6 }, () => repetitions(8))));
}
