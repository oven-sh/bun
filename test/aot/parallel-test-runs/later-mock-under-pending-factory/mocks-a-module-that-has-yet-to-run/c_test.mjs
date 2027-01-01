import { expect, mock, test, vi } from "bun:test";

vi.mock("./c-price.mjs", async () => {
  console.log("factory");
  vi.mock("./c-tax.mjs", () => ({ tax: () => "mocked tax" }));
  console.log("in factory", (await import("./c-order.mjs")).total());
  return { price: () => "mocked price" };
});

let first;
test("the load that waits for the factory keeps the module it has fetched", async () => {
  first = await import("./c-shop.mjs");
  console.log(first.open());
});

test("the importers of the module are loaded again once that load has settled", async () => {
  console.log("order", (await import("./c-order.mjs")).total());
  console.log("shop", (await import("./c-shop.mjs")).open());
  console.log("tax", (await import("./c-tax.mjs")).tax(), require("./c-tax.mjs").tax());
  console.log("as it was", first.open());
  expect((await import("./c-sign.mjs")).times()).toBe(1);
});
