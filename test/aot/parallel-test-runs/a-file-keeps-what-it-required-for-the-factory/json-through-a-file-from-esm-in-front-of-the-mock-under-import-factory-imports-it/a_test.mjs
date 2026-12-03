import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock(
    "./w.json",
    async () => ((globalThis.ofFactory = (await import("./helper.mjs")).default), { v: "mock of " + ofFactory.get() }),
  );
  const first = await import("./root.mjs");
  console.log(first.name, first.helper === ofFactory);
  console.log((await import("./root.mjs")).helper?.get(), (await import("./helper.mjs")).default.get());
});
