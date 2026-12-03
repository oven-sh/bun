import { test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => { while (count-- > 0) await new Promise(done => setImmediate(done)); };
test("t", async () => {
  const called = Promise.withResolvers(), gate = Promise.withResolvers();
  globalThis.begun = Promise.withResolvers();
  const imports = require("./imports.cjs");
  vi.doMock("./x.mjs", () => (console.log("other factory"), { v: "other mock" }));
  vi.doMock("./w.mjs", (original) => {
    console.log("factory");
    called.resolve();
    return gate.promise;
  });
  const first = import("./w.mjs").catch(() => {});
  await called.promise;
  const underWay = imports().then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
  await begun.promise;
  await spinEventLoop();
  gate.reject(new Error("failed"));
  await underWay;
  await first;
  await spinEventLoop();
  console.log("again");
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
});
