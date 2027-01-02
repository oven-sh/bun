// A cache is dropped, and then long sums go to the engine.
// The comment leaves the text to the engine.
const read = require("node:vm").runInThisContext(
  "/* bun:jsc */ (...texts) => texts.reduce((sum, text) => sum + text.indexOf('#'), 0)",
);
const peak = () => /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "latin1"))[1] >> 10;
const [bytes, body, cache] = [Buffer.alloc(3e6, "ab"), "ab".repeat(15e6), []];
console.log(body.indexOf("#"), read("a"));
for (let n = 0; n < 700; n++) cache.push(bytes.latin1Slice(0, 1e6));
console.log(read("first: " + bytes.latin1Slice()));
const before = peak();
cache.length = 0;
console.log(read(...Array.from({ length: 8 }, (_, n) => n + body)));
console.log(!process.env.BUN_STATIC_MEMORY_MB || peak() - before < 100);
