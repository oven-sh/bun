// What holds a message sees the program's changes to it, and options are read before it is.
import { once } from "node:events";
import { receiveMessageOnPort, Worker } from "node:worker_threads";

const { port1, port2 } = new MessageChannel();
const worker = new Worker(
  `const { parentPort, workerData } = require("node:worker_threads");
  parentPort.on("message", m => (workerData.postMessage(m), parentPort.postMessage(m)));`,
  { eval: true, workerData: port2, transferList: [port2] },
);
const change = m => ((m.n = 2), delete m.gone);
worker.postMessage({ n: 1, gone: 1 });
const list = await once(worker, "message");
const entry = receiveMessageOnPort(port1);
(change(list[0]), change(entry.message));
console.log(structuredClone(list), structuredClone(entry));

worker.postMessage(entry, {
  get transfer() {
    return (entry.message.n++, []);
  },
});
console.log(await once(worker, "message"));
const event = await new Promise(resolve => (port1.onmessage = resolve));
change(event.data.message);
console.log(Bun.inspect(event), event.data === event.data);

const large = new Uint8Array(1 << 20).fill(7);
worker.postMessage({ large, part: large.subarray(1, 3) }, [large.buffer]);
const [back] = await once(worker, "message");
back.part[0] = 9;
console.log(large.length, back.large[1], back.large.buffer === back.part.buffer);
port1.close();
await worker.terminate();
