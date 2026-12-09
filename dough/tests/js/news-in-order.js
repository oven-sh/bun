// What a worker has sent, by whatever way, arrives before its failure and its end.
const { Worker, MessageChannel, BroadcastChannel } = require("node:worker_threads");

function run(last, isBusy) {
  const seen = [];
  const { port1, port2 } = new MessageChannel();
  const channel = new BroadcastChannel("news");
  const done = new Int32Array(new SharedArrayBuffer(8));
  port1.on("message", () => seen.push("message"));
  port1.on("close", () => seen.push("close"));
  channel.onmessage = () => seen.push("message");
  const worker = new Worker(
    `const { workerData: { port, done }, parentPort } = require("node:worker_threads");
     const channel = new BroadcastChannel("news");
     Atomics.wait(done, 1, 0);
     process.on("exit", () => (Atomics.store(done, 0, 1), Atomics.notify(done, 0)));
     for (let i = 0; i < 3; i++) port.postMessage(i), parentPort.postMessage(i), channel.postMessage(i), postMessage(i);
     channel.close();
     ${last}`,
    { eval: true, workerData: { port: port2, done }, transferList: [port2] },
  );
  const wait = () => (Atomics.wait(done, 0, 0, 5000), Atomics.wait(done, 0, 1, 50));
  Atomics.store(done, 1, 1);
  Atomics.notify(done, 1);
  worker.on("online", () => isBusy === "online" && wait());
  worker.on("message", () => seen.push(worker.threadId > 0 ? "message" : "late"));
  worker.on("error", () => seen.push("error"));
  if (isBusy === "at once") wait();
  return new Promise(resolve => worker.on("exit", resolve)).then(code => {
    channel.close();
    console.log(JSON.stringify(last), isBusy, seen.lastIndexOf("message") + 1, seen.slice(12).join(), code);
  });
}

(async () => {
  for (const last of ["", "throw 1", "process.exit(3)"]) for (const isBusy of ["never", "at once", "online"]) await run(last, isBusy);
})();
