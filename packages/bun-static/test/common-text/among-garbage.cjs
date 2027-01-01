// The same strings cross over and over, and the engine gets a copy each time.
const kind = process.argv[2];
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ {
  const kept = [], held = [];
  ({
    // With these, it allocates a few times as much between two collections.
    bytes: new Uint8Array(${kind === "fewer" ? 16 : 4} * 2 ** 20),
    keep: text => kept.push(text),
    hold: text => held.push(text),
    drop: () => (held.length = 0),
    count: (...texts) => texts.length,
  });
}`);
const name = Buffer.from(kind).toString("hex");
const text = Array.from({ length: 10_000 }, (_, n) => n).join(kind);
const pieces = Array.from({ length: 5000 }, (_, n) => text.slice(n, n + 30_000));
let sum = 0;
let next = 0;
const piece = () => pieces[next++ % pieces.length];
function repeat(count, step) {
  while (count--) sum += step();
}
const amongKept = step => () => (repeat(12, () => engine.keep(name)), step());
const pass = () => engine.count(piece());
const hold = () => engine.hold(piece());

if (kind === "kept") repeat(30_000, amongKept(pass));
else if (kind === "fewer") {
  const names = Array(4000).fill(name);
  for (let left = 50; left; left--) (repeat(left, () => engine.count(...names)), repeat(2000, pass));
} else for (let left = 60; left; left--) (repeat(400, amongKept(hold)), repeat(4000, pass), engine.drop());
const megabytes = /VmHWM:\s*(\d+)/.exec(require("node:fs").readFileSync("/proc/self/status"))[1] >> 10;
console.log(sum, megabytes > process.env.MOST_MEGABYTES && megabytes);
