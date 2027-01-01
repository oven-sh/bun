// The file is strict, with a class and a direct eval at its top level.
import * as counter from "./counter.cjs";
import { expect, test } from "bun:test";
const first = counter.default.number;
test("the file has run once", async () => {
  await new Promise(resolve => setTimeout(resolve, 20));
  console.log(first, counter.default.number, globalThis.runs);
  expect(globalThis.runs).toBe(1);
});
