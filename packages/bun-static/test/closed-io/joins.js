// Buffer.concat of the engine's bytes and the program's own. Takes a seed and a count.
const { serialize } = require("node:v8");
let seed = +process.argv[2];
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[random(list.length)];

function part() {
  const text = "".padEnd(pick([0, 1, 7, 300, 5000, random(20) ? 2 : 1100000]), "" + random(1e6));
  if (!random(3)) return Buffer.from(text);
  const bytes = serialize(text);
  return random(2) ? bytes : bytes.subarray(random(10), random(2) ? undefined : random(10));
}
for (let n = 0; n < +process.argv[3]; n++) {
  const parts = Array.from({ length: 3 }, part);
  const list = Array.from({ length: random(6) }, () => pick(parts));
  const total = list.reduce((sum, { length }) => sum + length, 0);
  const joined = Buffer.concat(list, pick([undefined, 0, total, total + 1 + random(9), random(total + 1), random(30)]));
  console.log(n, joined.length, Bun.hash.crc32(joined));
}
