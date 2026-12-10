// bun threads.js
// Each way in which a string gets to another thread. The addon complains if that thread runs the finalizer.
const addon = require(process.env.ADDON);
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

const lend = () => addon.createExternalLatin1String(4096);
const isIntact = it => /^[a-z]{4096}$/.test(it);

if (isMainThread) {
  const kept = [];
  const worker = new Worker(__filename, {
    workerData: { text: lend() },
    argv: [lend()],
    env: { ...process.env, LENT: lend() },
  });
  worker.on("message", async ({ text, url, received }) => {
    kept.push(text, (await (await fetch(url)).blob()).name);
    console.log("in the worker", received);
    worker.postMessage(0);
  });
  worker.on("error", error => kept.push(error.message, error.code));
  worker.on("exit", async () => {
    for (let i = 0; i < 50 && addon.countBlocksOnLoan() > 0; i++) {
      Bun.gc(true);
      await new Promise(resolve => setImmediate(resolve));
    }
    console.log("in the parent", kept.map(isIntact).join(), addon.countBlocksOnLoan() < 3);
  });
} else {
  const received = [workerData.text, process.argv.at(-1), process.env.LENT].map(isIntact).join();
  parentPort.postMessage({ text: lend(), url: URL.createObjectURL(new File([], lend())), received });
  parentPort.once("message", () => {
    throw Object.assign(new Error(lend()), { code: lend() });
  });
}
