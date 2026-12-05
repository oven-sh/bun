import { expect, test } from "bun:test";

test("the next file imports the mock of its own hook", async () => {
  await Bun.sleep(2);
  const { price } = (await import("./price.cjs")) as any;
  console.log(price());
  expect(price()).toBe("price of hook 3");
});
