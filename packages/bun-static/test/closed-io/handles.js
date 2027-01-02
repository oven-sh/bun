// Objects that the engine keeps, and that the program drops and gets again. Takes a seed and a count.
const { deflateSync } = require("node:zlib");
let seed = +process.argv[2];
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[random(list.length)];
const count = +process.argv[3];

function fresh(n) {
  const o = new Headers({ a: n, b: n });
  return ((o.n = n), (o.bytes = deflateSync("" + n)), o);
}
const all = new Headers();
for (let n = 0; n < 100; n++) all[n] = fresh(n);
const at = n => all[n];
const [notes, next, seen, kept] = [new WeakMap(), new WeakMap(), new WeakSet(), new Map()];
// Only the entry before it leads to each of these.
for (let n = 80; n < 80 + (seed % 20); n++) next.set(at(n), at(n + 1));
let garbage;
function step() {
  const n = random(80);
  garbage = Array.from({ length: random(2000) }, (_, k) => ({ k }));
  switch (random(9)) {
    case 0:
      return notes.set(at(n), { n: random(1000) }).has(at(n));
    case 1:
      return notes.get(at(n))?.n;
    case 2:
      return seen.has(at(n)) || !seen.add(at(n));
    case 3:
      return [...at(n)].join();
    case 4:
      return kept.delete(at(n)) || kept.set(at(n), n).size;
    case 5:
      return fresh(n).get("a") + at(n).get("b");
    case 6:
      return Buffer.from(at(n).bytes).toString("hex") + Buffer.concat([at(n).bytes, fresh(n).bytes]).join("");
    case 7:
      return JSON.stringify([at(n), garbage.length, fresh(n)]);
    default:
      return next.get(at(80 + (n % 20)))?.n;
  }
}
async function main() {
  for (let n = 0; n < count; n++) {
    console.log(n, step());
    if (n % 50 === 0) await new Promise(setImmediate);
  }
}
main();
