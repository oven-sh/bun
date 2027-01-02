// Wrappers are tied while there is only Bun's own code. The first collection after other code has come is a joint one.
import { fullGC } from "bun:jsc";
import { runInThisContext } from "node:vm";
import { isMarkedAsUntransferable, markAsUntransferable } from "node:worker_threads";

const marked = Array.from({ length: 100 }, () => ({}));
// The bridge does not see these calls.
const stream = new ReadableStream({ start: c => (marked.forEach(o => c.enqueue(o)), c.close()) });
await stream.pipeTo(new WritableStream({ write: markAsUntransferable }));
for (let n = 0; n < 3; n++) (await new Promise(resolve => setTimeout(resolve)), fullGC());
const take = runInThisContext("/* bun:jsc */ x => {}" + " ".repeat(process.argv.length));
for (let n = 0; n < 10000; n++) take(new Uint8Array(1));
console.log(marked.filter(o => isMarkedAsUntransferable(o)).length);
