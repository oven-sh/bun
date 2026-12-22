import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const seen = [];
const see = name => () => {
  seen.push(name + "=" + als.getStore());
};
const [C, L, P] = ["C", "L", "P"].map(name => callback => als.run(name, callback));
process.on("exit", () => console.log(seen.join(" ")));
const { port1, port2 } = C(() => new MessageChannel());
L(() => {
  port1.onmessage = () => {
    see("message")();
    port1.close();
  };
});
P(() => port2.postMessage(1));
