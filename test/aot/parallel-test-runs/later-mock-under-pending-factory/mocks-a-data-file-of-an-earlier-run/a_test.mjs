import { test, vi } from "bun:test";

vi.mock("./price.mjs", async () => {
  console.log("factory");
  vi.doMock("./tax.json", () => ({ default: { tax: "mocked tax" } }));
  console.log("in factory", (await import("./order.mjs")).total());
  return { price: () => "mocked price" };
});

import { open } from "./shop.mjs";

test("the load that waits for the factory keeps the file", () => {
  console.log(open());
});

test("the importer of the file", async () => {
  console.log("order", (await import("./order.mjs")).total());
  console.log("tax", (await import("./tax.json")).default.tax);
  console.log("as it was", open());
});
