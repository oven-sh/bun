// A closed program leaves views in streams of the engine at random, writes to them, and prints what comes out.
import { Socket } from "node:net";
import { serialize } from "node:v8";

const EARLY = Buffer.from("from the build");
let seed = Number(process.argv[2]);
const random = n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
let controller;
let queued = 0;
const reader = new ReadableStream({ start: given => void (controller = given) }).getReader();
const enqueue = x => (queued++, controller.enqueue(x));
const bytes = new Socket().setMaxListeners(0);
const slots = Array.from({ length: 30 }, () => EARLY);

async function step(kind, at, n) {
  const x = slots[at];
  if (kind < 6) slots[at] = Buffer.alloc(1 + random(kind ? 20 : 9000), n);
  else if (kind === 6) slots[random(slots.length)] = x.subarray(random(x.length));
  else if (kind < 9) x[0] = n;
  else if (kind < 12) enqueue(x);
  else if (kind === 12) enqueue(x.buffer);
  else if (kind === 13) enqueue(new Float64Array(1 + random(4)).fill(n));
  else if (kind < 18) {
    if (!queued) return;
    const got = (queued--, await reader.read()).value;
    const found = slots.findIndex(x => x === got || x.buffer === got);
    console.log(n, found, got.byteLength, got[0], Buffer.isBuffer(got));
  } else if (kind < 21) bytes.push(x);
  // This takes a slice, for which the engine needs the buffer.
  else if (kind < 23) console.log(n, bytes.read(1 + random(bytes.readableLength + 1))?.toString("hex", 0, 30));
  else if (kind === 23) console.log(n, serialize(x).toString("hex").slice(-20));
  else if (!random(8)) Bun.gc(!random(2));
}
for (let n = 0; n < Number(process.argv[3]); n++) {
  await step(random(25), random(slots.length), n);
  if (!random(50)) await new Promise(resolve => setTimeout(resolve));
}
