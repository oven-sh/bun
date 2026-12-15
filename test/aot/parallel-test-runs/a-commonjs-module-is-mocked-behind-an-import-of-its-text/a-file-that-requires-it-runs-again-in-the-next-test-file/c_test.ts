import { test } from "bun:test";
import { step } from "./tools.ts";
test("c1", async () => {
  await step("c", async () => (require("./req.cjs")).read());
  await step("c own", async () => ((await import("rate-kit")) as any).rate());
});
