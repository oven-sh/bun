import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const note = name => () => console.log(name, als.getStore());
process.on("beforeExit", note("beforeExit"));
setImmediate(note("immediate"));
setTimeout(note("timer"), 5);
als.enterWith("body");
