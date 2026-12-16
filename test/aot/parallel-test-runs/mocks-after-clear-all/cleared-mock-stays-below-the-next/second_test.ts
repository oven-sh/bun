import { afterEach, expect, mock, test } from "bun:test";
import { plugin } from "bun";
import { price } from "./prices.ts";

afterEach(() => {
  plugin.clearAll();
  mock.module("./prices.ts", () => ({ price: () => "second" }));
});

for (const day of [1, 2, 3]) {
  test("day " + day, async () => {
    const again = await import("./prices.ts");
    console.log("second", day, price(), again.price());
    expect(again.price()).toBe(price());
  });
}
