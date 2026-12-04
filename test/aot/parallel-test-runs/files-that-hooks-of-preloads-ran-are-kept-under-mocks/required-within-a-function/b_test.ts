import { test } from "bun:test";

test("the next file begins anew", () => {
  const rate = require("./rate.cjs");
  console.log("next", rate.kind, rate.run);
});
