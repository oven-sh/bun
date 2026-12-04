import { test } from "bun:test";
import { step } from "./tools";
test("imports it", async () => {
  await step("imported", async () => (await import("./below")).read());
});
