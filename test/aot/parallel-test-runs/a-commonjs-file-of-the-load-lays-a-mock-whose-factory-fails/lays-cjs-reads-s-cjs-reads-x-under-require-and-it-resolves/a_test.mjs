import { test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => { while (count-- > 0) await new Promise(done => setImmediate(done)); };
test("t", async () => {
  vi.doMock("./x.mjs", () => (console.log("other factory"), { v: "other mock" }));
  try { require("./root.mjs"); console.log("loaded"); } catch (error) { console.log(error.code ?? error.message); }
  await spinEventLoop();
  console.log("again");
  try { require("./root.mjs"); console.log("loaded"); } catch (error) { console.log(error.code ?? error.message); }
  await spinEventLoop();
  console.log("last");
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
});
