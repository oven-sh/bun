import { test, vi } from "bun:test";
const spinEventLoop = async (count = 20) => {
  while (count-- > 0) await new Promise(done => setImmediate(done));
};
test("t", async () => {
  vi.doMock(
    "./w.cjs",
    async () => ((globalThis.ofFactory = (await import("./helper.cjs")).default), await spinEventLoop(), { v: "mock" }),
  );
  const { default: helper } = await import("./root.mjs");
  console.log((await helper.promise).v, helper === ofFactory, (await import("./helper.cjs")).default === helper);
});
