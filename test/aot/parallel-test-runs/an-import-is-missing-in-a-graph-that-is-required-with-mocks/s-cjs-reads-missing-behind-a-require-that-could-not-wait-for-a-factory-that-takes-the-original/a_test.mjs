import { test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => { while (count-- > 0) await new Promise(done => setImmediate(done)); };
test("t", async () => {
  vi.doMock("./w.mjs", (original) => (console.log("factory"), new Promise(() => {})));
  try { require("./reads.mjs"); console.log("loaded"); } catch (error) { console.log(error.code ?? error.message); }
  await spinEventLoop();
  try { require("./root.mjs"); console.log("loaded"); } catch (error) { console.log(error.code ?? error.message); }
  await spinEventLoop();
  try { require("./root.mjs"); console.log("loaded"); } catch (error) { console.log(error.code ?? error.message); }
});
