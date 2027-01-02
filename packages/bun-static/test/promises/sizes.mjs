// Prints the bytes that it takes to keep one of a kind, with its place in a list.
import { readFileSync } from "node:fs";

const peak = () => /VmHWM:\s+(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] * 1024;
const kept = [];
function pending() {
  const promise = new Promise(() => {});
  return (kept.push(promise), promise);
}
const gate = pending();
const same = x => x;
async function wait(promise) {
  await promise;
  await promise;
  await promise;
  await promise;
  await promise;
  await promise;
}
class Failure extends Error {}
function deep(n) {
  return n ? [deep(n - 1)][0] : new Failure("failed");
}
const KINDS = {
  pending,
  then: () => pending().then(same),
  catch: () => pending().catch(same),
  shared: () => gate.then(same),
  await: () => wait(pending()),
  all: pending,
  race: () => Promise.race([pending(), gate]),
  error: () => kept.push(new Error("failed")),
  deepError: () => kept.push(deep(30)),
};

const [name, count, before] = [process.argv[2], 2e6, peak()];
for (let n = 0; n < count; n++) KINDS[name]();
if (name === "all") Promise.all(kept);
console.log(Math.round((peak() - before) / count));
if (process.argv[3]) for (const x of kept) console.log(x.stack, await x);
