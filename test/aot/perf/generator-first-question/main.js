// main.js <objects on the heap> <a way>: a generator is made, and asked in that way between two lines, each of which waits for an answer.
import { readSync } from "node:fs";
function* count() {
  yield 1;
  yield 2;
}
const objects = Number(process.argv[2]);
class Other {}
const ways = {
  "instanceof": it => it instanceof Other,
  "getPrototypeOf": it => Object.getPrototypeOf(it) === count.prototype,
  "inspect": it => Bun.inspect(it),
};
const kept = [];
for (let index = 0; index < objects; index++) kept.push({ index });
// Whoever makes a generator and takes its first step himself makes it with its prototype. These are handed on as they are made.
const first = [count(), count()];
const ask = ways[process.argv[3]];
const answer = new Uint8Array(1);
// No collection is under way from here on.
Bun.gc(true);
console.log("the heap is filled");
readSync(0, answer);
console.log(kept.length, ask(count()), first.map(it => it.next().value).join());
readSync(0, answer);
