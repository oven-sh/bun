import { mock, test } from "bun:test";
import * as a from "./a_test.cjs";
console.log("b imports", a.run);
test("b", () => {
  mock.module("./library.cjs", () => ({ kind: "mock of b" }));
  console.log("b", a.run);
});
