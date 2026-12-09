// bun transfers.js
// The finalizer of an external buffer belongs to the thread that has made it, so what another thread can get is a copy.
const { Worker, isMainThread, parentPort } = require("worker_threads");
const addon = require(process.env.ADDON);

function send(port) {
  const buffers = [addon.createExternalArrayBuffer(4096), addon.createExternalBuffer(4096).buffer].map(it =>
    it.transfer(),
  );
  const expected = buffers.map(it => Buffer.from(it).toString("hex"));
  port.postMessage({ buffers, expected }, buffers);
  return buffers.map(it => it.byteLength);
}

if (isMainThread) {
  const worker = new Worker(__filename);
  const left = send(worker);
  worker.once("message", ({ buffers, expected }) =>
    worker.once("exit", () => {
      const intact = buffers.map((it, i) => Buffer.from(it).toString("hex") === expected[i]);
      console.log(JSON.stringify({ left, intact, blocksOnLoan: addon.countBlocksOnLoan() }));
    }),
  );
} else {
  parentPort.once("message", ({ buffers }) => {
    // A finalizer reports a block that was written to.
    buffers.forEach(it => new Uint8Array(it).fill(0));
    send(parentPort);
  });
}
