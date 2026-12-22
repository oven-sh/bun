import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const note = name => () => console.log(name, als.getStore());
process.on("uncaughtException", note("uncaught"));
setImmediate(() => {
  als.enterWith("first");
  throw new Error("thrown");
});
setImmediate(note("second"));
