import { mock, test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => { while (count-- > 0) await new Promise(done => setImmediate(done)); };
test("t", async () => {
  const called = Promise.withResolvers();
  mock.module("./w.mjs", () => (called.resolve(), { v: "first mock" }));
  await import("./fails.mjs").catch(error => console.log(error.code));
  await called.promise;
  await spinEventLoop();
  vi.resetModules();
  mock.module("./w.mjs", original => (console.log("factory"), { v: "mock" }));
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
});
