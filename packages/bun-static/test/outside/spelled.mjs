// A view whose length is a shape, and whose pointer has a low half of 0, as an object without a prototype has there.
import { openSync, readFileSync, writeSync } from "node:fs";

const first = +process.argv[2];
const buffers = Array.from({ length: 3 }, () => new Uint8Array(2 * first + 2 ** 28));
const [, end] = readFileSync("/proc/self/maps", "latin1")
  .split("\n")
  .map(line => line.split("-").map(word => parseInt(word, 16)))
  .find(([from, to]) => from > 2 ** 36 && from < 2 ** 46 && to - from > 2 ** 32);
writeSync(openSync("/proc/self/mem", "r+"), new Uint8Array([1]), 0, 1, end - (end % 2 ** 32));
const rest = buffers[2].subarray(buffers[2].indexOf(1));
const items = [Object.setPrototypeOf({ x: first }, null), rest, { y: 1, x: 2 }, { z: 1, y: 2, x: 3 }];
let found = 0;
for (let length = first; length < first + 2 ** 21; length += 4) {
  items[1] = rest.subarray(0, length);
  // A site that has missed takes a while to change.
  for (let n = 0; n <= 512; n++) if (items[n >> 9].x === undefined) found++;
}
console.log(rest.length > first + 2 ** 21, found);
