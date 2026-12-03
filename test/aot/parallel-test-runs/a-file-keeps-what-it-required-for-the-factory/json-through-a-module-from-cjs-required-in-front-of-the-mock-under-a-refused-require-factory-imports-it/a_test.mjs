import { test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => {
  while (count-- > 0) await new Promise(done => setImmediate(done));
};
test("t", async () => {
  vi.doMock(
    "./w.json",
    async () => ((globalThis.ofFactory = (await import("./helper.cjs")).default), { v: "mock of " + ofFactory.get() }),
  );
  try {
    require("./root.mjs");
    console.log("loaded");
  } catch (error) {
    console.log(error.code ?? error.message);
  }
  while (!globalThis.ofFactory) await spinEventLoop(1);
  await spinEventLoop();
  console.log((await import("./root.mjs")).helper?.get(), (await import("./helper.cjs")).default.get());
});
