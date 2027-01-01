import { AsyncLocalStorage } from "node:async_hooks";
await null;
const als = new AsyncLocalStorage();
setImmediate(() => console.log("immediate", als.getStore()));
als.enterWith("body");
await new Promise(resolve => setTimeout(resolve, 20));
console.log("body", als.getStore());
