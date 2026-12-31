import { test, vi } from "bun:test";
import * as other from "./a_test.cjs";
console.log("b", other.run, require("./library.mjs").kind);
test("b", () => {
  vi.resetModules();
  console.log("b after the reset", other.run);
});
