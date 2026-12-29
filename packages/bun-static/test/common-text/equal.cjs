// The program keeps thousands of sums of the engine, of which only a few differ.
// The comment leaves the text to the engine.
const wrap = require("node:vm").runInThisContext(`/* bun:jsc */ (page, n) => {
  const text = code => Buffer.alloc(100_000, code + n).latin1Slice();
  return text(65) + page + text(97);
}`);
const [page, kept] = [Buffer.alloc(280_000, "-").latin1Slice(), []];
for (let n = 0; n < 3000; n++) kept.push(wrap(page, n % 10));
const isRight = (sum, n) => sum.charCodeAt(0) === 65 + (n % 10) && sum.at(-1).charCodeAt(0) === 97 + (n % 10);
console.log(kept.every((sum, n) => n % 499 || isRight(sum, n)));
