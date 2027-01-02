import { once } from "node:events";
import { serialize } from "node:v8";
import { markAsUncloneable, SHARE_ENV, Worker } from "node:worker_threads";

const log = (...values) => console.log(JSON.stringify(values));
function attempt(f) {
  try {
    return (f(), "done");
  } catch (error) {
    return error.name;
  }
}
const CASES = {
  async heirOfSharedEnvironment() {
    await once(new Worker("", { eval: true, env: SHARE_ENV }), "exit");
    const heir = Object.create(process.env);
    heir.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    heir.PATH = "/heir";
    log(Object.keys(heir), process.env.NODE_TLS_REJECT_UNAUTHORIZED, process.env.PATH === "/heir");
  },
  uncloneable() {
    const marked = { a: 1 };
    markAsUncloneable(marked);
    Bun.gc(true);
    for (const value of [marked, [{ marked }]])
      for (const clone of [structuredClone, serialize, workerData => new Worker("", { eval: true, workerData })])
        log(attempt(() => clone(value)));
  },
  prototypeOfSubclass: () => log(structuredClone(class extends Response {}.prototype)),
  iterableTransferList() {
    const worker = new Worker("", { eval: true });
    const { port1 } = new MessageChannel();
    for (const post of [
      buffer => port1.postMessage(buffer, [buffer].values()),
      buffer => port1.postMessage(buffer, { transfer: new Set([buffer]) }),
      buffer => worker.postMessage(buffer, new Set([buffer])),
      buffer => structuredClone(buffer, { transfer: [buffer].values() }),
    ]) {
      const buffer = new ArrayBuffer(8);
      log(
        attempt(() => post(buffer)),
        buffer.byteLength,
      );
    }
    port1.close();
  },
  transferToSubclass() {
    for (const Base of [Worker, globalThis.Worker]) {
      const [buffer, other] = [new ArrayBuffer(8), new ArrayBuffer(8)];
      const options = { workerData: buffer, transferList: [buffer] };
      new (class extends Base {})(new URL("data:text/javascript,0"), options).postMessage(other, [other]);
      log(buffer.byteLength, other.byteLength);
    }
  },
};
process.argv[2] ? CASES[process.argv[2]]() : console.log(Object.keys(CASES).join());
