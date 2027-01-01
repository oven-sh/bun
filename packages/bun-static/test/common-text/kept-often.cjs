// Each record keeps the same string of the engine. Many others cross between them, once each.
const [length = 2e6, longOthers = 1] = process.argv.slice(2).map(Number);
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ {
  const text = (length, n) => Buffer.alloc(length, n + " ").latin1Slice();
  ({ text, template: text(${length}, -1) });
}`);
const records = [];
for (let n = 0; n < 1000; n++) {
  let sum = 0;
  for (let k = 0; k < longOthers; k++) sum += engine.text(40_000, longOthers * n + k).charCodeAt(0);
  for (let k = 0; k < 300; k++) sum += engine.text(300, 300 * n + k).charCodeAt(0);
  records.push({ sum, template: engine.template });
}
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
const total = records.reduce((total, { sum, template }) => total + sum + template.charCodeAt(sum), 0);
console.log(total, megabytes > process.env.MOST_MEGABYTES && megabytes);
