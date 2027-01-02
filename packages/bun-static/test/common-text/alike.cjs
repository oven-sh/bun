// A few strings that differ in little go from the engine to the program and back. The program's heap stays small.
const [length, steps] = process.argv.slice(2).map(Number);
function side(length) {
  const all = [100, 200, length - 100].map(at => "a".repeat(at) + "b" + "a".repeat(length - at - 1));
  const kept = [];
  return {
    get: n => all[n % all.length],
    keep: text => void kept.push(text),
    wrong: () => kept.filter((text, n) => text !== all[n % all.length]).length,
    places: () => all.map(text => text.indexOf("b")).join(),
  };
}
const engine = require("node:vm").runInThisContext("/* bun:jsc */(" + side + ")")(length);
console.log(engine.places());
for (let n = 0; n < steps; n++) engine.keep(engine.get(n));
console.log(engine.wrong());
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
if (megabytes > process.env.MOST_MEGABYTES) console.log(megabytes, "MB");
