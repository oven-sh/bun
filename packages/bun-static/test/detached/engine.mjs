// The transfers that the engine makes only copy a buffer that an unfinished call of node:fs has, and detach any other.
import fs from "node:fs";
import { isMainThread, Worker } from "node:worker_threads";

async function main() {
  class Pooled extends Worker {}
  const workers = [];
  const start = (C, options) => workers[workers.push(new C(new URL(import.meta.url), options)) - 1];
  const [worker, { port1 }, path] = [start(Pooled), new MessageChannel(), `data-${process.pid}`];
  const TRANSFERS = {
    clone: buffer => new Uint8Array(structuredClone(buffer, { transfer: [buffer] })).fill(9),
    port: buffer => port1.postMessage({ buffer }, [buffer]),
    options: buffer => port1.postMessage(0, { transfer: [buffer] }),
    worker: buffer => worker.postMessage({ buffer }, [buffer]),
    unsent: buffer => worker.postMessage(0, [buffer]),
    subclass: buffer => start(Pooled, { workerData: { buffer }, transferList: [buffer] }),
    data: buffer => start(Worker, { workerData: { buffer }, transferList: [buffer] }),
    afterFailure(buffer) {
      try {
        structuredClone(main, { transfer: [buffer] });
      } catch {
        structuredClone(0, { transfer: [buffer] });
      }
    },
  };
  // The last size takes a thread.
  for (const size of [4096, 2 << 20])
    for (const [name, transfer] of Object.entries(TRANSFERS))
      for (const call of [fs.read, fs.write]) {
        fs.writeFileSync(path, Buffer.alloc(size, 2));
        const [fd, view] = [fs.openSync(path, "r+"), new Uint8Array(size).fill(1)];
        const detaches = () => view.buffer.detached || (transfer(view.buffer), view.buffer.detached);
        const end = new Promise(resolve => call(fd, view, 0, size, 0, resolve));
        console.log(size, name, detaches(), await end, view[size - 1], fs.readFileSync(path).at(-1), detaches());
        fs.closeSync(fd);
      }
  fs.rmSync(path);
  try {
    // The list is read up to its first hole, as it may have billions.
    port1.postMessage(0, Object.defineProperty([], 1, { get: () => console.log("read") }));
  } catch (error) {
    console.log(error.name);
  }
  port1.close();
  await Promise.all(workers.map(it => it.terminate()));
}
isMainThread ? main() : setInterval(() => {}, 1000);
