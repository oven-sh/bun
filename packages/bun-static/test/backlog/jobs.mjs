// The engine's threads make 800 MB of results faster than the program takes them.

import { existsSync, readFile, writeFile, writeFileSync } from "node:fs";
import { status } from "./memory.mjs";

const [kind, delay] = process.argv.slice(2);
const [count, size] = [4000, 200_000];
const packed = Bun.zstdCompressSync(Buffer.alloc(size, "a"));
writeFileSync("file", Buffer.alloc(size, "a"));
// From now on, the engine leads.
await Bun.zstdDecompress(packed);

const start = () =>
  kind === "zstd" ? Bun.zstdDecompress(packed) : new Promise(resolve => readFile("file", (_, bytes) => resolve(bytes)));

let right = 0;
function take(bytes) {
  right += +(bytes.length === size && bytes[size - 1] === 97);
  if (delay === "sleep") while (!existsSync("last")) Bun.sleepSync(100);
  else if (delay === "spin") while (!existsSync("last"));
  else for (const end = performance.now() + 0.08; performance.now() < end;);
  // These go to the threads of the static tier, whose replies may come while the others wait.
  if (delay === "mixed" && right % 16 === 0)
    return Bun.file("missing/" + right)
      .text()
      .catch(() => {});
}

const [before, jobs] = [status("VmRSS"), []];
for (let n = 0; n < count; n++) jobs.push(start().then(take));
writeFile("last", "", () => {});
await jobs[0];
const { user, system } = process.cpuUsage();
const timePerWork = (1000 * performance.now()) / (user + system);
await Promise.all(jobs);
console.log([right, 1024 * (status("VmHWM") - before), timePerWork].join());
