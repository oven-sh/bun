import { assert, expect, test } from "vitest";
import * as unused from "vitest";
import type * as Types from "vitest";
import named = require("vitest");

test("a file that reads neither name loads no chai", async () => {
  const loaded = await import("vitest");
  const computed = await import(["vi", "test"].join(""));
  console.log("require: " + typeof require("vitest").assert + ", import =: " + typeof named.assert);
  console.log("import(): " + typeof loaded.assert + ", test: " + (loaded.test === test));
  console.log("a computed name: " + typeof computed.assert + ", test: " + (computed.test === test));
  expect(typeof loaded.assert).toBe("undefined");
  expect(typeof computed.assert).toBe("undefined");
});
