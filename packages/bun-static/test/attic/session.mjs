// Takes keys, and keeps records that it leaves alone until the end. Prints the megabytes that it has then,
// how many more a queue takes after that, and what it finds in the records.
import { readFileSync } from "node:fs";

const size = () => +/RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] / 1024;
const wait = time => new Promise(resolve => setTimeout(resolve, time));
const recordOf = n => JSON.parse(JSON.stringify({ n, flags: [null, true, 0, [], n % 7], place: { x: 1, y: 2, z: 3 } }));
process.stdin.setRawMode(true).resume();
class Queue {
  first = { value: 0, next: null };
  last = this.first;
  put(value) {
    this.last = this.last.next = { value, next: null };
  }
  take() {
    return (this.first = this.first.next).value;
  }
}
await wait(1);
const queues = Array.from({ length: 5 }, () => new Queue());
const groups = [];
for (let round = 0; round < 50; round++) {
  for (let n = 0; n < 15; n++) groups.push({ records: Array.from({ length: 100 }, (_, n) => recordOf(round + n)) });
  await wait(60);
}
const goal = +process.argv[2];
// Some work, and then enough time for a rest.
for (let round = 0, garbage; round < (goal ? 15 : 2) && size() > goal; round++) {
  console.log("press a key");
  for (const end = performance.now() + 1500; performance.now() < end; await wait(1))
    garbage = Array.from({ length: 1000 }, (_, n) => [recordOf(n), garbage?.length]);
  await wait(3000);
}
const atRest = size();
// The first item of the queue has been left alone too. If anything held on to that, it would keep all that come after it.
Bun.gc(true);
let growth = 0;
for (let n = 0; n < 1e7; n++) {
  queues[2].put(n);
  queues[2].take();
  if (n % 1e5 === 0) growth = Math.max(growth, size() - atRest);
}
console.log(JSON.stringify({ size: atRest, growth, digest: Bun.hash.crc32(JSON.stringify([groups, queues])) }));
process.exit();
