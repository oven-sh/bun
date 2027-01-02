// Its first request reads a file many times at once.

import { existsSync, writeFile, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { numberIn, status } from "./memory.mjs";

const [way, count, size] = [process.argv[2], +process.argv[3], +process.argv[4]];
writeFileSync("file", Buffer.alloc(size, "a"));
function read() {
  if (way === "blob") return Bun.file("file").text();
  if (way === "engine") return readFile("file", { encoding: "utf8", flag: "r" });
  return readFile("file", "utf8");
}
const readByLoop = () => (way === "blob" ? numberIn("/proc/thread-self/io", "rchar") : 0);

async function readAll() {
  const [before, reads] = [status("VmRSS"), []];
  let right = 0;
  for (let n = 0; n < count; n++) reads.push(read().then(text => void (right += +(text.length === size))));
  const atOnce = readByLoop();
  if (way === "sleep") for (writeFile("last", "", () => {}); !existsSync("last");) Bun.sleepSync(10);
  await Promise.all(reads);
  return new Response([right, 1024 * (status("VmHWM") - before), atOnce].join());
}
console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => readAll() }).port);
