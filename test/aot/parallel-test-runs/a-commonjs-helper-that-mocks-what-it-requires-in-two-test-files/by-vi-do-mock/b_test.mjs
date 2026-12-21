import { test } from "bun:test";
import { name } from "./words.ts";
import "./helper.cjs";
test("b", () => {
  console.log("b has", name);
});
