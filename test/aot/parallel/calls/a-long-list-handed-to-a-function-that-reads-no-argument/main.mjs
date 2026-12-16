// Reflect.apply, apply and a spread hand a long list to a function that reads none of it. No list is copied, and a list that the stack would not hold is refused as if it had been: on the main thread and on a Worker's smaller stack.
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { run } from "./cases.mjs";
if (isMainThread) {
  await run((...parts) => console.log("main", ...parts));
  const worker = new Worker(new URL(import.meta.url));
  worker.on("message", line => console.log(line));
  worker.on("error", error => console.log("error", error.message));
  await new Promise(done => worker.on("exit", done));
} else await run((...parts) => parentPort.postMessage(["worker", ...parts].join(" ")));
