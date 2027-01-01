// Each string goes to the engine a hundred times in a row, and is kept there. Before the next, many others cross once.
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ {
  const kept = [];
  ({
    look: text => text.length,
    keep: text => void kept.push(text),
    wrong: () => kept.filter((text, n) => parseInt(text) !== Math.floor(n / 100)).length,
  });
}`);
const text = (length, n) => Buffer.alloc(length, n + " ").latin1Slice();
let sum = 0;
for (let n = 0; n < 6000; n++) {
  const same = text(1000, n);
  for (let k = 0; k < 100; k++) engine.keep(same);
  for (let k = 0; k < 300; k++) sum += engine.look(text(300, 300 * n + k));
}
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
console.log(sum, engine.wrong(), megabytes > process.env.MOST_MEGABYTES && megabytes);
