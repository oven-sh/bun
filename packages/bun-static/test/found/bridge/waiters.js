// What waits in a SharedArrayBuffer outlasts the engine's wrappers of it.
const { Worker } = require("node:worker_threads");
const [own, shared] = [0, 1].map(() => new Int32Array(new SharedArrayBuffer(64)));
const pause = () => new Promise(resolve => setTimeout(resolve, 5));
async function collect() {
  for (let n = 0; n < 4; n++) (await pause(), Bun.gc(true));
}
async function main() {
  for (const at of [0, 15]) {
    await pause().then(() => void Atomics.waitAsync(own, at, 0).value.then(console.log));
    await collect();
    console.log(Atomics.notify(own, at));
  }

  const code = `const { workerData, parentPort } = require("node:worker_threads");
    parentPort.postMessage(0), parentPort.postMessage(Atomics.wait(workerData, 1, 0, 20000));`;
  const worker = new Worker(code, { eval: true, workerData: shared });
  const message = () => new Promise(resolve => worker.once("message", resolve));
  await message();
  for (let n = 0; n < 2; n++) (await collect(), await pause().then(() => Atomics.notify(shared, 0)));
  await collect();
  const timer = setInterval(() => Atomics.notify(shared, 1), 5);
  console.log(await message());
  clearInterval(timer);

  // One that is left waiting does not keep the others.
  Atomics.waitAsync(own, 0, 0);
  const before = process.memoryUsage.rss();
  for (let n = 0; n < 256; n++) {
    Atomics.notify(new Int32Array(new SharedArrayBuffer(4 << 20)).fill(n), 0);
    if (n % 16 === 0) (await pause(), Bun.gc(true));
  }
  console.log(process.memoryUsage.rss() - before < 768 << 20, Atomics.notify(own, 0));
}
main();
