import { Worker } from "node:worker_threads";
import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const seen = [];
const see = name => () => {
  seen.push(name + "=" + als.getStore());
};
const [C, L, P] = ["C", "L", "P"].map(name => callback => als.run(name, callback));
process.on("exit", () => console.log(seen.join(" ")));
const worker = C(
  () =>
    new Worker("require('node:worker_threads').parentPort.once('message', function (it) { this.postMessage(it) })", {
      eval: true,
    }),
);
L(() => worker.on("online", see("online")).on("message", see("message")).on("exit", see("exit")));
P(() => worker.postMessage(1));
