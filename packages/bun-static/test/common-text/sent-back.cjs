// A few strings of the engine go back to it over and over, and are kept there. Others cross once, and are dropped.
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ {
  const [text, all, kept] = [(length, n) => Buffer.alloc(length, n + " ").latin1Slice(), [], []];
  ({ text, get: n => (all[n] ??= text(500_000, -n)), keep: text => kept.push(text) });
}`);
const [count, steps, pause] = process.argv.slice(2).map(Number);
let sum = 0;
for (let n = 0; n < steps; n++) {
  sum += engine.keep(engine.get(n % count)) + engine.text(40_000, n).charCodeAt(0);
  if (n % pause === 0) Bun.gc(true);
}
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
console.log(sum, megabytes > process.env.MOST_MEGABYTES && megabytes);
