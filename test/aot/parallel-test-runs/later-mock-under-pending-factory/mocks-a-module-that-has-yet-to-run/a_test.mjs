import { expect, mock, test, vi } from "bun:test";

vi.mock("./a-price.mjs", async () => {
  console.log("factory");
  vi.doMock("./a-tax.mjs", () => ({ tax: () => "mocked tax" }));
  console.log("in factory", (await import("./a-order.mjs")).total());
  return { price: () => "mocked price" };
});

let first;
test("the load that waits for the factory keeps the module it has fetched", async () => {
  first = await import("./a-shop.mjs");
  console.log(first.open());
});

test("the importers of the module are loaded again once that load has settled", async () => {
  console.log("order", (await import("./a-order.mjs")).total());
  console.log("shop", (await import("./a-shop.mjs")).open());
  console.log("tax", (await import("./a-tax.mjs")).tax(), require("./a-tax.mjs").tax());
  console.log("as it was", first.open());
  expect((await import("./a-sign.mjs")).times()).toBe(1);
});
