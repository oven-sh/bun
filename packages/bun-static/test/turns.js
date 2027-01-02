// Random nests of jobs, ticks, immediates and timeouts. Some are static code's and some the engine's, which starts in the middle of the first nest that needs it.
// Takes the first and the last number of a nest, and prints the order in which each has run.

import { AsyncLocalStorage } from "node:async_hooks";
import { runInThisContext } from "node:vm";

const [first, last] = process.argv.slice(2).map(Number);
const storage = new AsyncLocalStorage();
let seed, log, left, count, immediates;
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 12) % n;

const OWN = {
  job: f => queueMicrotask(f),
  then: f => void Promise.resolve().then(f),
  await: async f => (await 0, f()),
  tick: f => process.nextTick(f),
  immediate: f => setImmediate(f),
  timeout: f => void setTimeout(f),
  clear: immediate => clearImmediate(immediate),
  unref: immediate => void immediate.unref(),
  look: immediate => immediate.hasRef(),
};
let theirs;
function call(name, x) {
  if (below(4)) return OWN[name](x);
  const members = Object.entries(OWN).map(([name, f]) => `${name}: ${f}`);
  return (theirs ??= runInThisContext(`({ ${members} })`))[name](x);
}

function finish(n) {
  if (--left) return;
  setImmediate(() => (console.log(n, log.join(" ")), n < last ? start(n + 1) : clearInterval(hold)));
}
function nest(depth, n) {
  for (let width = depth && 1 + below(3); width > 0; width--) {
    const [id, name] = [++count, ["job", "then", "await", "tick", "immediate", "timeout"][below(n % 4 ? 5 : 6)]];
    function run() {
      (log.push(`${name}${id}/${storage.getStore()}`), immediates.delete(id));
      (nest(depth - 1, n), finish(n));
    }
    const made = (left++, below(4) ? call(name, run) : storage.run(id, call, name, run));
    if (name === "immediate") immediates.set(id, made);
    // So it is due when the loop next looks.
    if (name === "timeout") for (const end = performance.now() + 2.1; performance.now() < end;);
  }
  for (const [id, immediate] of immediates) {
    const name = ["clear", "unref", "look"][below(40)];
    if (name) log.push(`${name}${id}:${call(name, immediate)}`);
    if (name === "clear") (immediates.delete(id), left--);
  }
}
function start(n) {
  [seed, log, left, count, immediates] = [Math.imul(n, 0x9e3779b1), [], 1, 0, new Map()];
  (storage.run(0, nest, 4, n), finish(n));
}
const hold = setInterval(() => {}, 1e6);
process.nextTick(() => queueMicrotask(() => setImmediate(start, first)));
