// Takes pages in several ways, and each time searches the ended frames for the address of the first page that has not been used yet.
import { openSync, readSync } from "node:fs";

const [STACK_TOP, PAGES, HEAP, PAGE, ENTRY] = process.argv.slice(2).map(Number);
const memory = openSync("/proc/self/mem", "r");
const read = (halves, address) => readSync(memory, halves, 0, halves.byteLength, address);
const before = new Uint32Array(1 << 15);
const after = new Uint32Array(before.length);
// The heap starts anywhere in the first quarter of this. It takes 4 MB, so that a collection wipes its own frames.
const table = new Uint32Array((2 ** 31 / PAGE) * (ENTRY / 4));
read(before.subarray(0, 1), STACK_TOP);
const stack = before[0] - before.byteLength;

const kept = { node: null, buffers: [], texts: [], list: [], returns: 0 };
const ways = {
  objects() {
    for (let n = 0; n < 500; n++) kept.node = { next: kept.node, a: n, b: n, c: n };
  },
  buffers: () => kept.buffers.push(new Uint8Array(10_000)),
  texts: () => kept.texts.push(String(kept.returns).padEnd(10_000, "a").toUpperCase()),
  growth() {
    for (let left = kept.list.length || 2000; left--;) kept.list.push(left + 0.5);
  },
};
function below(depth, f) {
  depth ? below(depth - 1, f) : f();
  kept.returns++;
}
function wasUsed(address) {
  const start = ((address - HEAP) / PAGE) * (ENTRY / 4);
  return table.subarray(start, start + ENTRY / 4).some(half => half);
}
const isNextPage = half => half > HEAP && half % PAGE === 0 && wasUsed(half - PAGE) && !wasUsed(half);

const found = {};
for (const name in ways) {
  found[name] = 0;
  for (let round = 0; round < 6; round++) {
    read(before, stack);
    // So deep that reading does not overwrite those frames.
    below(500, ways[name]);
    read(after, stack);
    read(table, PAGES + (HEAP / PAGE) * ENTRY);
    if (after.some((half, n) => half !== before[n] && isNextPage(half))) found[name]++;
  }
}
console.log(JSON.stringify(found));
console.log(kept.node.a + kept.node.b + kept.node.c, kept.buffers.length, kept.texts.length, kept.list[0]);
