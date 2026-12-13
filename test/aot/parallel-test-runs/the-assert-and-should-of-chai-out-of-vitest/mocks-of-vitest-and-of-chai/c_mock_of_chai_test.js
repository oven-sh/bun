import { mock, test } from "bun:test";

test("a mock of chai gives its names to who loads vitest behind it", async () => {
  mock.module("chai", () => ({ assert: () => "the mocked assert", should: () => "the mocked should" }));
  const wrapped = await import("wrap");
  const direct = await import("./takes-by-name.js");
  console.log("through the package: " + wrapped.assert() + ", " + wrapped.should());
  console.log("by name: " + direct.assert());
});
