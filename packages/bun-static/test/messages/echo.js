import { parentPort, workerData } from "node:worker_threads";

if (workerData) parentPort.postMessage(workerData);
parentPort.on("message", message => parentPort.postMessage(message, message?.moved));
