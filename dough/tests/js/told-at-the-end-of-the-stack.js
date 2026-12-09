// What a listener throws is reported where it has been thrown, which may be at the end of the stack.
const { Worker } = require("node:worker_threads");
const DOWN = `const target = new EventTarget(); target.addEventListener("x", () => target.dispatchEvent(new Event("x"))); target.dispatchEvent(new Event("x"));`;

function inWorker(text) {
  const counts = new Int32Array(new SharedArrayBuffer(16));
  const worker = new Worker(`const counts = require("node:worker_threads").workerData; process.on("exit", () => counts[0]++); ${text}`, { eval: true, workerData: counts });
  let errors = 0;
  worker.on("error", () => errors++);
  return new Promise(resolve => worker.on("exit", resolve)).then(code => console.log(code, errors, counts.join()));
}

process.on("uncaughtException", error => console.log("caught", error.name));
new Function(DOWN)();
(async () => {
  await inWorker(`setImmediate(() => { ${DOWN} counts[1]++; queueMicrotask(() => counts[2]++); setImmediate(() => counts[3]++); });`);
  await inWorker(`process.on("uncaughtException", () => counts[1]++); setImmediate(() => { ${DOWN} counts[2]++; setImmediate(() => counts[3]++); });`);
  await inWorker(`setImmediate(() => { reportError(new Error("x")); [1].forEach(i => counts[i]++); });`);
})();
