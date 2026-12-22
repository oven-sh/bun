// The build makes the first of each cache. When one is replaced, the heap does not grow fourfold.
import { readFileSync } from "node:fs";

let map = new Map();
let list = [];
const state = { table: {} };
const MEGABYTE = 2 ** 20;
const bytes = () => new Uint8Array(MEGABYTE).fill(1);
function fill(count) {
  for (let n = 0; n < count; n++) {
    map.set(n, bytes());
    list.push(bytes());
    state.table["key" + n] = bytes();
  }
  return map.get(1)[1] + list[1][1] + state.table["key" + (count - 1)][1];
}

const size = Number(process.argv[2]);
let total = fill(size);
for (let round = 0; round < 100; round++) {
  await new Promise(resolve => setImmediate(resolve));
  map = new Map();
  list = [];
  state.table = {};
  total += fill(4);
}
console.log(total + fill(size));
console.log(parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10);
