// Equal texts that do not compress lie far apart, with many other strings between them. Prints how much a rest frees.
import { readFileSync } from "node:fs";

const kilobytes = () => parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]);
const bytes = Buffer.alloc(32_000 + process.argv.length);
function text(seed) {
  for (let n = 0; n < bytes.length; n++) bytes[n] = (seed = Math.imul(seed, 1103515245) + 12345) >>> 24;
  return bytes.toString("latin1");
}
const read = () => Array.from({ length: 2000 }, (_, n) => text(n));
const make = () => [read(), Array.from({ length: 100_000 }, (_, n) => "name " + n), read()];
const kept = make();
Bun.gc(true);
const size = kilobytes();
while (kilobytes() > size - 8000) await Bun.sleep(100);
await Bun.sleep(0);
console.log(size - kilobytes(), kept.join() === make().join());
