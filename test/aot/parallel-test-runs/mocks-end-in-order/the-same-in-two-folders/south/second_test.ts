import { expect, test, vi } from "bun:test";

test("the bakery itself", async () => {
  const { label } = await import("./bakery.ts");
  console.log(label());
  expect(label()).toBe("label and the price of the bakery");
});

test("the butcher itself", async () => {
  const { label } = await import("./butcher.ts");
  console.log(label());
  expect(label()).toBe("label and the price of the butcher");
});

test("the florist itself", async () => {
  const { label } = await import("./florist.ts");
  console.log(label());
  expect(label()).toBe("label and the price of the florist");
});

test("the tailor itself", async () => {
  const { label } = await import("./tailor.ts");
  console.log(label());
  expect(label()).toBe("label and the price of the tailor");
});
