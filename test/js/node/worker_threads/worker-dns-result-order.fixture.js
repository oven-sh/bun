// Started with --dns-result-order=ipv4first, by Node.js and by Bun: both print the same rows.
const dns = require("node:dns");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");

// What the Worker posts. A Worker that posts nothing is a row too: how it ended.
function inWorker(steps, options) {
  return new Promise(resolve => {
    try {
      const worker = new Worker(__filename, { ...options, workerData: steps });
      worker.on("message", resolve);
      worker.on("error", error => resolve(`error: ${error.message}`));
      worker.on("exit", exitCode => resolve(`exit ${exitCode}`));
    } catch (error) {
      resolve(`threw: ${error.message}`);
    }
  });
}

async function main() {
  const row = (name, order) => console.log(`${name}: ${order}`);
  row("main thread", dns.getDefaultResultOrder());
  row("Worker without execArgv", await inWorker({}));
  row("Worker with an empty execArgv", await inWorker({}, { execArgv: [] }));
  row("Worker with an env of its own", await inWorker({}, { env: { FOO: "1" } }));
  row("Worker with an env of its own and an empty execArgv", await inWorker({}, { env: { FOO: "1" }, execArgv: [] }));
  row("Worker that calls setDefaultResultOrder('ipv6first')", await inWorker({ set: "ipv6first" }));
  row("main thread after that Worker", dns.getDefaultResultOrder());
  row("Worker without execArgv of such a Worker", await inWorker({ set: "ipv6first", asksItsOwnWorker: true }));
  dns.setDefaultResultOrder("ipv6first");
  row("main thread after its own setDefaultResultOrder('ipv6first')", dns.getDefaultResultOrder());
  row("Worker without execArgv that is created after it", await inWorker({}));
}

async function worker({ set, asksItsOwnWorker }) {
  if (set) dns.setDefaultResultOrder(set);
  parentPort.postMessage(asksItsOwnWorker ? await inWorker({}) : dns.getDefaultResultOrder());
}

if (isMainThread) main();
else worker(workerData);
