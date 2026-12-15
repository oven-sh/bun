import { test } from "bun:test";
import untyped from "./c.json";
import typed from "./c.json" with { type: "json" };

test("two statements with no require() between are two objects, and require() returns the one without a type", () => {
  const required = require("./c.json");
  console.log("c", untyped === typed, required === untyped, required === typed);
});
