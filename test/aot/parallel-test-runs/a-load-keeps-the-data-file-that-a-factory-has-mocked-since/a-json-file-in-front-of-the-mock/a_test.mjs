import { test, vi } from "bun:test";
test("t", async () => {
  vi.doMock("./price.mjs", async () => {
    vi.doMock("./tax.json", () => ({ default: { tax: "mocked tax" } }));
    console.log("in the factory", (await import("./order.mjs")).total);
    return { price: "mocked price" };
  });
  console.log((await import("./root.mjs")).total);
  console.log((await import("./order.mjs")).total);
});
