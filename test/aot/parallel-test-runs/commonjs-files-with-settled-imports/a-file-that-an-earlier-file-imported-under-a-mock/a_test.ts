import { test } from "bun:test";
import * as m from "./reader.cjs";
test("a", () => {
  console.log("one a", m.n);
});
