import { test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => { while (count-- > 0) await new Promise(done => setImmediate(done)); };
test("t", async () => {
  const called = Promise.withResolvers(), gate = Promise.withResolvers();
  let calls = 0;
  const requires = require("./requires.cjs");
  vi.doMock("./w.mjs", (original) => {
    console.log("factory");
    called.resolve();
    if (calls++) return { v: "second mock" };
    return gate.promise;
  });
  const first = import("./w.mjs").catch(() => {});
  await called.promise;
  try { requires(); console.log("loaded"); } catch (error) { console.log(error.code ?? error.message); }
  gate.reject(new Error("failed"));
  await first;
  await spinEventLoop();
  console.log("again");
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
});
