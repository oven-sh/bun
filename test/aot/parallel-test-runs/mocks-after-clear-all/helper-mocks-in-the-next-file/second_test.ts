import { expect, test } from "bun:test";
import { plugin } from "bun";
import { withoutTax } from "./catalog.ts";

test("second", async () => {
  plugin.clearAll();
  withoutTax();
  const { price } = await import("./prices.ts");
  const { tax } = await import("./taxes.ts");
  console.log("second", price(), tax());
  expect(tax()).toBe(0);
});
