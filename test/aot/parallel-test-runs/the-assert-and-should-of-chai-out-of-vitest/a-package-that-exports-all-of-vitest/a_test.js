import { assert as direct, expect, test } from "vitest";
import { assert, should, test as wrapped } from "wrap";
import * as chai from "chai";

test("a package that exports all of vitest has the assert and the should of chai", async () => {
  console.log("assert: " + typeof assert + ", " + assert.from);
  console.log("it is that of chai: " + (assert === chai.assert) + ", and that of a named import: " + (assert === direct));
  console.log("should: " + should() + ", that of chai: " + (should === chai.should));
  console.log("test: " + (wrapped === test));
  const again = await import("wrap");
  console.log("loaded again: " + (again.assert === assert) + ", " + Object.keys(again).includes("should"));
  expect(assert).toBe(chai.assert);
});
