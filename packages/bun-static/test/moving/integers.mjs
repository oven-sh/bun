// Prints the memory after a rest. The texts of the small integers are made amid other texts, or before those.
import { readFileSync } from "node:fs";

const kilobytes = () => parseInt(readFileSync("/proc/self/status", "utf8").split("RssAnon:")[1]);
if (process.argv[2] === "before") globalThis.integers = Array.from({ length: 1024 }, (_, n) => String(n));
const integers = [];
globalThis.others = [];
for (let n = 0; n < 1024; n++) {
  integers.push(String(n));
  for (let k = 0; k < 500; k++) globalThis.others.push(String(10_000 + 500 * n + k));
}
globalThis.others.fill(0);
globalThis.others = null;
const size = kilobytes();
while (kilobytes() > size - 4000) await Bun.sleep(100);
console.log(
  kilobytes(),
  integers.every((text, n) => text === n.toFixed()),
);
