import { test } from "bun:test";
import { name } from "./words.ts";
import "helper";
test("b", () => {
  console.log("b has", name);
});
