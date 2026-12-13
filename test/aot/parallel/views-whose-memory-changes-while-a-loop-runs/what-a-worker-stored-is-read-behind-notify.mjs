// Atomics.notify and Atomics.wait order the accesses around them, so the read behind the second notify finds what the worker stored
import { Worker, isMainThread, workerData } from "node:worker_threads";
const data = new Int32Array(new SharedArrayBuffer(4)),
  flags = new Int32Array(new SharedArrayBuffer(8));
function meet() {
  while (Atomics.notify(flags, 0) === 0);
  while (Atomics.notify(flags, 1) === 0);
}
function ask(turns) {
  let answered = 0;
  for (let turn = 0; turn < turns; turn++) {
    data[0] = 1;
    meet();
    if (data[0] === 2) answered++;
  }
  return answered;
}
if (isMainThread) {
  const worker = new Worker(new URL(import.meta.url), { workerData: [data, flags] });
  worker.on("online", () => console.log("answered", ask(20)));
} else {
  const [data, flags] = workerData;
  for (let turn = 0; turn < 20; turn++) {
    Atomics.wait(flags, 0, 0);
    data[0] = 2;
    Atomics.wait(flags, 1, 0);
  }
}
