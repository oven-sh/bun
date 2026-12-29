// Nothing may collect while the pieces of a sum are copied, not even where the heap has no pages left for them.
// The comment leaves the text to the engine.
const wrap = require("node:vm").runInThisContext(`/* bun:jsc */ (page, n) => {
  const text = (length, code) => Buffer.alloc(length, code + n).latin1Slice();
  return text(2000, 65) + page + text(200_000, 97);
}`);
const bytes = Buffer.alloc(2e6, "-");
const page = bytes.latin1Slice(0, 280_000);
for (let n = 0; n < 100; n++) wrap(page, 25);

const ballast = [];
try {
  while (ballast.length < 200) ballast.push(bytes.latin1Slice());
} catch {}
for (let n = 0; n < 16; n++) ballast.push(bytes.latin1Slice(0, 100_000));
const sums = [];
for (let n = 0; n < 20; n++) sums.push(wrap(page, n));
ballast.length = 0;
for (const sum of sums) console.log(sum.length, sum[0], sum[200_000], sum.at(-1));
