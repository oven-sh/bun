import { serialize } from "node:v8";
import { peak } from "./peak.mjs";

// Small arrays of bytes that the engine makes, and only the program keeps.
const [count, chunks, held] = [Math.ceil(3e6 * process.argv[3]), [], []];
const bytes = serialize("abcdefg".repeat(100));
const sources = Array.from({ length: 600 }, (_, n) => bytes.subarray(50, 51 + n));
const hold = data => held.push(new MessageEvent("message", { data }));
// These cannot be parked.
const others = Array.from({ length: process.argv[2] === "others" ? count / 45 : 0 }, () => new MessageEvent("other"));
for (let n = 0; n < count; n++) {
  chunks.push(sources[n % 101 ? n % 7 : n % 600].toReversed());
  if (n === 99) hold(chunks[n]);
  if (n % 1000 === 999) await new Promise(resolve => setImmediate(resolve));
}
for (let n = 100; n < 1900; n += 6) {
  chunks[n][0] = n;
  bytes.writeUInt8.call(chunks[n + 1], n & 255, 0);
  chunks[n + 2].fill(n);
  Atomics.add(chunks[n + 3], 0, 1);
  chunks[n + 4].subarray(0)[0] = 7;
}
hold(chunks[1999]);
let sum = 0;
for (const chunk of chunks) sum = (sum * 31 + chunk.length + chunk[0] + chunk[chunk.length - 1]) | 0;
const facts = [sum, held[0].data === chunks[99], held[1].data === chunks[1999], Buffer.isBuffer(chunks[1998])];
facts.push(others.length, count < 3e6 || process.cpuUsage().user < 30e6);
console.log(facts.join() + Buffer.concat(chunks).toString("hex", 0, 900), peak());
