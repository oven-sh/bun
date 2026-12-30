// Each record keeps the same string of the engine. Many others cross between them, once each.
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ {
  const text = (length, n) => Buffer.alloc(length, n + " ").latin1Slice();
  ({ text, template: text(2e6, -1) });
}`);
const records = [];
for (let n = 0; n < 1000; n++) {
  let sum = engine.text(40_000, n).charCodeAt(0);
  for (let k = 0; k < 300; k++) sum += engine.text(300, 300 * n + k).charCodeAt(0);
  records.push({ sum, template: engine.template });
}
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
const total = records.reduce((total, { sum, template }) => total + sum + template.charCodeAt(sum), 0);
console.log(total, megabytes > process.env.MOST_MEGABYTES && megabytes);
