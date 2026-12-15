import { test } from "bun:test";

test("an import under the own type comes first: require() returns its object, and a later import without a type gets it", async () => {
  const typed = (await import("./b.json", { with: { type: "json" } })).default;
  const required = require("./b.json");
  const untyped = (await import("./b.json")).default;
  console.log("b", required === typed, required === untyped, Object.keys(required).join());
});
