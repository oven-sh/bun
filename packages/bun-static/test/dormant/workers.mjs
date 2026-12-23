// Each worker has a heap of its own that sleeps, and is stopped by the same signal that wakes a page.
import assert from "node:assert";
import { once } from "node:events";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { asleep, check, sleep } from "./resting.mjs";

/** What a worker does until it is stopped. */
const CASES = {
  idle() {},
  reads() {
    for (;;) check();
  },
  waits: cells => Atomics.wait(cells, 2, 0),
  startsEngine: () => (new Bun.Transpiler(), CASES.reads()),
  exits: () => process.exit(7),
  sends: (_, rows) => parentPort.postMessage(rows),
};

async function inWorker([name, cells]) {
  const rows = await sleep();
  parentPort.postMessage("asleep");
  Atomics.wait(cells, 0, 0);
  assert(cells.at(-1) === 5 && asleep() > 10);
  cells[1] = 6;
  parentPort.on("message", () => CASES[name](cells, rows)).postMessage("notified");
}

async function inMain(name, hasSlept) {
  const cells = new Int32Array(new SharedArrayBuffer(name.length % 2 ? 16 : 1 << 20));
  const worker = new Worker(new URL(import.meta.url), { workerData: [name, cells] });
  await Promise.all([once(worker, "message"), hasSlept]);
  cells[cells.length - 1] = 5;
  (Atomics.store(cells, 0, 1), Atomics.notify(cells, 0));
  await once(worker, "message");
  assert(cells[1] === 6);
  worker.postMessage("go");
  if (name === "exits") return assert((await once(worker, "exit"))[0] === 7);
  if (name === "sends") check((await once(worker, "message"))[0]);
  await Bun.sleep(name === "startsEngine" ? 500 : 10);
  assert((await worker.terminate()) === 1);
}

if (isMainThread) {
  const hasSlept = sleep();
  await Promise.all(Object.keys(CASES).map(name => inMain(name, hasSlept)));
  (check(), console.log("done"));
} else inWorker(workerData);
