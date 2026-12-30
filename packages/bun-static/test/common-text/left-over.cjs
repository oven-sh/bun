// Very many strings cross and are kept for a while. Once they are dropped, nothing may stay for each of them.
const kind = process.argv[2];
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ {
  const long = Buffer.alloc(34_000, "a").latin1Slice();
  const kept = [];
  ({
    keep: text => kept.push(text),
    equal: () => kept[kept.push(long.slice(1)) - 1],
    drop: () => void kept.fill(0),
    // This counts weak handles, of which each entry of the bridge's tables has one.
    heap: () => (Bun.gc(true), Bun.gc(true), process.memoryUsage().heapTotal),
  });
}`);
const before = engine.heap();
let sum = 0;
if (kind === "equal") {
  // These make the heap large, and hardly take memory.
  const blank = Array.from({ length: 5000 }, () => new Uint8Array(2 ** 17));
  const kept = Array.from({ length: 125_000 }, () => engine.equal());
  sum = blank.filter(bytes => bytes.length).length + kept.filter(text => text.endsWith("a")).length;
} else {
  const bytes = Buffer.alloc(260, "a");
  const record = n => (bytes.latin1Write(String(1e8 + n), 20), bytes.latin1Slice());
  for (let n = 0; n < 500_000; n++) {
    sum += engine.keep(record(n));
    if (kind === "repeated" && n % 10 === 0) sum += engine.keep(record(0));
  }
}
engine.drop();
const megabytes = (engine.heap() - before) / 2 ** 20;
console.log(sum, megabytes > process.env.MOST_MEGABYTES && megabytes);
