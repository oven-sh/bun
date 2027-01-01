// Some strings go to the engine over and over, and are kept there. Others cross in between, once each. All differ in little.
// After each period, new ones take the place of the first.
const [length, count, steps, period, unit] = process.argv.slice(2).map(Number);
function side(length, count, period, unit) {
  const encoding = unit < 256 ? "latin1" : "utf16le";
  const bytes = Buffer.from(String.fromCharCode(unit).repeat(length), encoding);
  const text = id => (bytes.write(String(1e8 + id), 20, encoding), bytes.toString(encoding));
  const idAt = n => Math.floor(n / period) * count + (n % count);
  const [all, kept] = [[], []];
  return {
    text,
    idAt,
    get: id => (all[id] ??= text(id)),
    isWrong: (text, id) => text.length !== length || !text.includes(1e8 + id),
    keep: text => void kept.push(text),
    wrong: () => kept.filter((text, n) => !text.includes(1e8 + idAt(n))).length,
  };
}
const own = side(length, count, period, unit);
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ (${side})`)(length, count, period, unit);
let wrong = 0;
for (let n = 0, other = steps + count; n < steps; n++) {
  const text = (n % 7 ? own : engine).get(own.idAt(n));
  // What the engine keeps is not what it gets first.
  wrong += engine.isWrong(text, own.idAt(n));
  engine.keep(text);
  for (let k = 0; k < 4; k++, other++) wrong += engine.isWrong(own.text(other), other);
}
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
console.log(wrong, engine.wrong(), megabytes > process.env.MOST_MEGABYTES && megabytes);
