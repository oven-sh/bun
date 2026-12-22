// A context that a job enters is that job's: what runs next does not see it.
import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
process.on("uncaughtException", e => console.log(e.message, String(als.getStore())));
setTimeout(() => {
  (async () => {
    await 0;
    new Bun.ModuleGraph();
    als.enterWith("in");
  })();
  queueMicrotask(() => {});
  queueMicrotask(() => {
    throw new Error("x");
  });
}, 1);
