import { test } from "bun:test";
import { step } from "./tools.ts";
test("b1", async () => {
  await step("b", async () => (require("./req.mjs")).read());
  await step("b own", async () => ((await import("./rate.cjs")) as any).rate());
});
