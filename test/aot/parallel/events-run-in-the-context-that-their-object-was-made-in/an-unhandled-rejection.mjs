import { AsyncLocalStorage } from "node:async_hooks";
const als = new AsyncLocalStorage();
const seen = [];
const see = name => () => {
  seen.push(name + "=" + als.getStore());
};
const [C, L, P] = ["C", "L", "P"].map(name => callback => als.run(name, callback));
process.on("exit", () => console.log(seen.join(" ")));
L(() =>
  process.on("unhandledRejection", reason => {
    see(reason)();
    als.enterWith("entered");
  }),
);
Promise.reject("first");
P(() => Promise.reject("second"));
C(async () => {
  await 1;
  als.enterWith("later");
  throw "third";
});
