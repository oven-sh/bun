import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const { port1, port2 } = new MessageChannel();
const seen = {};
const timer = setInterval(() => {}, 1000);
const keep = name => () => {
  seen[name] = String(als.getStore());
  if (Object.keys(seen).length < 3) return;
  console.log(seen.message, seen.mark, seen.rejection);
  clearInterval(timer);
};
port1.onmessage = () => {
  port1.close();
  keep("message")();
};
port2.postMessage(1);
new PerformanceObserver(keep("mark")).observe({ entryTypes: ["mark"] });
performance.mark("mark");
process.once("unhandledRejection", keep("rejection"));
Promise.reject(new Error("rejected"));
als.enterWith("body");
