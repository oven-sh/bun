import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const seen = [];
const see = name => () => {
  seen.push(name + "=" + als.getStore());
};
const [C, L, P] = ["C", "L", "P"].map(name => callback => als.run(name, callback));
process.on("exit", () => console.log(seen.join(" ")));
const a = C(() => new BroadcastChannel("channel")),
  b = new BroadcastChannel("channel");
L(() => {
  a.onmessage = () => {
    see("message")();
    a.close();
    b.close();
  };
});
P(() => b.postMessage(1));
