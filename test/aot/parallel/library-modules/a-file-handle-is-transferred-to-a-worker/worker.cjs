const { parentPort, workerData } = require("node:worker_threads");

(async () => {
  const { bytesRead } = await workerData.read(Buffer.alloc(2), 0, 2, 0);
  await workerData.close();
  parentPort.postMessage([workerData.constructor.name, bytesRead, workerData.fd].join());
})();
