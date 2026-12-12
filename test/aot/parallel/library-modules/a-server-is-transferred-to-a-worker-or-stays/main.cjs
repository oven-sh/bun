const { createServer } = require("node:net");
const { Worker } = require("node:worker_threads");
const { join } = require("node:path");

const server = createServer().listen(0, "127.0.0.1", () => {
  try {
    const worker = new Worker(join(__dirname, "worker.cjs"), { workerData: server, transferList: [server] });
    worker.on("message", isServer => console.log("one thread has the server", isServer));
  } catch {
    console.log("one thread has the server", server.listening);
    server.close();
  }
});
