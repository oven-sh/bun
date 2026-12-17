// What a worker is sent waits for the listener that it adds to parentPort, though the global object has a listener all along.
import { Worker } from "node:worker_threads";

const worker = new Worker(new URL("./worker.mjs", import.meta.url));
let left = 2;
worker.on("message", message => {
  if (message === "ready") return worker.postMessage("second");
  console.log(message);
  if (--left === 0) worker.terminate();
});
worker.postMessage("first");
