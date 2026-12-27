import { isMainThread, parentPort, Worker } from "node:worker_threads";
import.meta.require("./plain.cjs");
await import("./plain.cjs");
if (isMainThread) {
  const worker = new Worker(new URL(import.meta.url));
  worker.on("message", runs => console.log("worker", runs));
  await new Promise(done => worker.on("exit", done));
  console.log("main", globalThis.runs);
} else {
  parentPort.postMessage(globalThis.runs);
}
