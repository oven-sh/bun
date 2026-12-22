import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const seen = [];
const see = name => () => {
  seen.push(name + "=" + als.getStore());
};
const [C, L, P] = ["C", "L", "P"].map(name => callback => als.run(name, callback));
const keepAlive = () => {
  const timer = setInterval(() => {}, 1000);
  return () => clearInterval(timer);
};
process.on("exit", () => console.log(seen.join(" ")));
const done = keepAlive();
const observer = C(
  () =>
    new PerformanceObserver(() => {
      see("entries")();
      observer.disconnect();
      done();
    }),
);
L(() => observer.observe({ entryTypes: ["mark"] }));
P(() => performance.mark("a"));
C(() => performance.mark("b"));
