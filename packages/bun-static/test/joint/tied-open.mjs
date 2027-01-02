// As tied.mjs, with what makes a program open.
import { spyOn } from "bun:test";
import { aborted } from "node:util";
import { isMarkedAsUntransferable, markAsUntransferable } from "node:worker_threads";
import { collect } from "./collect.mjs";

const spied = Array.from({ length: 3 }, () => ({ f: () => 1 }));
const spies = spied.map(o => spyOn(o, "f").mockReturnValue(2));
const marked = [{}, [], new ArrayBuffer(8), new Uint8Array(8)];
// The bridge does not see these calls.
const stream = new ReadableStream({ start: c => (marked.forEach(o => c.enqueue(o)), c.close()) });
await stream.pipeTo(new WritableStream({ write: markAsUntransferable }));
const [controller, resource] = [new AbortController(), {}];
aborted(controller.signal, resource).then(() => console.log("aborted"));
process.on("unhandledRejection", () => console.log("unhandled"));
process.on("rejectionHandled", promise => console.log("handled", rejected.indexOf(promise)));
const rejected = Array.from({ length: 5 }, () => Promise.reject(1));
// The engine reports those that it has seen.
for (const promise of rejected) Bun.deepEquals(promise, new HTMLRewriter());
await collect();
for (const spy of spies) spy.mockRestore();
console.log("weak handle", spied.map(({ f }) => f()).join());
console.log("private name", marked.map(o => isMarkedAsUntransferable(o)).join());
controller.abort();
await collect();
for (const promise of rejected) promise.catch(() => {});
await collect();
console.log(resource);
