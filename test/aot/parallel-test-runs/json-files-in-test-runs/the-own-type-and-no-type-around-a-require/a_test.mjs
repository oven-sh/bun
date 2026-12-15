import { test } from "bun:test";

test("require() comes first: an import under the own type and one without a type get its object", async () => {
  const required = require("./a.json");
  const typed = (await import("./a.json", { with: { type: "json" } })).default;
  const untyped = (await import("./a.json")).default;
  console.log("a", required === typed, required === untyped);
});
