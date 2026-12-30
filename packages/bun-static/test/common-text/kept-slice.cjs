// The same slice of a string of the engine crosses in a new cell each time, between many shorter texts.
function side() {
  const text = (length, n) => Buffer.alloc(length, `text${n} `).toString("latin1");
  const whole = text(3 << 20, -1);
  return { text, slice: () => whole.slice(5, 1 << 20) };
}
const engine = require("node:vm").runInThisContext("/* bun:jsc */(" + side + ")()");
const kept = [];
for (let n = 0; n < 2000; n++) {
  kept.push(engine.slice());
  for (let k = 0; k < 300; k++) engine.text(300, 300 * n + k);
}
console.log(kept.length, new Set(kept).size);
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
if (megabytes > process.env.MOST_MEGABYTES) console.log(megabytes, "MB");
