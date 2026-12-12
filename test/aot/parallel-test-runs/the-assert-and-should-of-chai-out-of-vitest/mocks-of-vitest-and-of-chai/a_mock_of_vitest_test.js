import { expect, mock, test } from "bun:test";
import * as chai from "chai";
import * as wrapped from "wrap";
import * as all from "vitest";

test("a mock of vitest shows where all of vitest is read", async () => {
  mock.module("vitest", () => ({ test: "mocked", more: 1 }));
  console.log("through the package: " + wrapped.test + ", " + wrapped.more + ", " + (wrapped.assert === chai.assert));
  console.log("through the namespace: " + all.test + ", " + all.more + ", " + (all.assert === chai.assert));
  const again = await import("wrap");
  console.log("loaded again: " + again.test + ", " + (again === wrapped));
  expect(all.assert).toBe(chai.assert);
});
