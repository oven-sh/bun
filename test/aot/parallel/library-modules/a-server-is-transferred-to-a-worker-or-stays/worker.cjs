const { Server } = require("node:net");
const { parentPort, workerData } = require("node:worker_threads");

parentPort.postMessage(workerData instanceof Server);
workerData.close?.();
