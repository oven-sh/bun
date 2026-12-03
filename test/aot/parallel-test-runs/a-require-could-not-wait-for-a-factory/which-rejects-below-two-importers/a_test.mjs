import { test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => { while (count-- > 0) await new Promise(done => setImmediate(done)); };
test("t", async () => {
  const gate = Promise.withResolvers();
  vi.doMock("./w.mjs", () => (console.log("factory"), gate.promise));
  for (let time = 0; time < 2; time++) try { require("./root.mjs"); } catch (error) { console.log(error.code); }
  gate.reject(new Error("rejected"));
  await spinEventLoop();
});
