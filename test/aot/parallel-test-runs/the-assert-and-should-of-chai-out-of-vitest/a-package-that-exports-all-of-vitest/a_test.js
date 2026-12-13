import { assert as direct, expect, test } from "vitest";
import { assert, should, test as wrapped } from "wrap";
import * as chai from "chai";

test("a package that exports all of vitest has the assert and the should of chai", async () => {
  console.log("assert: " + typeof assert + ", " + assert.from);
  console.log("a named import is that of chai: " + (direct === chai.assert) + ", keys: " + Object.keys(assert));
  console.log("should: " + should());
  console.log("test: " + (wrapped === test));
  const again = await import("wrap");
  console.log("loaded again: " + (again.assert === assert) + ", " + Object.keys(again).includes("should"));
  expect(assert.from).toBe(chai.assert.from);
});
