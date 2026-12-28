// Many owners stay, few descriptors are left, and streams are dropped all the time.
// Prints how many full collections would have taken as long.
import { closeSync, openSync, writeFileSync } from "node:fs";

const cpuTime = (usage = process.threadCpuUsage()) => usage.user + usage.system;
writeFileSync("large", Buffer.alloc(3e6));
globalThis.objects = Array.from({ length: 3e6 }, (_, n) => ({ n, next: [n] }));
globalThis.sinks = Array.from({ length: 100 }, () => Bun.file("/dev/null").writer());
Bun.gc(true);
const start = cpuTime();
Bun.gc(true);
const middle = cpuTime();

const taken = [];
try {
  while (true) taken.push(openSync("large"));
} catch {}
for (const fd of taken.slice(-16)) closeSync(fd);
for (let n = 0; n < 3200; n++) await Bun.file("large").stream().getReader().read();
console.log(String(Math.round((cpuTime() - middle) / (middle - start))));
