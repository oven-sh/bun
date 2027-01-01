import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const note = name => () => console.log(name, als.getStore());
setTimeout(note("timer"), 0);
als.enterWith("body");
await new Promise(resolve => setTimeout(resolve, 20));
console.log("body", als.getStore());
