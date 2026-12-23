import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

// Each thread has its own, although the build makes it.
const state = { count: 0, list: [1, 2, 3].map(n => n * n) };
state.list.push(++state.count);

if (isMainThread)
  new Worker(new URL(import.meta.url), { workerData: state }).on("message", x => console.log(x, import.meta.main));
else parentPort.postMessage([state, workerData, import.meta.main]);
