import { expect, mock, test, vi } from "bun:test";

vi.mock("./b-price.mjs", async () => {
  console.log("factory");
  mock.module("./b-tax.mjs", () => ({ tax: () => "mocked tax" }));
  console.log("in factory", (await import("./b-order.mjs")).total());
  return { price: () => "mocked price" };
});

let first;
test("the load that waits for the factory keeps the module it has fetched", async () => {
  first = await import("./b-shop.mjs");
  console.log(first.open());
});

test("the importers of the module are loaded again once that load has settled", async () => {
  console.log("order", (await import("./b-order.mjs")).total());
  console.log("shop", (await import("./b-shop.mjs")).open());
  console.log("tax", (await import("./b-tax.mjs")).tax(), require("./b-tax.mjs").tax());
  console.log("as it was", first.open());
  expect((await import("./b-sign.mjs")).times()).toBe(1);
});
