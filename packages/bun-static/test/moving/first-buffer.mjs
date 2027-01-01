// A fifth of the objects survive. Waits until a rest has moved them together.
import { readFileSync } from "node:fs";

const kilobytes = () => parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]);
const make = n => ({ n, text: "text " + n, items: [n, n + 1] });
const all = Array.from({ length: 400_000 + process.argv.length }, (_, n) => make(n));
const kept = all.filter((_, n) => n % 5 === 0);
all.fill(0);
Bun.gc(true);
const size = kilobytes();
while (kilobytes() > size / 2) await Bun.sleep(100);
console.log(kept.every((object, n) => JSON.stringify(object) === JSON.stringify(make(5 * n))));
