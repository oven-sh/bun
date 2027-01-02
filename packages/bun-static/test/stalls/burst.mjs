// Reads a file many times at once, and prints by how many megabytes its memory has grown.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";

const status = name => parseInt(readFileSync("/proc/self/status", "latin1").split(name + ":")[1]) >> 10;
/** Prints how many milliseconds it takes to get a call past several that hang, just after large reads. */
async function passHungCalls() {
  (writeFileSync("file", Buffer.alloc(1e7)), mkdirSync("slow"));
  const times = [];
  for (let round = 0; round < 5; round++) {
    await Promise.all([readFile("file"), readFile("file")]);
    const start = performance.now();
    existsSync("/hold/start");
    const hung = Array.from({ length: 6 }, () => readdir("slow/"));
    while (!existsSync("/hold/all")) await new Promise(resolve => setTimeout(resolve, 1));
    (await readdir("."), times.push(performance.now() - start), existsSync("/hold/end"));
    await Promise.all(hung);
  }
  console.log(times.sort((a, b) => a - b)[2]);
}
export async function readAll() {
  if (process.argv[2] === "hung") return passHungCalls();
  const [count, size, piece] = [+process.argv[2], +process.argv[3], process.argv[4]];
  writeFileSync("file", Buffer.alloc(size, piece));
  // See many.mjs.
  await new Promise(resolve => setTimeout(resolve, 30));
  readFileSync("file");
  const before = status("VmRSS");
  const reads = [];
  let right = 0;
  for (let n = 0; n < count; n++)
    reads.push(readFile("file", "utf8").then(text => void (right += +text.endsWith(piece))));
  await Promise.all(reads);
  console.log(right === count ? status("VmHWM") - before : -1);
}
