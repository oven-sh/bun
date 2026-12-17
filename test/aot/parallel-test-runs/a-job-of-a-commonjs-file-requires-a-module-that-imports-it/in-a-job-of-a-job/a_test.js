// The file runs once when a microtask of a microtask of it requires a module that imports the file.
import * as counter from "./counter.cjs";
import { expect, test } from "bun:test";
const first = counter.default.number;
test("the file has run once", async () => {
  await new Promise(resolve => setTimeout(resolve, 20));
  console.log(first, counter.default.number, globalThis.runs);
  expect(globalThis.runs).toBe(1);
});
