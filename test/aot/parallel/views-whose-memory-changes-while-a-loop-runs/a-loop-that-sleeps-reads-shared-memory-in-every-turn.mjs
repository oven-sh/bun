// A read of a view stays in a loop whose turns call Bun.sleepSync
import { Worker, isMainThread, workerData } from "node:worker_threads";
const memory = isMainThread ? new SharedArrayBuffer(8) : workerData,
  view = new DataView(memory),
  words = new Int32Array(memory);
function wait(end) {
  while (view.getInt32(0, true) === 0) {
    if (Date.now() > end) return "gave up";
    Bun.sleepSync(1);
  }
  return "seen";
}
if (isMainThread) {
  new Worker(new URL(import.meta.url), { workerData: memory });
  console.log(wait(Date.now() + 20_000));
} else Atomics.store(words, 0, 1);
