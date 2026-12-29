// Prints by how much a rest raises the peak, while it merges strings that many places point at.
import { readFileSync } from "node:fs";

const kilobytes = name => parseInt(readFileSync("/proc/self/status", "utf8").split(name + ":")[1]);
const text = n => "text " + (n % 100_000);
const rows = Array.from({ length: 140_000 + process.argv.length }, (_, n) => {
  const [a, b, c, d] = [text(n), text(n + 1), text(n + 2), text(n + 3)];
  return [a, b, c, d, a, b, c, d];
});
Bun.gc(true);
const [size, peak] = ["RssAnon", "VmHWM"].map(kilobytes);
while (kilobytes("RssAnon") > size - 8000) await Bun.sleep(100);
const rise = kilobytes("VmHWM") - peak;
const isIntact = rows.every((row, n) => row.every((s, k) => s === text(n + (k % 4))));
console.log(rise, isIntact);
