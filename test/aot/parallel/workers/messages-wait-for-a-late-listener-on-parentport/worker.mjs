import { parentPort } from "node:worker_threads";

self.onmessage = event => postMessage("the global object got " + event.data);

setImmediate(() => {
  postMessage("ready");
  setTimeout(() => parentPort.on("message", data => parentPort.postMessage("parentPort got " + data)), 20);
});
