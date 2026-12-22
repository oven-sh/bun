import { test } from "bun:test";
import { name } from "./words.ts";
import "./helper.cjs";
test("a", () => {
  console.log("a has", name);
});
