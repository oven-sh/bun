// A message, and the end of a port, are told after what was sent before them by other ways, also if all that happens while the thread looks for news.
const { Worker, MessageChannel } = require("node:worker_threads");
const ROUNDS = 200, made = count => Array.from({ length: count }, () => new MessageChannel());
const first = made(ROUNDS), idle = made(3000), last = made(ROUNDS), go = new Int32Array(new SharedArrayBuffer(8));
let heard = 0, early = 0;
function next(round) {
  Atomics.store(go, 0, round);
  Atomics.notify(go, 0);
  while (Atomics.load(go, 1) < round);
}
for (const { port1 } of first) port1.on("message", () => heard++);
for (const { port1 } of idle) port1.on("message", () => {});
last.forEach(({ port1 }, i) => port1.on("message", () => {}).on(i & 1 ? "close" : "message", () => {
  if (heard <= i) early++;
  if (i + 1 < ROUNDS) return setImmediate(next, i + 2);
  console.log(early);
  process.exit();
}));
const ports = [...first, ...last].map(it => it.port2);
new Worker(
  `const { workerData: { ports, go }, parentPort } = require("node:worker_threads");
   for (let i = 0; i < ${ROUNDS}; i++) {
     Atomics.wait(go, 0, i);
     parentPort.postMessage(0);
     Atomics.store(go, 1, i + 1);
     for (const until = performance.now() + i / 2000; performance.now() < until; );
     ports[i].postMessage(0);
     ports[${ROUNDS} + i][i & 1 ? "close" : "postMessage"](0);
   }`,
  { eval: true, workerData: { ports, go }, transferList: ports },
).on("message", () => {});
next(1);
