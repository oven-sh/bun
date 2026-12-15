import { test } from "bun:test";
import typed from "./d.json" with { type: "json" };

test("a statement under the own type alone: require() returns its object, and a later import without a type gets it", async () => {
  const required = require("./d.json");
  const untyped = (await import("./d.json")).default;
  console.log("d", required === typed, untyped === typed, Object.keys(required).join());
});
