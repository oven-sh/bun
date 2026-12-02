import { test } from "bun:test";
import { step } from "./tools";
test("imports it", async () => {
  await step("imported", async () => (await import("./app")).read());
});
test("requires it", async () => {
  await step("required", async () => (await import("./required.cjs")).read());
});
