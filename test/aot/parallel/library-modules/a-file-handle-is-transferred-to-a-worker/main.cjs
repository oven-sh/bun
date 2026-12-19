const { open } = require("node:fs/promises");
const { Worker } = require("node:worker_threads");
const { join } = require("node:path");

(async () => {
  const handle = await open(process.execPath);
  const worker = new Worker(join(__dirname, "worker.cjs"), { workerData: handle, transferList: [handle] });
  console.log("here", handle.fd);
  worker.on("message", message => console.log("there", message));
})();
