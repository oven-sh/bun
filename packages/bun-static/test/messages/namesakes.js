// What only looks like a serializer gets the object itself.
import cluster from "node:cluster";
import { once } from "node:events";
import v8 from "node:v8";
import { Worker } from "node:worker_threads";

console.log(new cluster.Worker({ process: { on() {} } }).state);

const message = { rows: [{ id: 1 }] };
const start = () => new Worker(new URL("./echo.js", import.meta.url));
const { postMessage } = Worker.prototype;
Worker.prototype.postMessage = Bun.peek;
const worker = start();
console.log(worker.postMessage(message) === message);
Worker.prototype.postMessage = postMessage;

v8.serialize = Bun.peek;
console.log(process.getBuiltinModule("v8").serialize(message) === message);

delete globalThis.MessagePort;
worker.postMessage(message);
console.log(await once(worker, "message"));
await worker.terminate();
