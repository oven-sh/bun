// Flat strings of the engine whose copies are not worth keeping. Each crosses once, or too many take turns.
function engine(take, measure) {
  const bytes = Buffer.alloc(2 ** 24, "a");
  const textOf = (n, length) => ((bytes[0] = n), bytes.toString("latin1", 0, length));
  const texts = Array.from({ length: 8 }, (_, n) => textOf(n, 2 ** 24));
  const kinds = {
    dropped: n => (Bun.gc(true), textOf(n, 2 ** 20)),
    // The engine keeps these, which takes it no memory.
    slices: n => (Bun.gc(true), (texts[n + 8] = texts[1].slice(0, 2 ** 20 + n))),
    turns: n => texts[n % 8],
  };
  for (let n = 0; n < 250; n++) {
    // None has been copied often yet.
    if (n === 100) measure();
    take(kinds[process.argv[2]](n));
  }
  measure();
}
let sum = 0;
function take(text) {
  sum += text.charCodeAt(0);
}
const peaks = [];
function measure() {
  peaks.push(/VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status", "utf8"))[1] / 1024);
}
// The comment leaves the text to the engine.
require("node:vm").runInThisContext(`/* bun:jsc */ (${engine})`)(take, measure);
console.log(sum, peaks[1] - peaks[0] > process.env.MOST_GROWTH ? peaks : "steady");
