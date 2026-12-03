import { test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => { while (count-- > 0) await new Promise(done => setImmediate(done)); };
test("t", async () => {
  vi.doMock("./w.mjs", async () => ({ v: "mock" }));
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? /declare/.test(error.message)));
  await spinEventLoop();
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? /declare/.test(error.message)));
});
