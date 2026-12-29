// bun worker-end.js <how the worker ends>
// A worker ends with 20 lent strings in use. Prints how many blocks are on loan then, and how many finalizers got a
// null environment. Node prints the same.
const addon = require(process.env.ADDON);
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

if (isMainThread) {
  const worker = new Worker(__filename, { workerData: process.argv[2] });
  worker.on("message", () => worker.terminate());
  worker.on("error", error => {
    if (error.message !== "nobody catches this") throw error;
  });
  worker.on("exit", () => {
    const withoutEnvironment = addon.countTextsReturnedWithoutEnvironment();
    console.log(JSON.stringify({ onLoan: addon.countBlocksOnLoan(), withoutEnvironment }));
  });
} else {
  const holders = [
    lent => lent,
    lent => lent + lent,
    lent => lent.slice(1),
    lent => new Map([[lent, 0]]),
    lent => new Headers({ name: lent }),
  ];
  globalThis.inUse = [addon.createExternalStringWithoutFinalizer()];
  for (const hold of holders)
    for (const lend of [addon.createExternalLatin1String, addon.createExternalUTF16String])
      for (const length of [64, 4096]) inUse.push(hold(lend(length)));

  if (workerData === "calls process.exit") process.exit();
  if (workerData === "calls process.exit with work on the thread pool") {
    for (let i = 0; i < 4; i++) addon.queueWork(40);
    process.exit();
  }
  if (workerData === "throws") throw new Error("nobody catches this");
  if (workerData === "is terminated") {
    parentPort.on("message", () => {});
    parentPort.postMessage("lent");
  }
}
