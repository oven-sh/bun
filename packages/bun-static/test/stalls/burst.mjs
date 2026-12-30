// Reads a file many times at once, and prints by how many megabytes its memory has grown.

import { readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

const status = name => parseInt(readFileSync("/proc/self/status", "latin1").split(name + ":")[1]) >> 10;
export async function readAll() {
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
