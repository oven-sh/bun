// Built-ins that change a message while it is written or read.
import { Worker, isMainThread, receiveMessageOnPort } from "node:worker_threads";

if (isMainThread) {
  new Worker(new URL(import.meta.url));
  const { port1, port2 } = new MessageChannel();
  const item = n => ({ kind: "item", n });
  const message = [new Set([item(0)]), Array.from({ length: 2000 }, (_, n) => item(n))];
  const { add, forEach } = Set.prototype;
  Set.prototype.add = function (x) {
    if (x?.kind === "item") for (let n = 0; n < 12; n++) Object.defineProperty(x, "id" + n, { value: n });
    return add.call(this, x);
  };
  const side = new MessageChannel().port1;
  Set.prototype.forEach = function (f) {
    (side.postMessage(new SharedArrayBuffer(1e5)), Bun.gc(true));
    return forEach.call(this, f);
  };
  const cells = new Int32Array(new SharedArrayBuffer(4)).fill(5);
  port1.postMessage([cells, ...message]);
  const [same, , list] = receiveMessageOnPort(port2).message;
  console.log(
    same,
    list.every((o, n) => o.n === n && Reflect.ownKeys(o).length === 2),
  );
}
