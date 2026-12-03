import { test } from "bun:test";
import { name, price } from "./lib.ts";

test("the next file imports the module", () => {
  console.log("b", price(), name);
});
